import {sheetFor,sheetValues} from './web/sheet.js'
import {restoreDocuments} from './documents.mjs'
import { required,id } from './store.mjs'
import { methods, prepare } from './work.mjs'

const engines = new Set(['codex', 'pi', 'gemini', 'claude', 'ollama', 'external'])
const features = new Set(['think', 'search-index', 'search-decisions', 'recall', 'experience-stats'])
const states = new Set(['done', 'ready', 'waiting', 'running', 'stopped', 'error'])

function valid(condition) {
  if (!condition) throw Error('项目记录不完整或格式不兼容，请检查并肩导出的 JSON')
}
function list(value, max = 10000) {
  valid(Array.isArray(value) && value.length <= max)
  return value
}
function optional(value, max) {
  if (value === undefined || value === '') return ''
  return required(value, max)
}
function stamp(value) {
  const iso = required(value, 32)
  valid(Number.isFinite(Date.parse(iso)))
  return new Date(iso).toISOString()
}
function recordId(row, seen) {
  const key = required(row?.id, 100)
  valid(!seen.has(key))
  seen.add(key)
  return key
}

// Partial runs have no executable representation in the imported project.
// Preserve completed branches even when the final review never ran.
function archive(rows, job, goal) {
  const blocks = ['# ' + goal]
  for (const stage of job.stages) {
    if (stage.status === 'done') blocks.push('## ' + required(stage.name, 120) + '\n' + required(stage.text, 180000))
  }
  if (job.review) blocks.push('## 用户决定\n' + required(job.review, 2500))
  const body = blocks.join('\n\n')
  for (let start = 0, part = 1; start < body.length; part++) {
    let end = Math.min(start + 140000, body.length)
    if (end < body.length && /[\uD800-\uDBFF]/.test(body[end - 1])) end--
    const text = body.slice(start, end)
    if (text.trim()) rows.push({
      title: '未完成任务 · ' + goal.slice(0, 70) + (body.length > 140000 ? ' · ' + part : ''),
      kind: 'doc', origin: '项目导入', text
    })
    start = end
  }
}

function completed(job, goal, docs) {
  const [a, b, judge] = job.stages
  const request = { goal, mode: job.mode, memory: false }
  if (job.mode === 'framework') {
    valid(typeof a.engine === 'string' && a.engine.startsWith('local/') && features.has(a.engine.slice(6)))
    request.feature = a.engine.slice(6)
    request.featureLabel = required(a.name, 120)
  } else if (job.mode === 'desk') {
    valid(a.engine === 'desk')
  } else {
    valid(job.stages.every(s => engines.has(s.engine)))
    Object.assign(request, { engine: a.engine, peer: b?.engine, judge: judge?.engine })
  }
  // Rebuild the workflow from allowlisted fields. Never copy runtime objects,
  // snapshots, pickup prompts, tools or live skill references from the file.
  const copy = prepare({ entries: [] }, job.mode==='crew'?{...request,mode:'solo'}:request)
  if(job.mode==='crew'){
    copy.mode='crew';copy.method='自主组队'
    copy.stages=job.stages.map(s=>({id:id(),engine:s.engine,name:required(s.name,120)}))
  }
  copy.imported = true
  if(job.history===false)copy.history=false
  if(job.title)copy.title=required(job.title,100)
  if(job.pinned===true)copy.pinned=true
  if(job.archived===true)copy.archived=true
  copy.state = 'done'
  copy.docs = [...new Set(list(job.docs ?? []).map(key => docs.get(required(key, 100))).filter(Boolean))]
  copy.inputs = list(job.inputs ?? []).map(s => required(s, 500)).filter(s => !s.startsWith('已选技能 '))
  if (job.created) copy.created = stamp(job.created)
  if (job.finished) copy.finished = stamp(job.finished)
  if (job.reviewedAt) copy.reviewedAt = stamp(job.reviewedAt)
  copy.review = optional(job.review, 2500)
  copy.accepted = job.accepted === true
  copy.checks = list(job.checks ?? [], 60).map(c => ({
    label: required(c?.label, 500), done: c.done === true
  }))
  for (const [i, stage] of copy.stages.entries()) {
    const input = job.stages[i]
    valid(input.status === 'done')
    stage.status = 'done'
    stage.text = required(input.text, 180000)
    stage.actor = optional(input.actor, 60)
    if (input.started) stage.started = stamp(input.started)
    if (input.finished) stage.finished = stamp(input.finished)
    stage.attempt = Number.isSafeInteger(input.attempt) && input.attempt > 0 ? input.attempt : 1
  }
  if(job.sheet){
    const spec=sheetFor(copy)
    if(spec)copy.sheet={rev:1,values:sheetValues(spec,job.sheet.values)}
  }
  return copy
}

function linkHistory(records) {
  const unlinked = new Set(records.keys())
  for (const key of records.keys()) {
    if (!unlinked.has(key)) continue
    const chain = new Set()
    let next = key
    while (next && unlinked.has(next)) {
      valid(!chain.has(next))
      chain.add(next)
      const { previous, job } = records.get(next)
      if (previous) {
        valid(records.has(previous))
        job.previous = records.get(previous).job.id
      }
      next = previous
    }
    for (const visited of chain) unlinked.delete(visited)
  }
}

export function restoreProject(db, f) {
  if (f?.format !== 'tandem-1') throw Error('需要并肩项目导出的 JSON')
  const seen = new Set(), entryIds = new Map(), complete = new Map()
  const rows = list(f.entries).map((e, i) => {
    const key = recordId(e, seen)
    valid(e.kind === 'memory' || e.kind === 'doc')
    if (e.kind === 'doc') entryIds.set(key, i)
    return {
      title: e.title, kind: 'doc', text: e.text,
      origin: e.kind === 'memory' ? '导入的记忆 · 待确认' : optional(e.origin, 120) || '项目导入'
    }
  })
  const jobs = []
  for (const job of list(f.jobs)) {
    const key = recordId(job, seen)
    valid(methods.includes(job.mode) && states.has(job.state))
    if(job.mode==='crew')valid(list(job.stages,9).length>=(job.state==='done'?3:1))
    else valid(list(job.stages, 3).length === (job.mode === 'team' ? 3 : 1))
    valid(job.stages.every(s => states.has(s?.status)))
    const goal = required(job.goal, 5000)
    if (job.state === 'done') jobs.push({ key, job, goal })
    else archive(rows, job, goal)
  }
  // db.add inserts only after this callback succeeds, in the same transaction.
  return db.add(required(f.name, 55), rows, project => {
    for (const [i, entry] of project.entries.entries()) {
      entry.imported = true
      if (f.entries[i]?.at) entry.at = stamp(f.entries[i].at)
    }
    const docs = new Map()
    for (const [key, i] of entryIds) docs.set(key, project.entries[i].id)
    for (const { key, job, goal } of jobs) {
      const restored = completed(job, goal, docs)
      complete.set(key, { job: restored, previous: optional(job.previous, 100) })
      project.jobs.push(restored)
    }
    linkHistory(complete)
    for(const {key,job} of jobs)if(complete.has(job.documentOf))complete.get(key).job.documentOf=complete.get(job.documentOf).job.id
    restoreDocuments(project,f.documents,complete)
  })
}
