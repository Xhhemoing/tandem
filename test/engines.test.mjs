import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { discoverEngines, runEngine } from '../engines.mjs';

// Exercise the real process boundary with local fixtures only. Never run a user's CLIs.
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tandem test & 中文-'));
  const keys = ['PATH', 'HOME', 'USERPROFILE', 'TANDEM_OLLAMA_MODEL', 'TANDEM_HUB_ADMIN', 'Tandem_Worker_Token'];
  const original = keys.map(k => process.env[k]);
  t.after(async () => {
    keys.forEach((k, i) => {
      if (original[i] == null) delete process.env[k];
      else process.env[k] = original[i];
    });
    await rm(dir, { force: true, recursive: true, maxRetries: 5 });
  });
  process.env.PATH = process.env.HOME = process.env.USERPROFILE = dir;
  delete process.env.TANDEM_OLLAMA_MODEL;
  assert.equal(homedir(), dir);
  return dir;
}

async function packageBin(root, id, name) {
  const dir = join(root, 'node_modules', name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name, bin: { [id]: 'entry.mjs' } }));
  await writeFile(join(dir, 'entry.mjs'), [
    'import { writeFileSync } from "node:fs";',
    'let input = ""; process.stdin.setEncoding("utf8");',
    'for await (const s of process.stdin) input += s;',
    'const args = process.argv.slice(2);',
    'if(input==="environment"){console.log(JSON.stringify(Object.keys(process.env).filter(k=>/^tandem_/i.test(k))));process.exit(0)}',
    'const result = JSON.stringify({ args, input, cwd: process.cwd() });',
    'if (input === "fail") { console.error("401 private-value"); process.exit(1); }',
    'if (input === "empty") process.exit(0);',
    'if (input === "wait") await new Promise(() => setInterval(() => {}, 1000));',
    'if (input === "big") process.stdout.write("x".repeat(3 * 1024 * 1024));',
    'if (args.includes("--output-last-message")) {',
    '  writeFileSync(args[args.indexOf("--output-last-message") + 1], result);',
    '  console.log("transcript that must not be shown");',
    '} else console.log(result);',
  ].join('\n'));
}

test('desktop models do not inherit hub admin, role grants or Tandem settings',async t=>{
  const root=await fixture(t);
  await packageBin(root,'pi','@earendil-works/pi-coding-agent');
  process.env.TANDEM_HUB_ADMIN='test-only';
  process.env.Tandem_Worker_Token='test-only';
  assert.deepEqual(JSON.parse(await runEngine({engine:'pi',prompt:'environment'})),[]);
});

test('discovery checks binaries and local catalogue only, never a .cmd shell shim', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'codex.cmd'), 'exit 0');
  await packageBin(root, 'pi', '@earendil-works/pi-coding-agent');
  const spy = t.mock.method(globalThis, 'fetch', async () => Response.json({ models: [] }));
  const list = await discoverEngines();
  assert.deepEqual(list.filter(e => e.available).map(e => e.id), ['pi']);
  assert.equal(spy.mock.callCount(), 1);
  assert.equal(spy.mock.calls[0].arguments[0], 'http://127.0.0.1:11434/api/tags');
  assert.equal(spy.mock.calls[0].arguments[1].redirect, 'error');
  await assert.rejects(runEngine({ engine: 'codex', prompt: 'task' }), /本机未找到/);
  await assert.rejects(runEngine({ engine: 'arbitrary', prompt: 'task' }), /不支持/);
  await assert.rejects(runEngine({ engine: 'pi', prompt: ' ' }), /请输入/);
});

test('real child I/O preserves Unicode and punctuation, closes tools, isolates and removes cwd', async t => {
  const root = await fixture(t);
  await packageBin(root, 'pi', '@earendil-works/pi-coding-agent');
  await packageBin(root, 'claude', '@anthropic-ai/claude-code');
  await packageBin(root, 'codex', '@openai/codex');
  const prompt = '--file="a b" & 任务\n%literal% 🧭 ' + '中文'.repeat(4096);
  const progress = [];
  const [pi, claude, codex] = await Promise.all(['pi', 'claude', 'codex'].map(async engine => {
    const result = JSON.parse(await runEngine({
      engine, prompt, cwd: root, onProgress: line => progress.push(line),
    }));
    assert.equal(result.input, prompt);
    assert.equal(result.args.join(' ').includes('任务'), false);
    assert.notEqual(result.cwd, root);
    await assert.rejects(stat(result.cwd), { code: 'ENOENT' });
    return result;
  }));
  assert.equal(progress.length, 3);
  assert.equal(new Set([pi.cwd, claude.cwd, codex.cwd]).size, 3);
  assert.ok(['--no-extensions', '--no-tools', '--no-mcp', '--no-session'].every(a => pi.args.includes(a)));
  assert.ok(claude.args.includes('--safe-mode'));
  assert.equal(claude.args[claude.args.indexOf('--tools') + 1], '');
  assert.ok(codex.args.includes('--ignore-user-config'));
  assert.ok(codex.args.includes('web_search="disabled"'));
  assert.ok(!codex.args.includes('--search'));
  const live=JSON.parse(await runEngine({engine:'codex',prompt:'public research',web:true}));
  assert.ok(live.args.includes('--search') && !live.args.includes('web_search="disabled"'));
  assert.equal(codex.args[codex.args.indexOf('--sandbox') + 1], 'read-only');
  assert.equal(codex.args.at(-1), '-');
});

test('only an explicit Gemini run invokes the single-track gask adapter via stdin', async t => {
  const root = await fixture(t);
  const scripts = join(root, '.agents', 'scripts');
  await mkdir(scripts, { recursive: true });
  await writeFile(join(scripts, 'gemini-cli.mjs'),
    'import { writeFileSync } from "node:fs"; writeFileSync(process.argv.at(-1), JSON.stringify(process.argv.slice(2)));');
  const prompt = '--status\n🧩 ' + 'long'.repeat(16384);
  const args = JSON.parse(await runEngine({ engine: 'gemini', prompt }));
  assert.equal(args[0], '请完成以下任务。\n' + prompt);
  assert.deepEqual(args.slice(1,3), ['--single', '--save']);
  await assert.rejects(stat(args.at(-1)), { code: 'ENOENT' });
});

test('abort, deadline, empty/oversized answers and login errors fail closed', { timeout: 10000 }, async t => {
  await packageBin(await fixture(t), 'pi', '@earendil-works/pi-coding-agent');
  const run = (prompt, extra = {}) => runEngine({ engine: 'pi', prompt, ...extra });
  await assert.rejects(run('fail'), e => e.message.includes('授权') && !e.message.includes('private-value'));
  await assert.rejects(run('empty'), /未返回文本/);
  await assert.rejects(run('big'), /输出过长/);
  await assert.rejects(run('wait', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  const controller = new AbortController();
  const pending = run('wait', { signal: controller.signal });
  setTimeout(() => controller.abort(), 130);
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(run('wait', { timeoutMs: 120 }), /超时/);
});

test('Ollama ignores cloud and embedding models and honors explicit local selection', async t => {
  await fixture(t);
  const models = [{ name: 'q:cloud' }, { name: 'cloud-backed', remote_host: 'example.com' },
    { name: 'embed:latest' }, { name: 'small:latest' }, { name: 'large:latest' }];
  const spy = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === 'http://127.0.0.1:11434/api/tags') return Response.json({ models });
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const { model, messages, stream } = JSON.parse(options.body);
    assert.equal(stream, false);
    return Response.json({ message: { content: model + ':' + messages[0].content } });
  });
  const ask = () => runEngine({ engine: 'ollama', prompt: '任务' });
  assert.equal(await ask(), 'small:latest:任务');
  process.env.TANDEM_OLLAMA_MODEL = 'large:latest';
  assert.equal(await ask(), 'large:latest:任务');
  process.env.TANDEM_OLLAMA_MODEL = 'q:cloud';
  await assert.rejects(ask(), /本地对话模型/);
  assert.equal(spy.mock.callCount(), 5);
});
