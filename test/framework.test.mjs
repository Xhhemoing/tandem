import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { discoverFramework, runFramework } from '../framework.mjs';

async function temporaryHome(t) {
  const parent = resolve(tmpdir());
  const root = await mkdtemp(join(parent, 'tandem-test-'));
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  t.after(async () => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (dirname(root) === parent && basename(root).startsWith('tandem-test-')) {
      await rm(root, { recursive: true, force: true });
    }
  });
  process.env.HOME = process.env.USERPROFILE = root;
  assert.equal(homedir(), root);
  return root;
}

test('a standalone installation does not need the owner’s local framework', async t => {
  await temporaryHome(t);
  assert.deepEqual(await discoverFramework(), { available: false, features: [] });
  await assert.rejects(runFramework({ feature: 'think' }), /未找到/);
});

test('only approved features, bounded text and local paths can reach the bridge', async () => {
  await assert.rejects(runFramework({ feature: 'exec' }), /不支持/);
  for (const query of ['\0', 1, 'x'.repeat(8001)]) {
    await assert.rejects(runFramework({ feature: 'think', query }), /8000/);
  }
  await assert.rejects(runFramework({ feature: 'recall', cwd: '\\\\host\\folder' }), /本机/);
  await assert.rejects(runFramework({ feature: 'think', signal: AbortSignal.abort() }), { name: 'AbortError' });
});

const python = ['python3', 'python'].some(exe =>
  spawnSync(exe, ['-I', '-B', '-X', 'utf8', '-c', 'pass'], { windowsHide: true, timeout: 3000 }).status === 0);

test('local SDK adapters use read-only APIs, inert input and curated output', { skip: !python }, async t => {
  const cwd = await temporaryHome(t);
  const base = join(cwd, '.agents');
  const sdk = join(base, 'skills');
  await mkdir(sdk, { recursive: true });
  await writeFile(join(base, 't3.py'), 'raise RuntimeError("CLI must not run")');
  await writeFile(join(sdk, 't3_sdk.py'), String.raw`
from pathlib import Path
import os, sys
assert sys.flags.isolated and sys.flags.dont_write_bytecode
assert os.environ["T3_NO_USAGE_LOG"] == os.environ["T3_EVAL_HARNESS"] == "1"
def search_index(*, query, repo_dir, days, limit):
    assert query == '--help "测试" ; $(echo x)' and (days,limit) == (90,6)
    assert Path(repo_dir) == Path.cwd().parent
    return {"matches": [
        {"topic": "检索", "summary": "离线测试", "date": "2026-10-03", "path": "/fixture/user"},
        {"topic": "omitted", "summary": "session_id fixture"},
        {"topic": "omitted", "summary": "C:\\Users\\fixture\\temp"},
        {"topic": "omitted", "summary": "fixture@example.test"},
        {"topic": "omitted", "path": "owner_intent_profile.md"},
        {"topic": "omitted", "archived": True},
    ]}
def search_decisions(*, query, repo_dir, limit):
    if query == "write": Path("forbidden").write_text("forbidden")
    if query == "read": Path("auth.json").read_text()
    if query == "error": raise RuntimeError("fixture private detail")
    if query == "network": sys.audit("socket.connect", None, ("example.test", 80))
    return {"ok": bool(query), "matches": [
        {"question": "存储", "decision": "本机", "reason": "离线可用", "threadId": "fixture"},
        {"question": "omitted", "reason": "密码 fixture"},
    ]}
`);
  await writeFile(join(sdk, 't3_thinking.py'), `
def classify_cognitive_demand(query, *, repo_dir, record_exposure, inspect_worktree):
    assert record_exposure is False and inspect_worktree is False
    return {"tier": "T2_ARCHITECT", "probeRequired": True, "recommendedBlindReviews": 2, "owner": "fixture"}
`);
  await writeFile(join(sdk, 't3_experience.py'), `
def recall_scars(*, query, repo, repo_dir, verified_only, limit):
    assert verified_only and limit == 5 and str(repo_dir) == repo
    return {"hits": [
        {"tier": "verified", "errorSig": "断线", "rootCause": "请求超时", "owner": "fixture"},
        {"tier": "verified", "errorSig": "omitted", "staleBlob": True},
        {"tier": "unverified", "errorSig": "omitted"},
    ]}
def experience_stats():
    return {"exists": True, "totalScars": 17, "verifiedScars": 15, "owner": "fixture"}
`);

  const { available, features } = await discoverFramework();
  assert.equal(available, true);
  assert.deepEqual(features.map(f => f.id), ['think', 'search-index', 'search-decisions', 'recall', 'experience-stats']);
  async function run(feature, query = '') {
    const result = await runFramework({ feature, query, cwd });
    assert.match(result, /^## /);
    assert.doesNotMatch(result, /fixture|omitted|\.agents|tandem-test-/);
    return result;
  }
  assert.match(await run('search-index', '--help "测试" ; $(echo x)'), /2026-10-03 · 检索 — 离线测试/);
  assert.match(await run('search-decisions'), /没有决策记录/);
  assert.match(await run('search-decisions', '查证'), /存储 — 本机 — 离线可用/);
  assert.match(await run('think'), /分步实施[\s\S]*复核 2 次/);
  assert.match(await run('recall'), /断线 — 请求超时/);
  assert.match(await run('experience-stats'), /17 条记录.*15 条已验证.*2 条待验证/);

  await writeFile(join(base, 'auth.json'), '{}'); // Synthetic file, never read.
  for (const query of ['write', 'read', 'network', 'error']) {
    await assert.rejects(run('search-decisions', query), { message: '本地框架执行失败。请检查 Python 版本和当前项目索引。' });
  }
  await assert.rejects(access(join(base, 'forbidden')), { code: 'ENOENT' });
  await assert.rejects(access(join(sdk, '__pycache__')), { code: 'ENOENT' });
  await writeFile(join(sdk, 't3_experience.py'), 'experience_stats = 0');
  await writeFile(join(sdk, 't3_thinking.py'), 'raise ImportError("fixture")');
  assert.deepEqual((await discoverFramework()).features.map(f => f.id), ['search-index', 'search-decisions']);
});
