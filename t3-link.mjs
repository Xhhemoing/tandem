// Local-only T3 bridge. Thread handles and dispatch confirmations expire in memory.
// A durable binding never contains the prompt, reply, project path or CLI credentials.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { clean } from './connect.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const safeId = v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/.test(v);
const activeStates = new Set(['preparing','queued','starting','running','waiting']);
const label = t => typeof t === 'string' && clean(t).replace(/\s+/g, ' ').slice(0, 120) || '未命名会话';
const available = t => !t.parentThreadId && !t.readOnly && !t.archived && !t.waitingForInput &&
  !t.activeRunId && !t.pendingRequestCount && !t.pendingBackgroundTasks?.length &&
  ['idle','completed','interrupted','failed','cancelled','rolled_back'].includes(t.status);

function findCLI() {
  const bins = process.platform === 'win32' ? ['t3.exe', 't3.cmd', 't3.bat'] : ['t3'];
  const dirs = [join(homedir(), '.t3', 'bin'), ...(process.env.PATH || '').split(delimiter).filter(isAbsolute)];
  for (const file of [process.env.T3CODE_CLI_PATH, ...dirs.flatMap(d => bins.map(b => join(d,b)))]) {
    if (file && isAbsolute(file) && statSync(file, {throwIfNoEntry:false})?.isFile()) return file;
  }
  throw Error('没有找到 T3 CLI。可复制交接内容，在 T3 中执行后手动贴回。');
}

async function execute(args, input) {
  const file = findCLI();
  const batch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(file);
  if (batch && [file,...args].some(s => /[%"!^<>|&\r\n]/.test(s))) throw Error('路径中有不支持的字符，请改用项目 ID。');
  const launch = batch ? [process.env.ComSpec || 'cmd.exe',
    ['/d','/s','/v:off','/c','"' + [file,...args].map(s => '"' + s + '"').join(' ') + '"']] : [file,args];
  return new Promise((resolve,reject) => {
    const child = execFile(...launch, {
      windowsHide:true, windowsVerbatimArguments:batch, cwd:homedir(), timeout:40_000,
      maxBuffer:8 * 1024 * 1024, encoding:'utf8'
    }, (err, stdout) => {
      if (err) return reject(Error('无法连接 T3，请检查服务、项目和 CLI 版本。'));
      try { resolve(JSON.parse(stdout.replace(/^\uFEFF/,''))); }
      catch { reject(Error('无法辨认 T3 回执，请前往原会话核对。')); }
    });
    // Never interpolate the user's instructions or document into shell arguments.
    child.stdin?.on('error', () => {}).end(input ?? '');
  });
}

// CLI links may be Markdown or raw. Reconstruct only matching, allowlisted targets.
function linkFor(thread) {
  const raw = typeof thread.link === 'string' ? thread.link : '';
  const match = raw.match(/(?:^|\()(?:t3-thread:\/\/v2\/|https:\/\/app\.t3\.codes\/threads\/)([\w.:%-]+)\/([\w.:%-]+)\)?$/);
  if (match) {
    try {
      const env = decodeURIComponent(match[1]);
      if (safeId(env) && decodeURIComponent(match[2]) === thread.threadId)
        return 'https://app.t3.codes/threads/' + encodeURIComponent(env) + '/' + encodeURIComponent(thread.threadId);
    } catch { /* Use the local thread reference instead. */ }
  }
  return 't3-thread://v1/' + encodeURIComponent(thread.threadId);
}

function checkText(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 120000 || text.includes('\0'))
    throw Error('交接内容请控制在 1 到 12 万字之间。');
  return text;
}

export function t3Link(dir, {run = execute} = {}) {
  const folder = join(dir, 't3-links');
  const choices = new Map(), previews = new Map(), busy = new Set();
  const saved = path => {
    try {
      const row = JSON.parse(readFileSync(path,'utf8'));
      if (!safeId(row?.threadId) || (row.runId !== null && !safeId(row.runId))) throw Error();
      return row;
    } catch(e) {
      if (e.code === 'ENOENT') return null;
      throw Error('本机 T3 交接记录损坏，请核对原会话后解除关联。');
    }
  };
  const status = row => row ? {bound:true, uncertain:!row.runId, link:linkFor(row), sentAt:row.sentAt} : {bound:false};
  const show = async (threadId,n) => {
    const reply = await run(['thread','show',threadId,'--messages',String(n),'--json']);
    if (reply?.thread?.threadId !== threadId) throw Error('会话不匹配，已停止交接。');
    return reply;
  };
  function snapshot(thread) {
    if (!available(thread) || thread.pendingRequestCount !== 0 || thread.activeRunId !== null)
      throw Error('请选择空闲、没有待确认问题的 T3 会话。');
    return JSON.stringify([thread.latestRunId,thread.itemCount,thread.model,thread.runtimeMode,thread.title]);
  }
  function remember(map,data,limit) {
    if (map.size >= limit) map.delete(map.keys().next().value);
    const key = randomUUID();
    map.set(key, data);
    return key;
  }

  return async function handle(action, b = {}) {
    if (typeof b.ref !== 'string' || !b.ref.trim() || b.ref.length > 500) throw Error('缺少交接来源。');
    const key = digest(b.ref), path = join(folder,key+'.json');
    if (action === 'status') return status(saved(path));
    if (busy.has(key)) throw Error('正在处理这次交接，请稍后再试。');
    if (action === 'clear') {
      for (const [id,v] of previews) if (v.key === key) previews.delete(id);
      try { unlinkSync(path); } catch(e) { if (e.code !== 'ENOENT') throw e; }
      return {bound:false};
    }
    if (action === 'list') {
      const target = b.filter || join(process.env.T3CODE_HOME || join(homedir(),'.t3'),'scratch');
      if (typeof target !== 'string' || target.length > 500 || /^[-\s]|^[/\\]{2}/.test(target) ||
          !/^[\p{L}\p{M}\p{N}_./\\: ()+-]+$/u.test(target)) throw Error('请输入本机项目路径或项目 ID。');
      const data = await run(['thread','list','--project',target,'--json']);
      const rows = Array.isArray(data) ? data : data?.threads;
      if (!Array.isArray(rows)) throw Error('无法读取会话列表。');
      const threads = rows.filter(t => safeId(t?.threadId) && !t.parentThreadId && !t.readOnly && !t.archived)
        .slice(0, 500).map(t => ({
          id:remember(choices, {key, threadId:t.threadId}, 2000),
          title:label(t.title), enabled:available(t), link:linkFor(t)
        }));
      return {threads};
    }
    const row = saved(path);
    if (action === 'read') {
      if (!row?.runId) throw Error('没有可验证的运行回执，请到 T3 核对后手动贴回。');
      busy.add(key);
      try {
        const {thread,messages,error} = await show(row.threadId,32);
        if (thread.latestRunId !== row.runId) throw Error('会话已有其他轮次，无法核实本轮是否完成。请手动贴回。');
        if (thread.pendingRequestCount || thread.status === 'waiting') return {phase:'question'};
        if (activeStates.has(thread.status) || thread.activeRunId) return {phase:'running'};
        if (thread.status !== 'completed' || error) throw Error('本轮未成功完成，请前往 T3 检查。');
        const answer = Array.isArray(messages) && messages.findLast(m =>
          m?.role === 'assistant' && m.runId === row.runId && !m.toolCalls?.length && !m.toolCallId &&
          (!m.type || ['text','message'].includes(m.type)) && typeof m.text === 'string' && m.text.trim());
        if (!answer || answer.text.length > 180000) throw Error('未找到本轮可用的文字回复，请手动贴回。');
        const text = clean(answer.text);
        if (!text) throw Error('自动清理后没有可用内容，请手动贴回。');
        return {phase:'ready',text};
      } finally { busy.delete(key); }
    }
    if (row) throw Error('已关联一次执行，请先查看结果或解除关联。');
    if (action === 'preview') {
      const item = choices.get(b.id);
      if (!item || item.key !== key) throw Error('请重新加载并选择 T3 会话。');
      const text = checkText(b.text);
      const {thread} = await show(item.threadId,0);
      const confirm = remember(previews, {key, id:b.id, threadId:item.threadId, hash:digest(text),
        snapshot:snapshot(thread), expires:Date.now()+180000}, 128);
      return {confirm, text, title:label(thread.title), model:label(thread.model), link:linkFor(thread),
        mode:typeof thread.runtimeMode === 'string' ? label(thread.runtimeMode) : ''};
    }
    if (action !== 'send') throw Error('未知的 T3 操作。');
    const preview = previews.get(b.confirm);
    previews.delete(b.confirm);
    if (!preview || b.approved !== true || preview.key !== key || preview.id !== b.id ||
        preview.expires < Date.now() || preview.hash !== digest(checkText(b.text))) throw Error('确认已失效，请重新预览。');
    busy.add(key);
    try {
      const {thread} = await show(preview.threadId,0);
      if (snapshot(thread) !== preview.snapshot) throw Error('T3 会话有更新，请重新预览。');
      mkdirSync(folder,{recursive:true,mode:0o700});
      // Reserve before dispatch. A crash or lost acknowledgement must never trigger a retry.
      const reserved = {threadId:thread.threadId, link:linkFor(thread), sentAt:new Date().toISOString(), runId:null};
      writeFileSync(path, JSON.stringify(reserved), {mode:0o600,flag:'wx'});
      try {
        const ack = await run(['thread','send',thread.threadId,'-','--json'], b.text);
        if (ack?.threadId !== thread.threadId || !safeId(ack.runId) || ack.runId === thread.latestRunId ||
            !['started','queued'].includes(ack.delivery)) throw Error();
        const binding = {...reserved, runId:ack.runId};
        const temp = path + '.' + randomUUID();
        writeFileSync(temp, JSON.stringify(binding), {mode:0o600,flag:'wx'});
        renameSync(temp,path);
        return status(binding);
      } catch {
        throw Error('未能确认发送结果，请先查看 T3 原会话，避免重复执行。');
      }
    } finally { busy.delete(key); }
  };
}
