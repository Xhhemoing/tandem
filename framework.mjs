import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const features = [
  { id: 'think', label: '判断任务难度', detail: '按目标估计工作量，建议验证方式和复核人数。' },
  { id: 'search-index', label: '查找已有研究', detail: '查最近 90 天的本机与项目研究索引，只取摘要。' },
  { id: 'search-decisions', label: '核对项目决策', detail: '在当前项目的决策记录中查找相关选择与理由。' },
  { id: 'recall', label: '复用修复经验', detail: '按当前项目和问题查找已有验证记录，跳过已失效的版本。' },
  { id: 'experience-stats', label: '盘点经验库', detail: '查看本机经验库中已验证、待验证的记录数量。' },
];

const home = () => join(homedir(), '.agents');
const noFramework = '本机未找到可用的 T3 Agent Framework 和 Python 运行环境。';

// Use the same read APIs as t3.py, avoiding its CLI usage log and project history writers.
// No query is interpolated into Python, command-line arguments or a shell.
const bridge = String.raw`
import sys, json, os
from pathlib import Path
root = Path(sys.argv[1])
sys.path.insert(0, str(root / "skills"))
def read_only(event, args):
    if event in ("subprocess.Popen", "os.system", "socket.connect", "socket.getaddrinfo", "os.mkdir", "os.remove", "os.rename", "os.rmdir", "os.truncate"):
        raise PermissionError("read only")
    if event == "open":
        path, _, flags = args
        if flags & (os.O_CREAT | os.O_TRUNC | os.O_RDWR | os.O_WRONLY | os.O_APPEND):
            raise PermissionError("read only")
        if isinstance(path, (bytes, str)):
            file = Path(os.fsdecode(path))
            if (file.name.lower() in {"auth.json", "auth.toml", ".netrc", ".npmrc", "credentials", "credentials.json", "owner_intent_profile.md"}
                    or file.name.lower().startswith(".env")
                    or any(p.lower() in {".ssh", ".gnupg", ".aws"} for p in file.parts)):
                raise PermissionError("private file")
    if event == "sqlite3.connect" and not (str(args[0]) == ":memory:" or "mode=ro" in str(args[0])):
        raise PermissionError("read only")
sys.addaudithook(read_only)
request = json.load(sys.stdin)
feature = request["feature"]
repo = request.get("cwd")
query = request.get("query")
import t3_sdk
if feature == "discover":
    names = []
    def register(module, method, name):
        if not (root / "skills" / (module + ".py")).is_file(): return
        try:
            if callable(getattr(__import__(module), method, None)): names.append(name)
        except Exception:
            pass  # Optional adapters can be absent or require a newer Python.
    register("t3_sdk", "search_index", "search-index")
    register("t3_sdk", "search_decisions", "search-decisions")
    register("t3_thinking", "classify_cognitive_demand", "think")
    register("t3_experience", "recall_scars", "recall")
    register("t3_experience", "experience_stats", "experience-stats")
    result = names
elif feature == "think":
    from t3_thinking import classify_cognitive_demand
    row = classify_cognitive_demand(query, repo_dir=repo, record_exposure=False, inspect_worktree=False)
    result = {k:row.get(k) for k in ("tier","probeRequired","recommendedBlindReviews","readOnly")}
elif feature == "search-index":
    row = t3_sdk.search_index(query=query, repo_dir=repo, days=90, limit=6)
    result = [{"topic":m.get("topic"), "summary":m.get("summary"), "date":m.get("date")}
        for m in row.get("matches", []) if not m.get("archived") and not any(p in str(m.get("path")).lower() for p in ("profile", "private", "credential", "auth.json"))]
elif feature == "search-decisions":
    row = t3_sdk.search_decisions(query=query, repo_dir=repo, limit=6)
    result = [{k:m.get(k) for k in ("question","decision","reason")} for m in row.get("matches", [])] if row.get("ok") else None
elif feature == "recall":
    from t3_experience import recall_scars
    row = recall_scars(query=query, repo=repo, repo_dir=Path(repo), verified_only=True, limit=5)
    result = [{k:m.get(k) for k in ("errorSig","rootCause")} for m in row.get("hits", []) if m.get("tier")=="verified" and not m.get("staleBlob")]
elif feature == "experience-stats":
    from t3_experience import experience_stats
    row = experience_stats()
    result = {"total":row["totalScars"], "verified":row["verifiedScars"]} if row.get("exists") else None
else:
    raise ValueError("unknown feature")
print(json.dumps(result, ensure_ascii=False))
`;

const cleanEnv = () => {
  const env = { T3_NO_USAGE_LOG: '1', T3_EVAL_HARNESS: '1', PYTHONUTF8: '1' };
  for (const key of ['PATH', 'SystemRoot', 'USERPROFILE', 'HOME', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'LANG']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
};

function invoke(exe, request, signal) {
  return new Promise((accept, reject) => {
    const root = home();
    const args = ['-I', '-B', '-X', 'utf8', '-c', bridge, root];
    const child = execFile(exe, args, {
      encoding: 'utf8', windowsHide: true, timeout: 12_000, maxBuffer: 128 * 1024,
      env: cleanEnv(), cwd: root, signal,
    }, (error, stdout) => {
      if (error) return reject(error);
      try { accept(JSON.parse(stdout)); } catch { reject(new Error('本地框架没有返回预期数据。')); }
    });
    child.stdin?.on('error', () => {}); // Exit errors are handled by the callback.
    child.stdin?.end(JSON.stringify(request));
  });
}

async function probe(signal) {
  signal?.throwIfAborted();
  for (const file of ['t3.py', 'skills/t3_sdk.py']) {
    if (!await stat(join(home(), file)).then(s => s.isFile(), () => false)) return;
  }
  for (const exe of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    try {
      const names = await invoke(exe, { feature: 'discover' }, signal);
      if (Array.isArray(names) && names.length) return { exe, names };
    } catch { signal?.throwIfAborted(); }
  }
}

export async function discoverFramework() {
  const info = await probe();
  return { available: Boolean(info), features: features.filter(f => info?.names.includes(f.id)) };
}

// Drop private lines rather than carrying partly redacted credentials into saved results.
function excerpt(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.normalize('NFKC').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  if (/owner[_ -]|private|profile|secret|password|passphrase|token|bearer|api[ _-]?key|auth\b|session[id_ -]|thread|cookie|credential|user[ _-]?name|sk-|ghp_|账号|账户|隐私|私有|令牌|凭据|密钥|密码|用户名|主人|脱敏|机密|私密|个人偏好|登录|邮箱|手机号|授权码/i.test(cleaned)) return '';
  if (/[\\/@<>]|[a-z0-9_-]{24}|\d{5}|[a-z0-9]{8}-[a-z0-9]{4}-|[a-z0-9_]+(?:\.[a-z0-9_]+){2,}/i.test(cleaned)) return '';
  for (const name of [process.env.USERNAME, process.env.USER, homedir().split(/[\\/]/).pop()]) {
    if (name && name.length >= 3 && cleaned.toLowerCase().includes(name.toLowerCase())) return '';
  }
  return cleaned.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/[*_`~#|[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
}

const tiers = {
  T0_REFLEX: '快速处理。先确认已知条件，直接回答或修正一个具体问题。',
  T1_FOCUSED: '集中处理。围绕一个可检验的目标完成工作，再核对交付物。',
  T2_ARCHITECT: '分步实施。先检查关键依赖，走通一个真实场景后再扩展。',
  T2_CREATIVE: '探索方案。在相同条件下比较两种实现，用真实样例判断。',
  T2_ARCHITECT_CREATIVE: '先做最小可用版本，验证关键交互和依赖后再定结构。',
  T3_ADVERSARIAL: '独立复核。先写清失败条件，让第二位执行者查找反例。',
};

function present(id, data) {
  if (id === 'think') {
    const reviews = Number.isSafeInteger(data.recommendedBlindReviews) ? data.recommendedBlindReviews : 0;
    return [Object.hasOwn(tiers, data.tier) ? tiers[data.tier] : '先确认任务范围和验收条件。',
      data.readOnly && '只需查证，无需改动项目。',
      data.probeRequired && '框架建议先验证最关键的假设。',
      reviews > 0 && '建议独立复核 ' + reviews + ' 次。',
      '以上为本地任务分类建议，尚未执行任务。'].filter(Boolean).join('\n\n');
  }
  if (id === 'experience-stats') {
    if (!data || !Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.verified)) return '尚无可用经验索引。';
    return '本地经验库共 ' + data.total + ' 条记录，其中 ' + data.verified + ' 条已验证，' +
      (data.total - data.verified) + ' 条待验证。';
  }
  if (id === 'search-decisions' && data === null) return '当前项目没有决策记录。可查找已有研究，或先在项目中记录一次决策。';
  const items = [];
  for (const item of data) {
    const fields = [item.topic ?? item.question ?? item.errorSig, item.summary ?? item.decision ?? item.rootCause, item.reason];
    const safe = fields.map(excerpt);
    if (fields.some((field, index) => field && !safe[index])) continue;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date + ' · ' : '';
    if (!safe[0] && !safe[1]) continue;
    items.push('- ' + date + safe.filter(Boolean).join(' — '));
  }
  if (items.length) return items.join('\n\n');
  return ({
    'search-decisions': '未找到可展示的相关决策，请试试更短的关键词。',
    'search-index': '近 90 天没有可展示的研究匹配项。可以试试主题词或产品名称。',
    recall: '当前项目未找到适用于这项任务的已验证修复。',
  })[id];
}

export async function runFramework({feature, query = '', cwd = process.cwd(), signal} = {}) {
  const meta = features.find(f => f.id === feature);
  if (!meta) throw new Error('不支持的本地框架操作。');
  if (typeof query !== 'string' || query.length > 8000 || query.includes('\0')) throw new Error('请提供 8000 字以内的文本。');
  if (typeof cwd !== 'string' || !cwd || cwd.includes('\0') || /^[\\/]{2}/.test(cwd)) throw new Error('仅支持本机项目目录。');
  const info = await probe(signal);
  if (!info?.names.includes(feature)) throw new Error(noFramework);
  try {
    const data = await invoke(info.exe, {feature, query: query.trim(), cwd: resolve(cwd)}, signal);
    return '## ' + meta.label + '\n\n' + present(feature, data);
  } catch {
    signal?.throwIfAborted();
    throw new Error('本地框架执行失败。请检查 Python 版本和当前项目索引。');
  }
}
