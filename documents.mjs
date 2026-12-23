import {findJob, id, now, required, stage} from './store.mjs'

// A document is an overlay on a completed job. The first version, versions
// adopted from other jobs and rollbacks keep references, not duplicate bodies.
// Only material explicitly selected for a new turn goes into model context.
const maxText = 180000
const maxQuote = 12000
const maxNote = 4000
const maxHistory = 12 * 1024 * 1024

function assert(ok, message = '文档数据不完整，无法恢复') {
  if (!ok) throw Error(message)
}
function timestamp(value) {
  const date = Date.parse(required(value, 36))
  assert(Number.isFinite(date))
  return new Date(date).toISOString()
}
function body(value, limit = maxText) {
  // Keep intentional indentation. Textarea selection offsets use LF and UTF-16.
  required(value, limit)
  assert(value.isWellFormed(), '文本中有不完整的字符')
  return value.replace(/\r\n?/g, '\n')
}
function completed(job) {
  assert(job && job.state === 'done' && stage(job)?.status === 'done', '请选择本项目中已完成的任务')
  return job
}
function at(versions, n) {
  assert(Number.isSafeInteger(n) && n >= 1 && n <= versions.length, '找不到这个文档版本')
  return versions[n - 1]
}
function requireHead(doc, rev) {
  assert(rev === doc.rev, '文档或批注已更新。请先保留草稿，刷新后再合并修改。')
}

function anchor(text, input) {
  let {start,end,quote} = input
  if (quote !== undefined && quote !== '') quote = body(quote, maxQuote)
  if (start === undefined && end === undefined) {
    if (!quote) return {start:0, end:0, quote:''}
    start = text.indexOf(quote)
    assert(start >= 0, '选中的文字已变化，请重新选择')
    assert(text.indexOf(quote, start + 1) === -1, '正文中有多处相同文字，请重新选取具体位置')
    end = start + quote.length
  }
  if (start === 0 && end === 0 && !quote) return {start:0, end:0, quote:''}
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start >= 0 && end > start && end <= text.length, '选区超出了当前版本的正文')
  const actual = body(text.slice(start,end), maxQuote)
  assert(quote === undefined || quote === actual, '选中的文字已变化，请重新选择')
  return {start, end, quote:actual}
}

function addComment(doc, input, date) {
  const v = at(doc.versions, input.version === undefined ? doc.versions.length : input.version)
  const selected = anchor(v.text, input)
  doc.comments.push({id:id(), version:v.version, ...selected, note:required(input.note, maxNote), at:date, resolved:false})
}

function append(doc, input, lookup) {
  const versions = doc.versions
  const v = {version:versions.length + 1, kind:input.kind, at:timestamp(input.at), source:'', from:0}
  assert((v.version === 1) === (v.kind === 'initial'))
  switch (v.kind) {
    case 'initial':
    case 'job': {
      const result = completed(lookup(input.source))
      assert((v.kind === 'initial') === (result.id === doc.job), '请选择另一项已完成的成果')
      v.source = result.id
      v.text = body(stage(result).text)
      break
    }
    case 'edit':
      v.text = body(input.text)
      break
    case 'restore': {
      const prior = at(versions, input.from)
      v.from = prior.version
      v.source = prior.source
      v.text = prior.text
      break
    }
    default: throw Error('不支持的文档版本')
  }
  versions.push(v)
  return v.text.length
}

function compact(doc) {
  return {
    job:doc.job, rev:doc.rev,
    versions:doc.versions.map(({version, kind, at, source, from, text}) =>
      ({version, kind, at, source, from, ...(kind === 'edit' ? {text} : {})})),
    comments:doc.comments.map(({id, version, start, end, quote, note, at, resolved}) =>
      ({id, version, start, end, quote, note, at, resolved}))
  }
}
function expand(raw, lookup, importing = false) {
  const root = completed(lookup(raw?.job))
  assert(Array.isArray(raw.versions) && raw.versions.length > 0 && Array.isArray(raw.comments))
  assert(Number.isSafeInteger(raw.rev) && raw.rev >= raw.versions.length - 1 + raw.comments.length &&
    raw.rev < Number.MAX_SAFE_INTEGER)
  const doc = {job:root.id, rev:raw.rev, versions:[], comments:[]}
  // Bound expansion of small files containing many references to a large answer.
  let size = 0
  for (const v of raw.versions) {
    assert(v?.version === doc.versions.length + 1)
    size += append(doc, v, lookup)
    assert(size <= maxHistory, '文档版本记录过大，请另起一份文档')
  }
  if (importing) {
    for (const c of raw.comments) {
      assert(typeof c?.resolved === 'boolean' && Number.isSafeInteger(c.version) &&
        Number.isSafeInteger(c.start) && Number.isSafeInteger(c.end) && typeof c.quote === 'string')
      addComment(doc, c, timestamp(c.at))
      doc.comments.at(-1).resolved = c.resolved
    }
  } else {
    doc.comments = raw.comments.map(c => ({...c}))
  }
  return doc
}

function read(p, job) {
  const root = completed(findJob(p, job))
  const row = p.documents?.find(d => d.job === job)
  if (row) return expand(row, key => findJob(p, key))
  const doc = {job, rev:0, versions:[], comments:[]}
  append(doc, {kind:'initial', source:job, at:root.finished || root.created || now()}, () => root)
  return doc
}

export function documentMaterial(p, job, rev) {
  const doc = read(p, job)
  requireHead(doc, rev)
  const latest = doc.versions.at(-1)
  const comments = doc.comments.filter(c => !c.resolved)
  const parts = [latest.text]
  if (comments.length) {
    parts.push('## 待处理批注\n引文来自批注标记的版本。若原句已修改，请按当前正文核对。')
    comments.forEach((c, i) => {
      const quote = c.quote ? '\n> ' + c.quote.replaceAll('\n', '\n> ') : ''
      parts.push('### 批注 ' + (i + 1) + ' · 第 ' + c.version + ' 版' + (quote || '全文') + '\n' + c.note)
    })
  }
  const title = findJob(p, job).goal.replace(/\s+/g, ' ').slice(0, 120).toWellFormed()
  return {kind:'doc', title:title + ' · 第 ' + latest.version + ' 版', origin:'成果文档', text:parts.join('\n\n')}
}

export function documentAction(db, input, teamOrigin) {
  const {action = 'read', project, job, rev} = input
  if (action === 'read') return {document:read(db.read(project), job)}
  if (action === 'material') return documentMaterial(db.read(project), job, rev)
  return db.edit(project, p => {
    const doc = read(p, job)
    requireHead(doc, rev)
    const latest = doc.versions.at(-1)
    const storeVersion = fields => {
      const size = append(doc, {...fields, at:now()}, key => findJob(p, key))
      const previous = doc.versions.slice(0, -1).reduce((n,v) => n + v.text.length, 0)
      assert(previous + size <= maxHistory, '文档版本记录过大，请另起一份文档')
    }
    switch (action) {
      case 'save': {
        const text = body(input.text)
        if (text === latest.text) return {document:doc}
        storeVersion({kind:'edit', text})
        if (teamOrigin) {
          const origins = (p.documentRefs ??= {})[job] ??= []
          const other = origins.filter(r => r.room !== teamOrigin.room || r.task !== teamOrigin.task)
          p.documentRefs[job] = [...other, teamOrigin]
        }
        break
      }
      case 'adopt':
        storeVersion({kind:'job', source:input.source})
        break
      case 'restore':
        if (input.version === latest.version) return {document:doc}
        storeVersion({kind:'restore', from:input.version})
        break
      case 'comment':
        addComment(doc, input, now())
        break
      case 'resolve': {
        const c = doc.comments.find(c => c.id === input.comment)
        assert(c && typeof input.resolved === 'boolean', '找不到这条批注或状态不正确')
        if (c.resolved === input.resolved) return {document:doc}
        c.resolved = input.resolved
        break
      }
      default: throw Error('不支持的文档操作')
    }
    doc.rev++
    const rows = p.documents ??= []
    const index = rows.findIndex(d => d.job === job)
    rows[index >= 0 ? index : rows.length] = compact(doc)
    return {document:doc}
  })
}

export function exportDocuments(p) {
  return (p.documents ?? []).map(compact)
}

// Called inside db.add's transaction only after completed job IDs are remapped.
// Restore inert fields only. Runtime identifiers and all comments receive new IDs.
export function restoreDocuments(project, documents, complete) {
  if (documents === undefined) return
  assert(Array.isArray(documents) && documents.length <= complete.size)
  const roots = new Set()
  project.documents = documents.map(raw => {
    const doc = expand(raw, key => complete.get(key)?.job, true)
    assert(!roots.has(doc.job), '项目中存在重复的成果文档')
    roots.add(doc.job)
    return compact(doc)
  })
}
