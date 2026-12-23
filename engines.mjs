// Text-only, one-turn adapters. No shell, persisted conversation, or executable supplied by a job.
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

const windows = process.platform === 'win32';
const limit = 2 * 1024 * 1024;
const ollama = 'http://127.0.0.1:11434/api';
const engines = new Map([
  ['codex', { label: 'Codex', packages: ['@openai/codex'], mode: '只读沙箱' }],
  ['pi', { label: 'Pi', packages: ['@earendil-works/pi-coding-agent', '@mariozechner/pi-coding-agent'], mode: '关闭扩展和工具' }],
  ['claude', { label: 'Claude Code', packages: ['@anthropic-ai/claude-code'], mode: '关闭工具和 MCP' }],
  ['ollama', { label: 'Ollama' }],
  ['gemini', { label: 'Gemini', mode: 'gask 单次请求，内容会发往 Gemini' }],
]);

async function file(path, executable = false) {
  try {
    if (executable) await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch { return false; }
}

// Windows npm installs .cmd launchers. Start the package bin directly to avoid cmd.exe
// reinterpreting user data. Ignore PATH entries relative to the current working directory.
async function findCli(id) {
  if (id === 'gemini') {
    const script = join(homedir(), '.agents', 'scripts', 'gemini-cli.mjs');
    return await file(script) ? { bin: process.execPath, args: [], script } : null;
  }
  const dirs = new Set((process.env.PATH || '').split(delimiter)
    .map(x => x.replace(/^"|"$/g, '')).filter(isAbsolute));
  for (const dir of dirs) {
    const native = join(dir, windows ? id + '.exe' : id);
    if (await file(native, true)) return { bin: native, args: [] };
    for (const name of engines.get(id).packages) {
      const root = join(dir, 'node_modules', name);
      try {
        const meta = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
        if (meta.name !== name) continue;
        const path = resolve(root, typeof meta.bin === 'string' ? meta.bin : meta.bin[id]);
        const rel = relative(root, path);
        if (isAbsolute(rel) || rel.startsWith('..') || !await file(path)) continue;
        if (/\.[cm]?js$/i.test(path)) return { bin: process.execPath, args: [path] };
        if (windows && /\.exe$/i.test(path)) return { bin: path, args: [] };
      } catch { /* Not a supported npm install. */ }
    }
  }
  return null;
}

// These engines emit LF-delimited UTF-8. U+2028/U+2029 are legal inside a JSON
// string and must not split records. Never include raw wire data in an error.
function jsonLines(label, consume) {
  let pending = '';
  const parse = line => {
    if (!line.trim()) return;
    let row;
    try { row = JSON.parse(line); } catch { /* handled below */ }
    if (!row || typeof row !== 'object' || Array.isArray(row))
      throw new Error(label + ' 返回的事件格式不正确。');
    consume(row);
  };
  return {
    push(chunk) {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) parse(line);
    },
    end() { parse(pending); },
  };
}

// Only assistant text is eligible. Also suppress common inline reasoning tags
// used by older local models and obvious credentials echoed by a provider.
function visible(text) {
  return stripVTControlCharacters(text)
    .replace(/<(think|thinking|analysis|tool_call|tool_result)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, '[已隐藏]')
    .replace(/^.*(?:authorization|api[_ -]?key|password|access[_ -]?token|refresh[_ -]?token|secret|cookie)["']?[ \t]*[:=].*$/gim, '[已隐藏]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s]+|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA)[\w./+-]+/gi, '[已隐藏]');
}

function preview(onPartial, signal) {
  let previous = '', next = 0;
  return (text, force = false) => {
    if (signal.aborted || (!force && performance.now() < next)) return;
    const value = visible(text);
    if (value === previous) return;
    previous = value;
    next = performance.now() + 75;
    try { onPartial(value); } catch { /* A UI observer must not abort the run. */ }
  };
}

// Pi's message_end is authoritative, including after automatic retries.
function piStream(show) {
  let active = false, blocks = new Map(), answer = '', failed;
  const parser = jsonLines('Pi', row => {
    const m = row.message;
    if (row.type === 'agent_start' || row.type === 'agent_end' && row.willRetry) {
      active = false; answer = ''; failed = undefined; show('', true);
    } else if (row.type === 'message_start') {
      active = m?.role === 'assistant';
      if (active) { blocks = new Map(); answer = ''; failed = undefined; show('', true); }
    } else if (row.type === 'message_update' && active && (!m || m.role === 'assistant')) {
      const part = row.assistantMessageEvent;
      const i = part?.contentIndex;
      if (!Number.isSafeInteger(i) || i < 0) return;
      if (part.type === 'text_delta' && typeof part.delta === 'string') {
        blocks.set(i, (blocks.get(i) || '') + part.delta);
      } else if (part.type === 'text_end' && typeof part.content === 'string') {
        blocks.set(i, part.content);
      } else return;
      show([...blocks.values()].join('\n'));
    } else if (row.type === 'message_end' && m?.role === 'assistant') {
      active = false;
      if (m.stopReason !== 'stop' || !Array.isArray(m.content)) {
        answer = '';
        failed = m.stopReason === 'length' ? new Error('Pi 输出已截断，请缩小任务。')
          : failure('Pi', null, typeof m.errorMessage === 'string' ? m.errorMessage : '');
      } else {
        answer = m.content.filter(x => x?.type === 'text' && typeof x.text === 'string').map(x => x.text).join('\n');
        failed = undefined;
      }
      show(answer, true);
    } else if (row.type === 'agent_settled' && row.aborted) {
      throw new Error('Pi 已中止任务。');
    }
  });
  return {
    push: parser.push,
    finish() {
      parser.end();
      if (failed) throw failed;
      if (active || !answer) throw new Error('Pi 未返回完整答复。');
      return visible(answer);
    },
  };
}

async function localRequest(path, signal, data, show) {
  const response = await fetch(ollama + path, {
    method: data ? 'POST' : 'GET', signal, redirect: 'error',
    ...data && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Ollama HTTP ' + response.status);
  }
  let bytes = 0;
  const parts = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let answer = '', done = false;
  const parser = show && jsonLines('Ollama', row => {
    if (row.error || done || row.done_reason === 'length')
      throw new Error('Ollama 未返回完整答复，请检查模型或缩小任务。');
    if (row.message?.role === 'assistant' && typeof row.message.content === 'string') {
      answer += row.message.content;
      show(answer);
    }
    done = row.done === true;
  });
  for await (const part of response.body) {
    signal.throwIfAborted();
    bytes += part.byteLength;
    if (bytes > limit) throw new Error('Ollama 返回过大，请缩小任务。');
    if (parser) parser.push(decoder.decode(part, { stream: true }));
    else parts.push(part);
  }
  if (parser) {
    parser.push(decoder.decode());
    parser.end();
    if (!done) throw new Error('Ollama 返回的答复中途断开。');
    show(answer, true);
    return { message: { content: visible(answer) } };
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

async function localModel(signal) {
  const { models } = await localRequest('/tags', signal);
  const preferred = process.env.TANDEM_OLLAMA_MODEL;
  return models?.find(m => typeof m.name === 'string' && m.name &&
    !m.remote_model && !m.remote_host && !/(?:[:\-]cloud$|embed|rerank)/i.test(m.name) &&
    (!preferred || m.name === preferred))?.name;
}

/** Does not execute CLIs or read login files. Probe only the local Ollama catalogue. */
export async function discoverEngines() {
  return Promise.all(Array.from(engines, async ([id, spec]) => {
    const entry = { id, label: spec.label };
    if (id === 'ollama') {
      try {
        const model = await localModel(AbortSignal.timeout(1200));
        return { ...entry, available: !!model, detail: model || '未找到本地对话模型' };
      } catch {
        return { ...entry, available: false, detail: '本机 11434 端口未响应或模型清单不可用' };
      }
    }
    const available = !!await findCli(id);
    return { ...entry, available, detail: available ? spec.mode + ' · 未验证登录' :
      (id === 'gemini' ? '未发现本地 gask 脚本' : '未在 PATH 找到 ' + spec.label) };
  }));
}

function stopTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (!windows) {
    // Separate process group also covers children of Node-based CLI wrappers.
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    return;
  }
  const killer = spawn(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
    ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 4000 });
  killer.on('error', () => child.kill());
  killer.on('close', code => { if (code !== 0) child.kill(); });
}

function failure(label, code, text) {
  // Never surface raw subprocess streams. They can echo credentials or the full prompt.
  let reason = '请检查本机命令行配置和网络';
  if (/401|403|not logged|sign in|log in|login|authenticat|api[ _-]?key|unauthorized/i.test(text))
    reason = '请先在本机命令行完成登录或检查授权';
  else if (/quota|rate limit|429|exhausted|insufficient credits/i.test(text))
    reason = '请检查额度或稍后重试';
  else if (/unexpected argument|unrecognized (?:option|argument)|unknown (?:flag|option|argument)/i.test(text))
    reason = '当前命令行版本不支持所需参数，请更新';
  return new Error(label + ' 运行失败（' + (code ?? '中断') + '），' + reason + '。');
}

// gask accepts a positional prompt. Populate its JS argument list from stdin in memory.
// The OS command line contains only this constant bootstrap and local paths.
const gask = `
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, script, output] = process.argv;
process.argv = [process.execPath, script, '请完成以下任务。\\n' + readFileSync(0, 'utf8'), '--single', '--save', output];
await import(pathToFileURL(script).href);`;

function cliArgs(id, cli, output, web, streaming) {
  switch (id) {
    case 'codex': return ['-a', 'never', ...(web ? ['--search'] : []), 'exec', '--ephemeral', '--ignore-user-config',
      '--skip-git-repo-check', '--sandbox', 'read-only', '-c', 'features.shell_tool=false',
      ...(!web ? ['-c', 'web_search="disabled"'] : []),
      '-c', 'features.multi_agent=false', '--color', 'never', '--output-last-message', output, '-'];
    case 'pi': return ['--print', '--mode', streaming ? 'json' : 'text', '--no-session', '--no-tools', '--no-extensions',
      '--no-mcp', '--no-skills', '--no-context-files', '--no-prompt-templates', '--no-themes',
      '--no-approve', '--offline'];
    case 'claude': return ['--print', '--output-format', 'text', '--tools', '', '--safe-mode',
      '--strict-mcp-config', '--no-session-persistence', '--permission-mode', 'dontAsk'];
    case 'gemini': return ['--input-type=module', '-e', gask, cli.script, output];
    default: throw new Error('未知引擎。');
  }
}

function execute(cli, args, label, cwd, prompt, signal, stream) {
  signal.throwIfAborted();
  return new Promise((resolveResult, reject) => {
    const env = { ...process.env, NO_COLOR: '1' };
    for (const key of Object.keys(env)) {
      if (/^(?:TANDEM_|NODE_OPTIONS$)/i.test(key)) delete env[key];
    }
    const child = spawn(cli.bin, [...cli.args, ...args], {
      cwd, env, detached: !windows, windowsHide: true, shell: false, stdio: 'pipe',
    });
    let out = '', err = '', stopped = null, bytes = 0;
    const stop = reason => {
      if (stopped) return;
      stopped = reason;
      stopTree(child);
    };
    const cancel = () => stop(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (stopped) return;
      bytes += stream ? Buffer.byteLength(chunk) : chunk.length;
      if (bytes > limit) return stop(new Error(label + ' 输出过长，请拆分任务。'));
      if (stream) {
        try { stream.push(chunk); } catch (error) { stop(error); }
      } else out += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', chunk => { err = (err + chunk).slice(-8192); });
    child.on('error', () => { stopped ??= new Error(label + ' 未能启动，请检查安装与文件权限。'); });
    child.on('close', code => {
      signal.removeEventListener('abort', cancel);
      if (stopped) reject(stopped);
      else if (code !== 0) reject(failure(label, code, err + out.slice(-4096)));
      else {
        try { resolveResult(stream ? stream.finish() : out); }
        catch (error) { reject(error); }
      }
    });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') stop(new Error(label + ' 未能接收任务。'));
    });
    child.stdin.end(prompt, 'utf8');
  });
}

async function runCli(id, label, prompt, signal, web, show) {
  const cli = await findCli(id);
  if (!cli) throw new Error('本机未找到 ' + label + '，请选择其他引擎。');
  signal.throwIfAborted();
  // Never evaluate project .claude/.pi/.codex files from an imported workspace.
  const dir = await mkdtemp(join(tmpdir(), 'tandem-'));
  try {
    const output = join(dir, 'answer.md');
    const stream = id === 'pi' && show ? piStream(show) : undefined;
    const out = await execute(cli, cliArgs(id, cli, output, web, !!stream), label, dir, prompt, signal, stream);
    if (id !== 'codex' && id !== 'gemini') return out;
    if (!await file(output)) throw new Error(label + ' 未返回最终答复，请检查命令行版本。');
    if ((await stat(output)).size > limit) throw new Error(label + ' 答复过大，请拆分任务。');
    return await readFile(output, 'utf8');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

/** All context must be in prompt. A caller's cwd is intentionally never used to load project tools. */
export async function runEngine({ engine, prompt, signal, onProgress, onPartial, timeoutMs = 300_000, web = false }) {
  const spec = engines.get(engine);
  if (!spec) throw new Error('不支持的引擎。');
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('请输入任务内容。');
  if (Buffer.byteLength(prompt) > limit) throw new Error('任务过长，请拆分后再试。');
  const timeout = AbortSignal.timeout(timeoutMs);
  const active = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    active.throwIfAborted();
    onProgress?.('正在使用 ' + spec.label + ' 处理任务');
    const show = typeof onPartial === 'function' ? preview(onPartial, active) : undefined;
    let result;
    if (engine === 'ollama') {
      const model = await localModel(active);
      if (!model) throw new Error('Ollama 未找到可用的本地对话模型。');
      onProgress?.('使用本地模型 ' + model);
      const reply = await localRequest('/chat', active, {
        model, stream: !!show, messages: [{ role: 'user', content: prompt }],
      }, show);
      result = reply.message?.content;
    } else result = await runCli(engine, spec.label, prompt, active, web === true, show);
    active.throwIfAborted();
    const text = typeof result === 'string' && stripVTControlCharacters(result).trim();
    if (!text) throw new Error(spec.label + ' 未返回文本，请检查模型设置。');
    return text;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('任务已取消。', 'AbortError');
    if (timeout.aborted) throw new Error(spec.label + ' 响应超时，请缩小任务或重试。');
    if (engine === 'ollama' && !error.message?.startsWith('Ollama'))
      throw new Error('无法读取 Ollama 响应，请检查本机服务和模型。');
    throw error;
  }
}
