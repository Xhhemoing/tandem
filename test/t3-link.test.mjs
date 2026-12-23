import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { t3Link } from '../t3-link.mjs';

const ref = 'room-x:work-item:4';
const text = '把金额按区域汇总并复核。\n& echo "$secret" > 材料.txt';
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-t3-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const thread = {
    threadId: 'selected', title: '复核', status: 'completed', itemCount: 21,
    activeRunId: null, latestRunId: 'run-old', pendingRequestCount: 0,
    link: '[复核](t3-thread://v2/home/selected)', model: 'example'
  };
  const cli = {
    thread, messages: [], calls: [],
    ack: { threadId: 'selected', runId: 'run-current', delivery: 'started' }
  };
  const run = async (args, input) => {
    cli.calls.push({ args, input });
    if (args[1] === 'list') return [
      thread, { ...thread, threadId: 'pending', waitingForInput: true },
      { ...thread, threadId: 'x&bad' }, { ...thread, threadId: 'child', parentThreadId: 'parent' }
    ];
    if (args[1] === 'show') return structuredClone({ thread, messages: cli.messages });
    if (args[1] === 'send') {
      if (cli.fail) throw Error('unsafe-secret');
      return cli.ack;
    }
    assert.fail('unexpected CLI action');
  };
  const call = t3Link(dir, { run });
  const { threads } = await call('list', { ref });
  assert.equal(threads.length, 2);
  assert.equal(threads[1].enabled, false);
  const request = { ref, text, id: threads[0].id };
  const prepare = async () => ({ ...request, confirm: (await call('preview', request)).confirm, approved: true });
  return { cli, call, dir, run, request, prepare };
}

test('T3 exact preview and explicit approval are single-use, deny changed data and pending questions', async t => {
  const { cli, call, request, prepare } = await fixture(t);
  await assert.rejects(call('preview', { ...request, id: 'selected' }));
  await assert.rejects(call('list', { ref, filter: 'cmd&bad' }));
  await assert.rejects(call('send', { ...await prepare(), approved: false }));
  await assert.rejects(call('send', { ...await prepare(), ref: ref + '1' }));
  await assert.rejects(call('send', { ...await prepare(), text: 'changed' }));
  const first = await prepare();
  cli.thread.pendingRequestCount = 1;
  await assert.rejects(call('send', first), /等待|空闲/);
  cli.thread.pendingRequestCount = 0;
  const second = await prepare();
  cli.thread.latestRunId = 'other';
  await assert.rejects(call('send', second), /变化|更新/);
  assert.equal(cli.calls.filter(c => c.args[1] === 'send').length, 0);
});

test('T3 sends via stdin once, restores binding, returns only the same completed run after restart', async t => {
  const { cli, call, prepare, dir, run } = await fixture(t);
  const send = await prepare();
  const result = await call('send', send);
  assert.equal(result.link, 'https://app.t3.codes/threads/home/selected');
  assert.equal(result.bound, true);
  await assert.rejects(call('send', send));
  assert.deepEqual(cli.calls.filter(c => c.args[1] === 'send'),
    [{args:['thread','send','selected','-','--json'],input:text}]);
  assert.equal(readdirSync(dir, {recursive: true}).filter(s => s.endsWith('.json')).some(s => readFileSync(join(dir, s), 'utf8').includes('金额')), false);
  const restored = t3Link(dir, { run });
  assert.equal((await restored('status', {ref})).bound, true);
  assert.equal((await restored('status', {ref:ref+'x'})).bound, false);
  await assert.rejects(restored('read', {ref:ref+'x'}));
  cli.messages = [
    {role:'assistant',runId:'run-old',text:'wrong old'},
    {role:'user',runId:'run-current',text:'private material'},
    {role:'assistant',runId:'run-current',text:'partial'},
    {role:'assistant',runId:'run-current',text:'已复核，合计 73。\nTOKEN=unsafe-secret'},
    {role:'assistant',runId:'run-later',text:'wrong late'}
  ];
  cli.thread.status = 'running';
  cli.thread.activeRunId = cli.thread.latestRunId = 'run-current';
  assert.equal((await restored('read',{ref})).phase,'running');
  cli.thread.status = 'completed';
  cli.thread.activeRunId = null;
  assert.deepEqual(await restored('read',{ref}), {phase:'ready',text:'已复核，合计 73。\n[已隐藏]'});
  cli.thread.latestRunId = 'run-later';
  await assert.rejects(restored('read',{ref}), /其他|本轮/);
  cli.thread.latestRunId = 'run-current';
  cli.thread.threadId = 'wrong-target';
  await assert.rejects(restored('read',{ref}));
  await restored('clear',{ref});
  assert.equal((await restored('status',{ref})).bound,false);
});

test('a lost acknowledgement blocks duplicate dispatch and never imports a guessed answer', async t => {
  const { call, prepare, cli } = await fixture(t);
  cli.fail = true;
  const a = await prepare(), b = await prepare();
  const results = await Promise.allSettled([call('send',a), call('send',b)]);
  assert.ok(results.every(r => r.status === 'rejected' && !r.reason.message.includes('unsafe-secret')));
  assert.equal(cli.calls.filter(c => c.args[1] === 'send').length,1);
  assert.equal((await call('status',{ref})).uncertain,true);
  await assert.rejects(call('read',{ref}));
});

test('unknown delivery, malicious link and ambiguous acknowledgement cannot lead to a different thread', async t => {
  const { call, cli, prepare } = await fixture(t);
  cli.thread.link = '[打开](javascript:alert(1))';
  cli.ack.threadId = 'other';
  await assert.rejects(call('send', await prepare()));
  const result = await call('status',{ref});
  assert.doesNotMatch(result.link, /javascript|other/);
  assert.equal(result.uncertain, true);
});

test('real process adapter round trips multiline Unicode as stdin, with an isolated CLI double', async t => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(),'tandem cli '));
  const prev = process.env.T3CODE_CLI_PATH;
  t.after(() => {
    if (prev === undefined) delete process.env.T3CODE_CLI_PATH;
    else process.env.T3CODE_CLI_PATH = prev;
    assert.equal(dirname(root),tmpdir());
    rmSync(root,{recursive:true,force:true});
  });
  const dir = join(root,'data');
  mkdirSync(dir);
  const helper = join(root, 't3-mock.cjs');
  const launch = join(root,process.platform==='win32'?'t3.cmd':'t3');
  writeFileSync(helper, [
    "const fs=require('node:fs');",
    "const args=process.argv.slice(2);",
    "const key=require('node:path').join(__dirname,'captured.json');",
    "const thread={threadId:'selected',title:'研究',latestRunId:'previous',status:'completed',pendingRequestCount:0,activeRunId:null};",
    "if(args[1]==='send'){",
    " fs.writeFileSync(key,JSON.stringify({args,input:fs.readFileSync(0,'utf8')}));",
    " console.log(JSON.stringify({threadId:thread.threadId,runId:'right',delivery:'started'}))",
    "}else console.log(JSON.stringify(args[1]==='list'?[thread]:{thread,messages:[]}))"
  ].join('\n'));
  writeFileSync(launch,process.platform==='win32'?
    '@echo off\r\n"'+process.execPath+'" "'+helper+'" %*\r\n':
    '#!/bin/sh\nexec "'+process.execPath+'" "'+helper+'" "$@"\n',{mode:0o700});
  process.env.T3CODE_CLI_PATH=launch;
  const bridge=t3Link(dir);
  const {threads}=await bridge('list',{ref,filter:'C:/Example Project'});
  const body={ref,id:threads[0].id,text};
  const {confirm}=await bridge('preview',body);
  await bridge('send',{...body,confirm,approved:true});
  assert.deepEqual(JSON.parse(readFileSync(join(root,'captured.json'),'utf8')),{
    args:['thread','send','selected','-','--json'],input:text
  });
});
