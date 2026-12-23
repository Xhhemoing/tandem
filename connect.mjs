// Local discovery is metadata only. T3 history is read on an explicit selection.
import { execFile } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { access, lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const safeName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
const safeThread = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const capText = 16_000;
const maxSkill = 128 * 1024;
const label = '[已隐藏]';
const knownTools = new Map([
  ['t3-gate', '调研与交付检查'],
  ['dot-delegate', 'Dot 跨模型协作'],
  ['gemini-app', 'Gemini 调研'],
  ['fastsh', '本地终端'],
  ['flow-app', 'Flow 创作'],
]);

// Best-effort scrubbing, not permission to send a transcript or skill elsewhere.
function clean(text) {
  return text
    .replace(/\x1b\[[\d;]*m/g, '')
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, label)
    .replace(/<(?<tag>tool_call|tool_result|system-reminder|environment_context|function_calls|user_instructions)\b[^>]*>[\s\S]*?(?:<\/\k<tag>>|$)/gi, '')
    .replace(/^.*(?:\b(?:authorization|cookie|set-cookie|password|passwd|secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|private[_ -]?key|token|credential)\b|_(?:secret|api_key|token|password))["']?[ \t]*[:=].*$/gim, label)
    .replace(/(?:口令|密码|密钥|验证码|令牌|密码是|密钥是|令牌是)\s*[:：=]?\s*\S+/g, label)
    .replace(/\b(?:Bearer|Basic)\s+[^\s]+|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|eyJ)[A-Za-z0-9_./+-]{8,}/gi, label)
    .replace(/(?:t3-thread|file):\/\/[^\s)]+|https?:\/\/[^\s/]+:[^\s/]+@[^\s]+|https?:\/\/[^\s?]+\?[^\s]+/gi, label)
    .replace(/(?:[A-Za-z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)[^\s\\/:]+/gi, '~')
    .replace(/[\w.+-]{1,64}@[\w.-]{1,240}\.[a-z]{2,}/gi, label)
    .trim();
}

function preview(s, size) {
  return typeof s === 'string' ? clean(s).replace(/\s+/g, ' ').slice(0, size) : '';
}

async function firstFile(candidates) {
  for (const path of candidates) {
    if (!path || !isAbsolute(path)) continue;
    try {
      await access(path);
      if ((await stat(path)).isFile()) return path;
    } catch { /* Optional local integration. */ }
  }
}

function skillMeta(source) {
  const fm = source.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!fm) return null;
  const field = key => fm[1].match(new RegExp('^' + key + ':[ \\t]*(.+)$', 'm'))?.[1]
    .trim().replace(/^(['"])(.+)\1$/, '$2');
  const name = field('name');
  let description = field('description');
  if (description && /^[|>][-+]?$/u.test(description)) {
    description = fm[1].match(/^description:[ \t]*[|>][-+]?\r?\n((?:[ \t]+[^\r\n]+(?:\r?\n|$))+)/m)?.[1];
  }
  if (!safeName.test(name ?? '') || !description) return null;
  return { id: name, name, description: preview(description, 220) };
}

async function skillsAt(home) {
  const roots = [join(home, '.agents', 'skills'), join(home, '.pi', 'agent', 'skills')];
  // Some Pi installations link a single domain skill from this directory.
  const allowed = new Set([...roots, join(home, '.agents', 'skills-domain')].map(p => resolve(p)));
  const found = new Map();
  for (const dir of roots) {
    const names = await readdir(dir).catch(() => []);
    for (const name of names.sort()) {
      if (!safeName.test(name)) continue;
      try {
        const folder = await realpath(join(dir, name));
        if (!allowed.has(dirname(folder))) continue;
        const file = join(folder, 'SKILL.md');
        const info = await lstat(file);
        if (!info.isFile() || info.size > maxSkill || await realpath(file) !== file) continue;
        const meta = skillMeta(await readFile(file, 'utf8'));
        if (!meta || found.has(meta.id)) continue;
        found.set(meta.id, { meta, file });
      } catch { /* Missing, inaccessible or removed skills are ignored. */ }
    }
  }
  return found;
}

async function mcpNames(home) {
  try {
    const file = join(home, '.pi', 'agent', 'mcp.json');
    const info = await lstat(file);
    if (!info.isFile() || info.size > 1024 * 1024) return [];
    const cfg = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    const entries = cfg.mcpServers ?? cfg.servers;
    if (!entries || Array.isArray(entries)) return [];
    return Object.entries(entries).flatMap(([name, spec]) => {
      if (!safeName.test(name) || clean(name) !== name || !spec || spec.enabled === false || spec.disabled === true) return [];
      const kind = typeof spec.command === 'string' ? '本机命令' : typeof spec.url === 'string' ? '远程地址' : '';
      const feature = knownTools.get(name);
      return kind ? [{ id: 'mcp-' + name, name, detail: (feature ? feature + ' · ' : '') +
        'Pi MCP ' + kind + '已配置，未验证连接' }] : [];
    });
  } catch { return []; }
}

async function cliJson(cli, args) {
  // Windows Node cannot directly execute .cmd. The only dynamic tokens allowed
  // on this path are a restricted local project argument or an enumerated id.
  const options = { windowsHide: true, timeout: 40_000, maxBuffer: 8 * 1024 * 1024, cwd: homedir() };
  const batch = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cli);
  if (batch && [cli, ...args].some(s => /[%"!^<>|&\r\n]/.test(s))) {
    throw new Error('路径中有不支持的字符，请改用项目 ID。');
  }
  try {
    const result = batch
      ? await execute(process.env.ComSpec || 'cmd.exe',
        ['/d', '/s', '/v:off', '/c', '"' + [cli, ...args].map(s => '"' + s + '"').join(' ') + '"'],
        { ...options, windowsVerbatimArguments: true })
      : await execute(cli, args, options);
    return JSON.parse(result.stdout.replace(/^\uFEFF/, ''));
  } catch {
    // Never send CLI output, paths or internal service details to the browser.
    throw new Error('T3 读取失败，请检查桌面服务是否在线及项目是否存在。');
  }
}

function importText(messages) {
  const rows = [];
  let remaining = capText;
  for (const message of messages.slice(-32).reverse()) {
    if (!message || !['user', 'assistant'].includes(message.role) ||
        typeof message.text !== 'string' || message.toolCallId || message.toolCalls?.length ||
        message.type && message.type !== 'text' && message.type !== 'message') continue;
    const text = clean(message.text);
    if (!text) continue;
    const prefix = message.role === 'user' ? '用户\n' : '助手\n';
    const n = Math.min(remaining - prefix.length - 2, 6000);
    if (n < 60 || rows.length === 12) break;
    const row = prefix + (text.length > n ? '…' + text.slice(1 - n) : text);
    rows.unshift(row);
    remaining -= row.length + 2;
  }
  return rows.join('\n\n');
}

export function createLocalConnector({
  home = homedir(), cli = process.env.T3CODE_CLI_PATH,
  path = process.env.PATH ?? '', run = cliJson, t3Home = process.env.T3CODE_HOME || join(home, '.t3'),
} = {}) {
  const salt = randomBytes(32);
  const handles = new Map();
  const dirs = path.split(delimiter).filter(p => p && isAbsolute(p));
  const candidates = (name, bin, suffixes) =>
    [bin, ...dirs].flatMap(dir => suffixes.map(s => join(dir, name + s)));
  const t3 = () => firstFile([cli, ...candidates('t3', join(home, '.t3', 'bin'),
    process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''])]);

  async function discoverLocal() {
    const [map, tools, executable] = await Promise.all([skillsAt(home), mcpNames(home), t3()]);
    const agents = join(home, '.agents');
    const helpers = [
      ['t3-gate', 'T3 Gate', '调研和交付检查', [join(agents, 'tools', 't3-gate', 'mcp-server.mjs')]],
      ['gask', 'Gask · Gemini', 'Gemini 本机命令', candidates('gask', join(home, '.local', 'bin'), ['', '.cmd', '.exe', '.ps1'])],
      ['dot-delegate', 'Dot', '跨模型协作', [join(agents, 'tools', 'dot-mcp', 'index.mjs')]],
      ['t3-toolkit', 'T3 Toolkit', '本地项目与经验工具', [join(agents, 't3.py'), join(agents, 'skills', 't3_sdk.py')]],
    ];
    for (const [id, name, detail, files] of helpers) {
      if (!tools.some(t => t.id === 'mcp-' + id) && await firstFile(files)) {
        tools.push({ id, name, detail: detail + ' · 已发现，未启动' });
      }
    }
    if (executable) tools.push({ id: 't3', name: 'T3 Code', detail: '已发现命令行 · 可按需只读导入会话' });
    return { skills: Array.from(map.values(), s => s.meta), tools, t3: Boolean(executable) };
  }

  async function readSkill(id) {
    if (typeof id !== 'string' || !safeName.test(id)) throw new Error('技能标识无效。');
    const entry = (await skillsAt(home)).get(id);
    if (!entry || await realpath(entry.file).catch(() => null) !== entry.file) throw new Error('找不到该本机技能。');
    try {
      const source = await readFile(entry.file, 'utf8');
      if (source.length <= maxSkill && skillMeta(source)?.id === id) return clean(source);
    } catch { /* Avoid exposing a private path. */ }
    throw new Error('技能内容已变更，请刷新。');
  }

  async function listThreads(project) {
    const target = project == null || project === '' || project === 'scratch' ? join(t3Home, 'scratch') : project;
    if (typeof target !== 'string' || target.length > 500 ||
        !/^[\p{L}\p{M}\p{N}_./\\: ()+-]+$/u.test(target) || !target.trim() ||
        /^[-\s]|^[/\\]{2}/.test(target)) throw new Error('请输入有效的本机项目路径或项目 ID。');
    const binary = await t3();
    if (!binary) throw new Error('未找到 T3 Code 命令行。');
    const result = await run(binary, ['thread', 'list', '--project', target, '--json']);
    const rows = Array.isArray(result) ? result : result?.threads;
    if (!Array.isArray(rows)) throw new Error('无法识别这个版本的 T3 会话列表。');
    const items = [];
    for (const row of rows) {
      if (!row || row.parentThreadId || typeof row.threadId !== 'string' || !safeThread.test(row.threadId)) continue;
      const id = createHmac('sha256', salt).update(row.threadId).digest('hex').slice(0, 32);
      handles.set(id, row.threadId);
      const updatedAt = Date.parse(row.updatedAt ?? row.createdAt);
      items.push({ id, title: preview(row.title, 130) || '未命名会话',
        updatedAt: Number.isFinite(updatedAt) ? new Date(updatedAt).toISOString() : '' });
    }
    return items;
  }

  async function readThread(id) {
    const target = handles.get(id);
    if (!target) throw new Error('请先刷新列表并选择会话。');
    const binary = await t3();
    if (!binary) throw new Error('未找到 T3 Code 命令行。');
    const data = await run(binary, ['thread', 'show', target, '--messages', '32', '--json']);
    if (data?.thread?.threadId !== target || !Array.isArray(data.messages)) throw new Error('未能读取指定会话。');
    const text = importText(data.messages);
    if (!text) throw new Error('最近的记录中没有可导入的对话。');
    return { title: preview(data.thread.title, 130) || '未命名会话', text };
  }

  return { discoverLocal, readSkill, listThreads, readThread };
}

export const { discoverLocal, readSkill, listThreads, readThread } = createLocalConnector();

export { clean }
