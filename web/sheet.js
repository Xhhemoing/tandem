// Shared by the browser and the local server. Only data crosses this boundary.
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const finite = n => Number.isFinite(n) && Math.abs(n) <= 1e9
const text = (s, max) => typeof s === 'string' && s.length <= max && !/[\x00-\x1f\x7f]/.test(s) ? s.trim() : ''
const idPattern = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/
const allowed = ['select', 'number', 'toggle', 'text']
const cut = (s, max) => s.length > max ? s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…' : s

// A number field is a finite grid relative to min, including decimal steps.
function snap(field, value) {
  const { min, max, step } = field
  // All schema numbers have at most six decimal places. Integer units avoid
  // rounding 0.15 down on a grid starting at 0.1 with a 0.1 interval.
  const scale = 1e6
  const start = Math.round(min * scale), width = Math.round(step * scale)
  const count = Math.floor((Math.round(max * scale) - start) / width)
  const index = Math.max(0, Math.min(count, Math.round((value * scale - start) / width)))
  return (start + width * index) / scale || 0
}

function fieldOf(source) {
  if (!plain(source)) return null
  const { id, type } = source
  const label = text(source.label, 100)
  if (typeof id !== 'string' || !idPattern.test(id) || Object.hasOwn(Object.prototype, id) ||
      !label || !allowed.includes(type)) return null
  const field = { id, label, type }
  const hint = text(source.hint, 240)
  if (hint) field.hint = hint
  const value = source.default
  if (type === 'number') {
    const { min = 0, max = 100, step = 1 } = source
    if (![min, max, step].every(n => finite(n) && Number(n.toFixed(6)) === n) ||
        min >= max || step <= 0 || step > max - min + 1e-9 ||
        (max - min) / step > 1e9 || (value !== undefined && !finite(value))) return null
    Object.assign(field, { min, max, step })
    field.default = snap(field, value ?? min)
  } else if (type === 'select') {
    if (!Array.isArray(source.options) || source.options.length < 2 || source.options.length > 20) return null
    const options = source.options.map(option => text(option, 100))
    if (options.includes('') || new Set(options).size !== options.length ||
        (value !== undefined && !options.includes(value))) return null
    field.options = options
    field.default = value ?? options[0]
  } else if (type === 'toggle') {
    if (value !== undefined && typeof value !== 'boolean') return null
    field.default = value ?? false
  } else {
    const { maxLength = 300 } = source
    if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > 500 ||
        (value !== undefined && (typeof value !== 'string' || value.length > maxLength))) return null
    field.maxLength = maxLength
    field.default = text(value, maxLength)
  }
  return field
}

function validate(spec, source) {
  if (!plain(spec) || !Array.isArray(spec.fields) || !spec.fields.length || spec.fields.length > 16) return null
  const title = text(spec.title, 100)
  const fields = spec.fields.map(fieldOf)
  if (!title || fields.includes(null) || new Set(fields.map(f => f.id)).size !== fields.length) return null
  const out = { title, fields, source }
  if (spec.summary !== undefined) {
    const s = spec.summary
    if (!plain(s) || !['sum', 'product'].includes(s.op) || !Array.isArray(s.fields) ||
        !s.fields.length || s.fields.length > 8 || new Set(s.fields).size !== s.fields.length ||
        !s.fields.every(id => fields.some(f => f.id === id && f.type === 'number'))) return null
    const label = text(s.label, 80)
    if (!label) return null
    out.summary = { label, op: s.op, fields: [...s.fields] }
    const unit = text(s.unit, 16)
    if (unit) out.summary.unit = unit
  }
  return out
}

// Match top-level Markdown fences only. An example embedded in a source block
// must stay inert, and malformed definitions must stay available for inspection.
function firstSheet(body) {
  if (typeof body !== 'string' || body.length > 180000) return null
  let open
  for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/gm)) {
    const [, fence, suffix] = match
    if (!open) {
      open = { fence, start: match.index, from: match.index + match[0].length,
        sheet: fence[0] === '`' && suffix.trim().toLowerCase() === 'tandem' }
      continue
    }
    if (suffix.trim() || fence[0] !== open.fence[0] || fence.length < open.fence.length) continue
    if (open.sheet && match.index - open.from <= 20000) {
      try {
        const sheet = validate(JSON.parse(body.slice(open.from, match.index)), 'model')
        if (sheet) return { sheet, start: open.start, end: match.index + match[0].length }
      } catch { /* Leave an invalid definition in the original answer. */ }
    }
    open = null
  }
  return null
}

export function sheetBody(text) {
  const found = firstSheet(text)
  return found ? (text.slice(0, found.start) + text.slice(found.end).replace(/^\n/, '')).trim() : text
}

function branchField(stage, letter) {
  if (stage?.status && stage.status !== 'done') return null
  if (typeof stage?.text !== 'string') return null
  const quote = stage.text.slice(0, 4000).replace(/^[#>*\- ]+|\*\*/gm, '').replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim()
  if (!quote) return null
  const actor = text(stage.actor, 60) || text(stage.engine, 60)
  return { id: 'keep' + letter, label: '方案 ' + letter + (actor ? ' · ' + actor : '') + '，保留哪些内容？',
    type: 'text', hint: cut(quote, 180) }
}

export function sheetFor(j) {
  if (!Array.isArray(j?.stages) || (j.state && j.state !== 'done')) return null
  const found = firstSheet(j.stages.at(-1)?.text)
  if (found) return found.sheet
  if (j.mode !== 'team' || j.stages.length !== 3) return null
  const a = branchField(j.stages[0], 'A'), b = branchField(j.stages[1], 'B')
  if (!a || !b) return null
  return validate({
    title: '比较两份方案',
    fields: [
      { id: 'direction', type: 'select', label: '下一轮以哪份为主？',
        options: ['暂不决定', '方案 A', '方案 B', '综合两份', '重新探索'] },
      a, b,
      { id: 'constraint', type: 'text', label: '还有哪些约束或疑问？', maxLength: 500 }
    ]
  }, 'branches')
}

export function sheetValues(sheet, raw) {
  const values = {}
  if (!sheet) return values
  for (const f of sheet.fields) {
    const input = plain(raw) && Object.hasOwn(raw, f.id) ? raw[f.id] : undefined
    let value = f.default
    if (f.type === 'number') {
      const n = typeof input === 'string' && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input.trim())
        ? Number(input) : input
      if (Number.isFinite(n)) value = snap(f, n)
    } else if (f.type === 'select' && f.options.includes(input)) value = input
    else if (f.type === 'toggle' && typeof input === 'boolean') value = input
    else if (f.type === 'text' && typeof input === 'string') {
      value = input.slice(0, f.maxLength).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/[\ud800-\udbff]$/, '')
    }
    values[f.id] = value
  }
  return values
}

export function sheetTotal(sheet, values) {
  const s = sheet?.summary
  if (!s) return ''
  const normalized = sheetValues(sheet, values)
  const total = s.fields.map(key => normalized[key]).reduce(s.op === 'sum' ? (a, b) => a + b : (a, b) => a * b)
  return s.label + ' · ' + Number(total.toPrecision(14)) + (s.unit ? ' ' + s.unit : '')
}

export function sheetSummary(sheet, raw) {
  if (!sheet) return ''
  const values = sheetValues(sheet, raw)
  const lines = ['工作表 · ' + sheet.title]
  for (const f of sheet.fields) {
    const value = values[f.id]
    const display = f.type === 'toggle' ? (value ? '开启' : '关闭') : String(value).trim() || '未填写'
    lines.push('- ' + f.label + ' · ' + display)
  }
  const total = sheetTotal(sheet, values)
  if (total) lines.push(total)
  return lines.join('\n')
}

export const sheetPrompt = [
  '生成一张用户可以在工作台直接调节的工作表。先简述依据和使用方法，再给出一个标记为 tandem 的独立 Markdown 代码块，内含纯 JSON。所有值都是初始假设，用户会自行调整。',
  '使用 1 至 16 个字段。每个字段有唯一英文 id、label 和 type，可加 hint。select 有 2 至 20 个不重复的字符串 options。number 可设 min、max、step，默认 0、100、1。toggle 使用布尔值。text 的 maxLength 不超过 500。default 与字段类型一致。',
  '可用 summary 汇总最多八个不同数字字段，op 只允许 sum 或 product。不能表达的计算请省略汇总。不使用 HTML、脚本、公式或外链。按任务改写下面的示例。',
  '```tandem',
  '{"title":"活动预算","fields":[{"id":"plan","type":"select","label":"场地","options":["室内","户外"]},{"id":"people","type":"number","label":"人数","min":1,"max":200,"step":1,"default":8},{"id":"rate","type":"number","label":"人均费用","min":0,"max":1000,"default":30},{"id":"visit","type":"toggle","label":"提前看场地","default":false},{"id":"note","type":"text","label":"补充要求"}],"summary":{"label":"餐费合计","op":"product","fields":["people","rate"],"unit":"元"}}',
  '```'
].join('\n')
