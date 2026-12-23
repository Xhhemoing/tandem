import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createLocalConnector } from '../connect.mjs';

async function fixture(t, run) {
  const parent = resolve(tmpdir());
  const home = await mkdtemp(join(parent, 'tandem-bridge-'));
  t.after(async () => {
    assert.equal(dirname(home), parent);
    await rm(home, { recursive: true, force: true });
  });
  const file = async (name, body = '') => {
    const path = join(home, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    return path;
  };
  const cli = join(home, 'bin', 't3');
  const t3Home = join(home, '.t3');
  const api = createLocalConnector({ home, path: '', cli, run, t3Home });
  return { home, file, api, t3Home };
}

const example = (name, body) => '\uFEFF---\r\nname: ' + name +
  '\r\ndescription: "离线检查"\r\n---\r\n' + body;

test('metadata only, deduplicated skills, no credentials or process launches', async t => {
  const { api, file, home } = await fixture(t, () => assert.fail('no CLI on discovery'));
  assert.deepEqual(await api.discoverLocal(), { skills: [], tools: [], t3:false });
  await file('.agents/skills/common/SKILL.md', example('shared','actual-body'));
  await file('.pi/agent/skills/other/SKILL.md',example('shared','duplicate-body'));
  await file('.pi/agent/skills/plain/SKILL.md','No front matter');
  await file('.pi/agent/skills/unique/SKILL.md',example('unique','TOKEN=not-for-display'));
  await file('.pi/agent/mcp.json', JSON.stringify({ mcpServers:{
    local:{ command:'my-machine', args:['not-for-display'], env:{ private:'not-for-display' } },
    remote:{ url:'https://example.org/?api_key=not-for-display' },
    disabled:{ disabled:true, command:'not-for-display' },
    muted:{ enabled:false, url:'not-for-display' },
    'invalid/name':{ command:'not-for-display' },
  }}));
  await file('.agents/tools/t3-gate/mcp-server.mjs');
  await file('.agents/tools/dot-mcp/index.mjs');
  await file('.agents/t3.py');
  await file('.local/bin/gask.cmd');
  const info = await api.discoverLocal();
  assert.deepEqual(info.skills.map(s => s.name), ['shared','unique']);
  assert.equal(info.skills[0].description,'离线检查');
  assert.deepEqual(info.tools.map(x => x.id), ['mcp-local','mcp-remote','t3-gate','gask','dot-delegate','t3-toolkit']);
  assert.doesNotMatch(JSON.stringify(info), /my-machine|not-for-display|actual-body|duplicate-body/);
  assert.equal(JSON.stringify(info).includes(home),false);
  assert.match(await api.readSkill('shared'), /actual-body/);
  assert.doesNotMatch(await api.readSkill('unique'), /not-for-display/);
  await assert.rejects(api.readSkill('../other'));
  await assert.rejects(api.readSkill('missing'));
  await assert.rejects(api.listThreads(),/未找到/);
});

test('junctions are accepted only for skill roots and rechecked before use', async t => {
  const { api, file, home } = await fixture(t);
  const inside = dirname(await file('.agents/skills-domain/extra/SKILL.md',example('extra','allowed')));
  const outside = dirname(await file('other/SKILL.md',example('extra','private')));
  const skillPath = join(home, '.pi/agent/skills/link');
  await mkdir(dirname(skillPath),{ recursive:true });
  await symlink(inside, skillPath, 'junction');
  assert.equal((await api.discoverLocal()).skills.length,1);
  assert.match(await api.readSkill('extra'),/allowed/);
  await rm(skillPath);
  await symlink(outside, skillPath, 'junction');
  assert.equal((await api.discoverLocal()).skills.length,0);
  await assert.rejects(api.readSkill('extra'));
});

test('T3 default, explicit project, opaque handles, scoped import and scrubbing', async t => {
  const calls = [];
  const apiFixture = await fixture(t, async (_, args) => {
    calls.push(args);
    assert.equal(args[0],'thread');
    if (args[1] === 'list') return [
      { threadId:'sample-first', title:'One test@example.org', updatedAt:'2026-12-22T16:00:00.000Z' },
      { threadId:'unsafe & identifier' },
      { threadId:'child', parentThreadId:'sample-first' },
    ];
    assert.equal(args[1],'show');
    return {
      thread:{threadId:'sample-first',title:'One test@example.org'},
      messages:[
        {role:'system',text:'system contents'},
        {role:'tool',text:'tool contents'},
        {role:'assistant',type:'tool',text:'unexpected output'},
        {role:'user',text:'做一份研究\nAuthorization: Bearer pr1vate\nOPENAI_API_KEY=not-for-display\n<tool_result>raw log</tool_result>'},
        {role:'assistant',text:'可以。C:\\Users\\my-user\\notes\nhttps://example.org?secret=not-for-display\nsk-example12345\n' +
          '-----BEGIN PRIVATE KEY-----\nnot-for-display\n-----END PRIVATE KEY-----'},
      ],
    };
  });
  const {api, file, t3Home}=apiFixture;
  await file('bin/t3');
  assert.equal((await api.discoverLocal()).t3,true);
  assert.equal(calls.length,0);
  await assert.rejects(api.readThread('sample-first'));
  for (const p of ['--help','abc%user%','root" && echo bad','test\narg','\\\\network\\path']) {
    await assert.rejects(api.listThreads(p));
  }
  assert.equal(calls.length,0);
  const list=await api.listThreads();
  assert.equal(list.length,1);
  assert.equal(list[0].updatedAt,'2026-12-22T16:00:00.000Z');
  assert.notEqual(list[0].id,'sample-first');
  assert.doesNotMatch(list[0].title,/example.org/);
  assert.deepEqual(calls[0],['thread','list','--project',join(t3Home,'scratch'),'--json']);
  const imported=await api.readThread(list[0].id);
  assert.deepEqual(calls[1],['thread','show','sample-first','--messages','32','--json']);
  assert.match(imported.text,/用户\n做一份研究[\s\S]*助手\n可以/);
  assert.doesNotMatch(JSON.stringify(imported),/sample-first|system contents|tool contents|unexpected output|not-for-display|my-user|pr1vate|example12345|example.org|raw log/);
  await api.listThreads('D:\\Workspace B\\测试');
  assert.equal(calls[2][3],'D:\\Workspace B\\测试');
});

test('bounded transcript, no silent wrong thread or empty imports', async t => {
  const data = {thread:{threadId:'other'},messages:[]};
  const {api,file}=await fixture(t,async(_,args) => args[1] === 'list' ? [{threadId:'shown'}] : data);
  await file('bin/t3');
  const [{id}]=await api.listThreads();
  await assert.rejects(api.readThread(id),/指定/);
  data.thread.threadId='shown';
  await assert.rejects(api.readThread(id),/最近/);
  data.messages=Array.from({length:45},(_,n)=>({role:'user',text:'x'.repeat(7200)+'tail '+n}));
  const result=await api.readThread(id);
  assert.ok(result.text.length <= 16_000);
  assert.match(result.text,/tail 44$/);
  assert.doesNotMatch(result.text,/tail 10/);
});
