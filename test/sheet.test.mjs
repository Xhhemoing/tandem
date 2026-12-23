import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sheetFor, sheetBody, sheetPrompt, sheetValues, sheetSummary, sheetTotal } from '../web/sheet.js'

const job = text => ({ state: 'done', mode: 'solo', stages: [{ status: 'done', text }] })
const block = spec => ['```tandem', JSON.stringify(spec), '```'].join('\n')
const num = { id: 'cost', type: 'number', label: '单价', min: 0.1, max: 1, step: 0.1, default: 0.7 }
const one = (field, extra = {}) => ({ title: '单项', fields: [field], ...extra })
const from = spec => sheetFor(job(block(spec)))

test('the shipped prompt describes a complete working sheet, including the product summary', () => {
  const model = sheetFor(job(sheetPrompt))
  assert.equal(model.source, 'model')
  assert.deepEqual(sheetValues(model), { plan: '室内', people: 8, rate: 30, visit: false, note: '' })
  assert.equal(sheetTotal(model), '餐费合计 · 240 元')
  const edits = { plan: '户外', people: '12', rate: 25, visit: true, note: '预留通道' }
  assert.equal(sheetTotal(model, edits), '餐费合计 · 300 元')
  const summary = sheetSummary(model, edits)
  for (const part of ['户外', '开启', '预留通道', '300 元']) assert.ok(summary.includes(part))
  assert.equal(sheetTotal(model), '餐费合计 · 240 元')
})

test('a single valid top-level fence is removed for display, never surrounding text or nested examples', () => {
  const valid = block(one(num))
  const broken = '```tandem\n{invalid!}\n```'
  const example = ['````md', valid, '````'].join('\n')
  for (const untouched of ['', '正常文本', broken, example, valid.slice(0, -1), '   ' + broken]) {
    assert.equal(sheetFor(job(untouched)), null)
    assert.equal(sheetBody(untouched), untouched)
  }
  const body = [example, broken, valid, '正文', valid].join('\r\n').replace(/(?<!\r)\n/g, '\r\n')
  assert.equal(sheetFor(job(body)).fields[0].id, 'cost')
  assert.equal(sheetBody(body).replaceAll('\r', ''), [example, broken, '正文', valid].join('\n'))
  assert.equal(sheetFor({ ...job(valid), state: 'running' }), null)
  assert.equal(sheetFor({}), null)
})

test('out-of-range, malformed and inherited inputs cannot smuggle fields or alter defaults', () => {
  const sheet = sheetFor(job(sheetPrompt))
  const raw = { plan: '其他', people: '-30', rate: '1e5', visit: 'false', note: 'a\rb\nc', rogue: 3 }
  assert.deepEqual(sheetValues(sheet, raw), { plan: '室内', people: 1, rate: 1000, visit: false, note: 'a b c' })
  assert.deepEqual(sheetValues(sheet, Object.create({ people: 20 })), sheetValues(sheet))
  for (const people of ['', ' ', '0xdead', Infinity, NaN, null, {}, true]) {
    assert.equal(sheetValues(sheet, { people }).people, 8)
  }
  const short = from(one({ id: 'note', label: '短句', type: 'text', maxLength: 3 }))
  assert.equal(sheetValues(short, { note: '两字🎵测试' }).note, '两字')
  assert.equal(sheetTotal(short), '')
})

test('sum and decimal steps operate only on the listed numeric fields', () => {
  const options = { title: '合计', fields: [num, { ...num, id: 'fee' }],
    summary: { label: '合计', op: 'sum', fields: ['cost', 'fee'] } }
  const sheet = from(options)
  assert.equal(sheetValues(sheet, { cost: 0.15 }).cost, 0.2)
  assert.equal(sheetTotal(sheet, { cost: 0.11, fee: 0.18 }), '合计 · 0.3')
  for (const summary of [
    { ...options.summary, op: 'eval' },
    { ...options.summary, fields: ['fee', 'fee'] },
    { ...options.summary, fields: ['missing'] },
    { ...options.summary, fields: [] }
  ]) assert.equal(from({ ...options, summary }), null)
})

test('invalid schemas, oversized data and arbitrary executable keys do not survive normalization', () => {
  for (const spec of [
    null, {}, one(null), one({ ...num, id: '__proto__' }), one({ ...num, id: 'constructor' }),
    one({ ...num, id: 'a.b' }), one({ ...num, type: 'script' }), one({ ...num, step: 0 }),
    one({ ...num, min: 50 }), one({ ...num, max: 'bad' }), one({ ...num, default: true }),
    one({ id: 'a', label: '选项', type: 'select', options: ['a', 'a'] }),
    one({ ...num, type: 'toggle' }), one({ id: 'note', label: '短句', type: 'text', maxLength: 501 }),
    one(num, { fields: [num, num] }), one(num, { fields: Array.from({ length: 17 }, (_, i) => ({ ...num, id: 'id' + i })) }),
    one(num, { padding: 'X'.repeat(20000) })
  ]) assert.equal(from(spec), null)
  const result = from(one({ ...num, oninput: 'never()', script: 'run()' }, { source: 'branches', code: 'evil' }))
  assert.deepEqual(result.fields, [num])
  assert.equal(result.source, 'model')
  assert.equal('code' in result, false)
})

test('the real two-branch sample yields a neutral comparison and custom tools take precedence', () => {
  const archive = JSON.parse(readFileSync(new URL('../docs/first-run.json', import.meta.url), 'utf8'))
  const sample = archive.jobs[0]
  const sheet = sheetFor(sample)
  assert.equal(sheet.source, 'branches')
  assert.equal(sheetValues(sheet).direction, '暂不决定')
  assert.match(sheet.fields[1].hint, /少贴一次/)
  assert.match(sheet.fields[2].hint, /单路反驳/)
  const note = sheetSummary(sheet, { direction: '方案 B', keepA: '保留时限', constraint: '限制成本' })
  assert.match(note, /方案 B/)
  assert.match(note, /保留时限/)
  assert.match(note, /限制成本/)
  assert.doesNotMatch(note, /单路反驳/)
  sample.stages[2].text = block(one(num))
  assert.equal(sheetFor(sample).source, 'model')
  sample.stages[2].text = '无'
  sample.stages[0].text = ''
  assert.equal(sheetFor(sample), null)
})
