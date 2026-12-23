import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runEngine } from '../engines.mjs';

// No network or provider account is used. Split JSON across UTF-8 code points.
function local(t, body) {
  const userModel = process.env.TANDEM_OLLAMA_MODEL;
  delete process.env.TANDEM_OLLAMA_MODEL;
  t.after(() => { if (userModel !== undefined) process.env.TANDEM_OLLAMA_MODEL = userModel; });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/tags')) return Response.json({models:[{name:'mock-model'}]});
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(JSON.parse(opts.body).stream, true);
    assert.equal(opts.redirect, 'error');
    return new Response(typeof body === 'function' ? body(opts) : body);
  });
}
const delta = (content, done = false) => JSON.stringify({
  message: { role:'assistant', content, thinking:'hidden-thought', tool_calls:[{name:'private-command'}] }, done,
});

test('Ollama emits only cumulative assistant text, including split UTF-8 and a final record without LF', async t => {
  const received = [];
  const data = Buffer.from([
    '{"message":{"role":"user","content":"private-prompt"}}',
    '{"message":{"role":"tool","content":"private-log"}}',
    delta('<think>hidden-thought</think>请'),
    delta('复核\u2028这份建议'),
    delta('。',true),
  ].join('\r\n'));
  local(t, () => new ReadableStream({
    start(c) {
      for (let i = 0; i < data.length; i+=3) c.enqueue(data.subarray(i,i+3));
      c.close();
    },
  }));
  const answer = await runEngine({ engine:'ollama', prompt:'private-prompt', onPartial:x=>received.push(x) });
  assert.equal(answer, '请复核\u2028这份建议。');
  assert.equal(received[0], '请');
  assert.equal(received.at(-1), answer);
  assert.ok(received.every(x => answer.startsWith(x)));
});

test('Ollama rejects unfinished, too large, malformed and failed streams without reflecting wire errors', async t => {
  const cases = [delta('partial'), '{private-json', '{"error":"private-key"}',
    delta('x'.repeat(2*1024*1024),true), '{"done":true,"done_reason":"length"}'];
  local(t, () => cases.shift());
  while(cases.length) {
    await assert.rejects(runEngine({engine:'ollama',prompt:'x',onPartial() {}}),
      e => e.message.includes('Ollama') && !e.message.includes('private'));
  }
});

test('Ollama cancellation stops previews immediately', async t => {
  local(t, delta('第一段')+'\n'+delta('第二段',true));
  const controller = new AbortController(), seen=[];
  await assert.rejects(runEngine({engine:'ollama',prompt:'x',signal:controller.signal,
    onPartial(x) { seen.push(x); controller.abort(); }}), {name:'AbortError'});
  assert.deepEqual(seen,['第一段']);
});

// Real process boundary, fixture CLI only. These are the JSONL event shapes in
// Pi 1.10's shipped docs/json.md. A successful exit is insufficient by itself.
async function fakePi(t) {
  const root = await mkdtemp(join(tmpdir(), 'tandem-pi-stream-'));
  const dir = join(root, 'node_modules', '@earendil-works', 'pi-coding-agent');
  const old = process.env.PATH;
  process.env.PATH = root;
  t.after(async () => { process.env.PATH = old; await rm(root,{recursive:true,force:true,maxRetries:4}); });
  await mkdir(dir, { recursive:true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    name:'@earendil-works/pi-coding-agent',bin:{pi:'pi.mjs'},
  }));
  await writeFile(join(dir,'pi.mjs'),[
    'import { readFileSync } from "node:fs";',
    'const cmd = readFileSync(0, "utf8");',
    'if (process.argv[process.argv.indexOf("--mode")+1]!=="json" || !process.argv.includes("--no-tools")) process.exit(5);',
    'const log = event => console.log(JSON.stringify(event));',
    'const update = (type,delta) => log({type:"message_update",assistantMessageEvent:{type,contentIndex:1,delta}});',
    'console.error("private-stderr");',
    'log({type:"session", secret:"private-credential"});',
    'log({type:"agent_start"});',
    'log({type:"message_start", message:{role:"user",content:"private-prompt"}});',
    'update("text_delta","private-user");',
    'log({type:"message_start",message:{role:"assistant",content:[],stopReason:"pending"}});',
    'log({type:"tool_execution_update",partialResult:{content:[{type:"text",text:"private-tool"}]}});',
    'update("thinking_delta","private-analysis");',
    'update("toolcall_delta","private-command");',
    'if(cmd==="bad") {console.log("private-malformed"); process.exit(0)}',
    'update("text_delta","开始");',
    'if (cmd==="wait") await new Promise(()=>setInterval(()=>{},1000));',
    'if (cmd==="cut") process.exit(0);',
    'if (cmd==="retry") {',
    '  log({type:"message_end",message:{role:"assistant",stopReason:"error",errorMessage:"private-failure"}});',
    '  log({type:"agent_end",willRetry:true}); log({type:"agent_start"});',
    '  log({type:"message_start",message:{role:"assistant",content:[],stopReason:"pending"}});',
    '  log({type:"message_update",message:{role:"tool"},assistantMessageEvent:{type:"text_delta",contentIndex:0,delta:"private-data"}});',
    '}',
    'if (cmd==="large") console.log("x".repeat(3*1024*1024));',
    'update("text_delta","暂定");',
    'log({type:"message_end",message:{role:"assistant",stopReason:cmd==="error"?"error":"stop",',
    '  errorMessage:"401 private-token",content:[{type:"thinking",thinking:"private-thought"},',
    '  {type:"text",text:"开始\\u2029完成。",textSignature:"private-signature"},{type:"text",text:"Authorization: Bearer private-secret"}]}});',
    'log({type:"agent_end",messages:[{role:"user",content:"private-history"}],willRetry:false});',
    'log({type:"agent_settled",aborted:false});',
  ].join('\n'));
}

test('Pi JSONL previews only answer blocks, reconciles message_end and ignores metadata', async t => {
  await fakePi(t);
  const seen=[];
  const answer=await runEngine({engine:'pi',prompt:'ok',onPartial:x=>seen.push(x)});
  assert.equal(seen[0],'开始');
  assert.equal(seen.at(-1),answer);
  assert.equal(answer,'开始\u2029完成。\n[已隐藏]');
  assert.doesNotMatch(seen.join(''),/private/);
});

test('Pi does not treat deltas alone as success or expose diagnostics', async t => {
  await fakePi(t);
  for (const prompt of ['error','bad','cut','large']) {
    await assert.rejects(runEngine({engine:'pi',prompt,onPartial() {}}),
      e=>e.message.includes('Pi')&&!e.message.includes('private'));
  }
});

test('Pi clears the failed attempt and publishes only the retried final answer', async t => {
  await fakePi(t);
  const seen=[];
  const result=await runEngine({engine:'pi',prompt:'retry',onPartial:x=>seen.push(x)});
  assert.equal(seen[0],'开始');
  assert.equal(seen[1],'');
  assert.doesNotMatch(seen.join(''),/private/);
  assert.equal(seen.at(-1),result);
  assert.match(result,/完成/);
});

test('Pi onPartial may interrupt a running process and an observer failure cannot hide the final answer', async t => {
  await fakePi(t);
  const c=new AbortController();
  await assert.rejects(runEngine({engine:'pi',prompt:'wait',signal:c.signal,timeoutMs:4000,
    onPartial(){ c.abort(); }}), {name:'AbortError'});
  assert.match(await runEngine({engine:'pi',prompt:'ok',onPartial(){throw Error('observer');}}),/完成/);
});
