import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { checks, dbAt, finalText, publicJob, summary } from '../store.mjs'
import { coordinator, prepare } from '../work.mjs'
import { restoreProject } from '../portable.mjs'

function fixture(t) {
  const parent = resolve(tmpdir())
  const dir = mkdtempSync(join(parent, 'tandem-portable-'))
  const db = dbAt(dir)
  t.after(() => {
    db.close()
    if (dirname(dir) === parent && basename(dir).startsWith('tandem-portable-')) {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  const original = db.add('公开项目', [
    { title: '材料', text: '素材 A', origin: '用户导入' },
    { title: '规则', text: '需确认的规则', kind: 'memory' }
  ])
  const p = db.read(original)
  function done(opts, output) {
    const j = prepare(p, { goal: '测试', mode: 'team', engine: 'external', peer: 'pi', ...opts })
    j.stages.forEach((s, i) => Object.assign(s, { status: 'done', attempt: 1, text: output[i], actor: '写手 ' + i }))
    j.state = 'done'
    j.checks = checks(output.at(-1))
    p.jobs.unshift(j)
    return j
  }
  const first = done({ docs: [p.entries[0].id], skill: 'my-skill' },
    ['第一路', '第二路', '最后稿\n- [ ] 核对链接\n- [x] 已交付'])
  first.checks[0].done = true
  first.review = '对照来源'
  first.accepted = true
  done({ goal: '接着做', mode: 'solo', previous: first.id }, ['后续成果'])
  const f = { format: 'tandem-1', name: p.name, entries: p.entries, jobs: p.jobs.map(publicJob) }
  return { db, p, f, done }
}

test('round trip preserves branches, decisions, checks, document references, and linked history with new IDs', t => {
  const { db, p, f } = fixture(t)
  const copy = db.read(restoreProject(db, f))
  assert.notEqual(copy.id, p.id)
  const [last, first] = copy.jobs
  assert.equal(last.previous, first.id)
  assert.deepEqual(first.docs, [copy.entries[0].id])
  assert.equal(first.accepted, true)
  assert.equal(first.review, '对照来源')
  assert.equal(first.created, p.jobs[1].created)
  assert.deepEqual(first.stages.map(s => s.text), p.jobs[1].stages.map(s => s.text))
  assert.deepEqual(first.stages.map(s => s.actor), p.jobs[1].stages.map(s => s.actor))
  assert.equal(finalText(first), '最后稿\n- [x] 核对链接\n- [x] 已交付')
  assert.match(summary(copy, first), /第一路[\s\S]*第二路/)
  assert.ok(copy.jobs.every(j => j.imported && j.state === 'done'))
  for (const old of [...p.entries, ...p.jobs, ...p.jobs.flatMap(j => j.stages)]) {
    assert.equal(JSON.stringify(copy).includes(old.id), false)
  }
  const next = prepare(copy, { mode: 'solo', engine: 'external', previous: first.id, goal: '续做' })
  assert.match(next.context, /对照来源/)
  assert.doesNotMatch(next.context, /需确认的规则/)
  const again = db.read(restoreProject(db, { ...copy, format: 'tandem-1' }))
  assert.equal(again.jobs[0].previous, again.jobs[1].id)
})

test('injected runtime state, raw prompts, and skill bindings cannot cross projects', t => {
  const { db, f } = fixture(t)
  const input = f.jobs[1]
  input.skill = 'hidden-skill'
  input.context = 'shadow-context'
  input.inputs.push('已选技能 hidden-skill')
  input.docs.push(f.entries[1].id, 'deleted-doc')
  input.stages[0].prompt = 'hidden-prompt'
  input.stages[0].executable = 'hidden-command'
  input.stages[0].id = '" autofocus onfocus="alert(1)'
  input.accepted = 'false'
  input.checks[0].done = 'false'
  const copy = db.read(restoreProject(db, f))
  assert.doesNotMatch(JSON.stringify(copy), /hidden-|shadow-context|autofocus/)
  assert.ok(copy.entries.every(e => e.imported && e.kind === 'doc'))
  assert.match(copy.entries[1].origin, /待确认/)
  const job = copy.jobs[1]
  assert.deepEqual(job.docs, [copy.entries[0].id])
  assert.equal(job.memory, false)
  assert.equal(job.accepted, false)
  assert.equal(job.checks[0].done, false)
  assert.equal(job.skill, '')
  assert.equal(job.context, '')
  const calls = []
  const q = coordinator(db, { runEngine: x => calls.push(x), runFramework: x => calls.push(x) })
  q.recover()
  q.pump(copy.id, job.id)
  assert.throws(() => q.retry(copy.id, job.id))
  assert.deepEqual(calls, [])
})

test('partial runs become inert materials and long completed branches are retained', t => {
  const { db, f, p } = fixture(t)
  for (const state of ['ready', 'stopped', 'running', 'waiting', 'error']) {
    const j = prepare(p, { goal: '等待交付 ' + state, mode: 'team', engine: 'external', peer: 'pi' })
    j.state = state
    Object.assign(j.stages[0], { status: 'done', text: 'x'.repeat(150000) + '已完成的长答复' })
    Object.assign(j.stages[1], { status: state, prompt: '不要带走的请求' })
    f.jobs.push(j)
  }
  const copy = db.read(restoreProject(db, f))
  assert.equal(copy.jobs.length, 2)
  assert.equal(copy.entries.filter(e => e.text.includes('已完成的长答复')).length, 5)
  assert.ok(copy.entries.every(e => e.kind === 'doc' && e.text.length <= 140000))
  assert.doesNotMatch(JSON.stringify(copy), /不要带走的请求/)
})

test('invalid inputs and cyclic history fail without a partial insert', t => {
  const { db, f } = fixture(t)
  const prior = db.list()
  for (const corrupt of [
    x => { x.format = 'wrong' },
    x => { x.jobs[1].previous = x.jobs[0].id },
    x => { x.jobs[1].id = x.jobs[0].id },
    x => { x.jobs[0].mode = '__proto__' },
    x => { x.jobs[1].stages[1].status = 'waiting' },
    x => { x.jobs[1].stages[1].engine = '../unsafe' },
    x => { x.jobs[1].checks[0].label = {} },
    x => { x.jobs[1].stages[2].text = 'x'.repeat(180001) },
    x => { x.jobs[1].review = 'x'.repeat(2501) },
    x => { x.entries[1].text = null },
    x => { x.entries[0].at = [] }
  ]) {
    const bad = structuredClone(f)
    corrupt(bad)
    assert.throws(() => restoreProject(db, bad))
    assert.deepEqual(db.list(), prior)
  }
})

test('offline and framework results remain readable as inert completed history', t => {
  const { db, f, done } = fixture(t)
  f.jobs.push(publicJob(done({ mode: 'desk' }, ['资料清单'])))
  f.jobs.push(publicJob(done({ mode: 'framework', feature: 'recall', featureLabel: '查经验' }, ['验证记录'])))
  const copy = db.read(restoreProject(db, f))
  assert.deepEqual(copy.jobs.slice(-2).map(j => [j.mode, j.stages[0].engine, finalText(j)]),
    [['desk', 'desk', '资料清单'], ['framework', 'local/recall', '验证记录']])
})
