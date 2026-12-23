import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setImmediate as settle } from 'node:timers/promises';
import { createApp } from '../server.mjs';
import { dbAt, finalText, findJob, publicJob, summary } from '../store.mjs';
import { coordinator, prepare } from '../work.mjs';

async function tempHome(t, close) {
  const parent = resolve(tmpdir());
  const dir = await mkdtemp(join(parent, 'tandem-work-'));
  t.after(async () => {
    close();
    if (dirname(dir) === parent && basename(dir).startsWith('tandem-work-')) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  return dir;
}

function addJob(db, pid, request) {
  return db.edit(pid, project => {
    const job = prepare(project, { goal: '交付一份简报', ...request });
    project.jobs.unshift(job);
    return job.id;
  });
}

async function fixture(t) {
  const dir = await tempHome(t, close);
  const calls = [];
  const fake = input => {
    const deferred = Promise.withResolvers();
    calls.push({ ...input, ...deferred });
    return deferred.promise;
  };
  let db, queue;
  function close() {
    queue?.shutdown();
    db?.close();
  }
  function open() {
    db = dbAt(dir);
    queue = coordinator(db, { cwd: dir, runEngine: fake, runFramework: fake });
    queue.recover();
  }
  open();
  const pid = db.add('示例项目', [
    { title: '资料', text: '仅属本项目的内容\n[来源](https://example.test/a)\nhttps://example.test/a\n- [ ] 待核对数字\n- [x] 已确认日期' },
    { title: '规则', text: '遵守项目约定', kind: 'memory' },
  ]);
  function start(req) {
    const jid = addJob(db, pid, req);
    queue.pump(pid, jid);
    return () => findJob(db.read(pid), jid);
  }
  return {
    get db() { return db; }, get queue() { return queue; }, calls, pid, dir, start,
    restart() { close(); open(); },
  };
}

test('offline desk persists sources, edited checks, and a fixed context snapshot after restart', async t => {
  const f = await fixture(t);
  const doc = f.db.read(f.pid).entries[0];
  const job = f.start({ mode: 'desk', docs: [doc.id], memory: false });
  const done = job();
  assert.equal(done.state, 'done');
  assert.match(finalText(done), /1 个不同链接/);
  assert.deepEqual(done.checks, [{ label: '待核对数字', done: false }, { label: '已确认日期', done: true }]);
  assert.doesNotMatch(done.context, /遵守项目约定/);
  f.db.edit(f.pid, p => {
    p.entries[0].text = '修改之后的材料';
    findJob(p, done.id).checks[0].done = true;
  });
  f.restart();
  assert.equal(f.calls.length, 0);
  assert.match(finalText(job()), /- \[x\] 待核对数字/);
  const project = f.db.read(f.pid);
  assert.doesNotMatch(summary(project, job()), /仅属本项目的内容|修改之后的材料/);
  assert.match(summary(project, job(), true), /仅属本项目的内容/);
  assert.doesNotMatch(summary(project, job(), true), /修改之后的材料/);
  assert.equal(Object.hasOwn(publicJob(job()), 'context'), false);
});

test('project boundaries prevent foreign documents, previous jobs and cross-project submissions', async t => {
  const f = await fixture(t);
  const other = f.db.add('另一项目');
  const doc = f.db.read(f.pid).entries[0];
  const job = f.start({ mode: 'solo', engine: 'external' })();
  const before = f.db.read(other);
  assert.throws(() => addJob(f.db, other, { mode: 'desk', docs: [doc.id] }), /材料/);
  assert.throws(() => addJob(f.db, other, { mode: 'desk', previous: job.id }), /任务/);
  assert.throws(() => f.queue.submit(other, job.id, job.stages[0].id, '误投', '外部', 1), /任务/);
  assert.deepEqual(f.db.read(other), before);
  assert.throws(() => addJob(f.db, f.pid, { mode: 'desk', previous: job.id }), /完成/);
  assert.deepEqual(prepare(before, { goal: '独立演算', mode: 'desk', memory: true }).inputs, []);
});

test('independent branches release the judge once, only after both have delivered', async t => {
  const f = await fixture(t);
  const job = f.start({ mode: 'team', engine: 'external', peer: 'external', judge: 'external', memory: true });
  const { id, stages: [a, b, judge] } = job();
  const submit = (stage, text) => f.queue.submit(f.pid, id, stage.id, text, '外部', stage.attempt);
  assert.deepEqual(job().stages.map(s => s.status), ['waiting', 'waiting', 'ready']);
  assert.notEqual(a.prompt, b.prompt);
  for (const s of [a, b]) assert.match(s.prompt, /遵守项目约定/);
  assert.equal(publicJob(job()).stages.some(s => 'prompt' in s), false);
  assert.throws(() => submit(judge, '抢先投递'));
  submit(b, '乙的独立结论');
  assert.equal(job().stages[0].prompt, a.prompt);
  assert.equal(job().stages[2].attempt, 0);
  assert.throws(() => submit(b, '覆盖已收结果'));
  f.restart();
  assert.equal(job().state, 'waiting');
  assert.doesNotMatch(job().stages[0].prompt, /乙的独立结论/);
  submit(a, '甲的独立结论');
  const final = job().stages[2];
  assert.equal(final.status, 'waiting');
  assert.equal(final.attempt, 1);
  assert.match(final.prompt, /甲的独立结论[\s\S]+乙的独立结论/);
  submit(final, '最终结论\n- [ ] 验收');
  assert.equal(job().state, 'done');
  assert.equal(finalText(job()), '最终结论\n- [ ] 验收');
  assert.throws(() => submit(final, '重复投递'));
  assert.equal(f.calls.length, 0);
});

test('retry after cancellation rejects stale handoffs, progress and late model results', async t => {
  const f = await fixture(t);
  const job = f.start({ mode: 'team', engine: 'test', peer: 'external', judge: 'external' });
  const { id, stages: [, peer] } = job();
  const first = f.calls[0];
  f.queue.stop(f.pid, id);
  assert.equal(first.signal.aborted, true);
  assert.equal(job().state, 'stopped');
  assert.equal(job().stages.some(s => 'prompt' in s), false);
  f.queue.retry(f.pid, id);
  const second = f.calls[1];
  assert.throws(() => f.queue.submit(f.pid, id, peer.id, '过期回答', '外部', peer.attempt));
  second.onProgress('新进度');
  first.onProgress('过期进度');
  first.resolve('过期结果');
  await settle();
  assert.equal(job().stages[0].progress, '新进度');
  assert.equal(job().stages[0].text, '');
  assert.equal(job().stages[1].attempt, 2);
  f.queue.submit(f.pid, id, peer.id, '本轮外部回答', '外部', 2);
  second.resolve('当前结果');
  await settle();
  assert.match(job().stages[2].prompt, /当前结果[\s\S]+本轮外部回答/);
  assert.doesNotMatch(job().stages[2].prompt, /过期/);
});

test('a restart never relaunches providers or loses completed work, retry resumes only unfinished stages', async t => {
  const f = await fixture(t);
  const job = f.start({ mode: 'team', engine: 'test-a', peer: 'test-b', judge: 'test-final' });
  assert.equal(f.calls.length, 2);
  f.calls[0].resolve('保存好的第一份意见');
  await settle();
  f.restart();
  assert.equal(f.calls[1].signal.aborted, true);
  assert.equal(f.calls.length, 2);
  assert.equal(job().state, 'error');
  assert.equal(job().stages[0].status, 'done');
  assert.match(job().stages[1].error, /重启/);
  f.queue.retry(f.pid, job().id);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].engine, 'test-b');
  assert.doesNotMatch(f.calls[2].prompt, /保存好的第一份意见/);
  f.calls[1].resolve('已取消的旧进程');
  f.calls[2].resolve('有效的第二份意见');
  await settle();
  assert.equal(f.calls.length, 4);
  assert.equal(f.calls[3].engine, 'test-final');
  assert.match(f.calls[3].prompt, /保存好的第一份意见[\s\S]+有效的第二份意见/);
  assert.doesNotMatch(f.calls[3].prompt, /已取消的旧进程/);
  f.calls[3].resolve('最终交付');
  await settle();
  assert.equal(job().state, 'done');
  assert.deepEqual(job().stages.map(s => s.attempt), [1, 2, 1]);
});

test('framework execution passes only the requested feature and goal, excluding source materials', async t => {
  const f = await fixture(t);
  const job = f.start({ mode: 'framework', feature: 'think', goal: '评估目标', memory: true });
  const [call] = f.calls;
  assert.deepEqual(Object.keys(call).sort(), ['cwd', 'feature', 'promise', 'query', 'reject', 'resolve', 'signal']);
  assert.equal(call.feature, 'think');
  assert.equal(call.query, '评估目标');
  assert.equal(call.cwd, f.dir);
  call.resolve('建议先验证目标');
  await settle();
  assert.equal(finalText(job()), '建议先验证目标');
});

test('review notes enter memory only on explicit request, and pickup credentials are restricted', async t => {
  let app;
  const dir = await tempHome(t, () => app?.close());
  const deny = () => { throw Error('Unexpected provider call'); };
  app = await createApp({ dir, cwd: dir, worker: deny, localRunner: deny });
  const { db, api, address } = app;
  const project = db.list()[0].id;
  const queue = coordinator(db, { cwd: dir, runEngine: deny, runFramework: deny });
  const job = addJob(db, project, { mode: 'desk' });
  queue.pump(project, job);
  const note = '优先附上出处';
  await api('review', { project, job, note, accepted: true });
  assert.deepEqual(db.read(project).entries, []);
  for (let i = 0; i < 2; i++) await api('review', { project, job, note, remember: true });
  assert.equal(db.read(project).entries.length, 1);
  assert.equal(db.read(project).entries[0].kind, 'memory');
  assert.doesNotMatch(prepare(db.read(project), { goal: '下一轮', mode: 'desk', memory: false }).context, /优先附上出处/);
  assert.match(prepare(db.read(project), { goal: '下一轮', mode: 'desk', memory: true }).context, /优先附上出处/);
  const waiting = addJob(db, project, { mode: 'solo', engine: 'external', memory: false });
  queue.pump(project, waiting);
  const { pickup } = JSON.parse(await readFile(join(dir, 'local.json'), 'utf8'));
  async function post(route, headers, body = {}) {
    const reply = await fetch(address + '/api/' + route, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
    });
    return { status: reply.status, data: await reply.json() };
  }
  const authorization = { 'x-tandem': pickup };
  assert.equal((await post('inbox', {})).status, 403);
  assert.equal((await post('inbox', { ...authorization, origin: 'https://example.test' })).status, 403);
  assert.equal((await post('state', authorization)).status, 403);
  assert.equal((await post('backup', authorization, { project })).status, 403);
  const inbox = await post('inbox', authorization);
  assert.equal(inbox.status, 200);
  const [task] = inbox.data.tasks;
  assert.equal(task.job, waiting);
  assert.equal('prompt' in task, false);
  const take = await post('take', authorization, task);
  assert.equal(take.status, 200);
  assert.doesNotMatch(take.data.prompt, /优先附上出处/);
  const reply = { ...task, text: '外部结果' };
  assert.equal((await post('submit', authorization, reply)).status, 200);
  assert.equal((await post('submit', authorization, reply)).status, 400);
  assert.equal((await post('take', authorization, task)).status, 400);
  assert.deepEqual((await post('inbox', authorization)).data.tasks, []);
});
