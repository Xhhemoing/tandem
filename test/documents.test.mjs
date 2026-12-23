import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, dirname, join, resolve} from 'node:path'
import {dbAt, id, stage} from '../store.mjs'
import {prepare} from '../work.mjs'
import {documentAction, documentMaterial, exportDocuments, restoreDocuments} from '../documents.mjs'

function fixture(t) {
  const parent = resolve(tmpdir())
  const dir = mkdtempSync(join(parent, 'tandem-documents-'))
  let db = dbAt(dir)
  t.after(() => {
    db.close()
    if (dirname(dir) === parent && basename(dir).startsWith('tandem-documents-')) {
      rmSync(dir, {recursive:true, force:true})
    }
  })
  const project = db.add('示例工作区')
  function add(pid, content) {
    return db.edit(pid, p => {
      const job = prepare(p, {mode:'solo', engine:'external', goal:'整理说明'})
      if (content) {
        job.state = 'done'
        Object.assign(stage(job), {status:'done', text:content})
      }
      job.context = '私密上下文'
      p.jobs.push(job)
      return job.id
    })
  }
  const job = add(project,'重复😀\r\n重复\n保密旧稿\n- [ ] 检查')
  const second = add(project, '另一份完整结果')
  const pending = add(project)
  const foreign = add(db.add('其他项目'), '其他工作区的结果')
  const request = (data = {}) => documentAction(db, {project, job, ...data})
  const view = (...args) => request(...args).document
  function change(action, rev, data = {}) { return view({action, rev, ...data}) }
  return {
    get db() { return db }, project,job,second,pending,foreign,request,view,change,
    reopen(){db.close(); db = dbAt(dir)},
    state:()=>db.read(project)
  }
}

test('read is lazy, LF offsets stable, edits survive a restart without changing the original', t => {
  const f = fixture(t)
  const before = f.state()
  const initial = f.view()
  assert.deepEqual(f.state(), before)
  assert.equal(initial.rev,0)
  assert.equal(initial.versions[0].text, '重复😀\n重复\n保密旧稿\n- [ ] 检查')
  assert.equal(initial.versions[0].source, f.job)
  assert.throws(() => f.change('save', undefined, {text:'无版本'}), /更新/)
  const saved = f.change('save', 0, {text:'  手工排版\r\n换行  '})
  assert.equal(saved.versions[1].kind, 'edit')
  assert.equal(saved.versions[1].text, '  手工排版\n换行  ')
  assert.equal(saved.rev, 1)
  assert.deepEqual(f.state().jobs, before.jobs)
  assert.equal(f.state().documents[0].versions[0].text, undefined)
  f.reopen()
  assert.deepEqual(f.view(), saved)
  assert.deepEqual(f.change('save', 1, {text:saved.versions[1].text}), saved)
  for (const text of ['', '  ', 'x'.repeat(180001), 'a\0b', '\ud83d']) {
    assert.throws(() => f.change('save', 1, {text}))
  }
  const stable = f.state()
  assert.throws(() => f.change('save', 0, {text:'过时'}), /更新/)
  assert.throws(() => f.change('comment', '1', {note:'过时'}), /更新/)
  assert.deepEqual(f.state(), stable)
})

test('exact quotes, UTF-16 offsets and version anchors protect selection integrity', t => {
  const f = fixture(t)
  const invalid = [
    {quote:'重复'}, {quote:'已不存在'}, {start:-1,end:1}, {start:0,end:99},
    {start:1}, {start:2,end:3}, {start:0,end:2,quote:'改动'}, {version:2},
    {start:1,end:1}, {start:'0',end:'2'}, {quote:' '}, {note:'  '}, {note:'x'.repeat(4001)}
  ]
  for (const bad of invalid) assert.throws(() => f.change('comment', 0, {note:'请核查', ...bad}))
  assert.equal(f.state().documents, undefined)
  let d = f.change('comment', 0, {note:'仅指第二次', start:5,end:7,quote:'重复'})
  assert.equal(d.comments[0].start, 5)
  assert.equal(d.comments[0].version, 1)
  d = f.change('comment', 1, {note:'有符号', quote:'😀'})
  assert.deepEqual([d.comments[1].start,d.comments[1].end], [2,4])
  d = f.change('comment', 2, {note:'整篇调整'})
  assert.equal(d.comments[2].quote, '')
  d = f.change('save', 3, {text:'当前稿'})
  assert.throws(() => f.change('comment', 4, {note:'不再适用', quote:'重复', start:5,end:7}))
  d = f.change('comment', 4, {version:1, note:'旧稿评论', start:0,end:2})
  assert.equal(d.comments[3].version,1)
  assert.equal(d.comments[3].quote,'重复')
  assert.equal(d.versions.length,2)
})

test('resolve and reopen apply only to the intended comment and feed only open remarks into follow-up', t => {
  const f = fixture(t)
  const c = f.change('comment',0,{quote:'😀',note:'符号需要改写'}).comments[0]
  f.change('comment',1,{note:'整体补充日期'})
  f.change('save',2,{text:'当前稿'})
  assert.throws(() => f.change('resolve', 3, {comment:'unknown',resolved:true}))
  assert.throws(() => f.change('resolve', 3, {comment:c.id,resolved:'true'}))
  const done = f.change('resolve', 3, {comment:c.id,resolved:true})
  assert.equal(done.comments[0].resolved,true)
  const stable = f.state()
  assert.throws(() => f.request({action:'material',rev:3}), /更新/)
  const packet = f.request({action:'material',rev:4})
  assert.deepEqual(f.state(), stable)
  assert.equal(packet.kind,'doc')
  assert.match(packet.title, /第 2 版/)
  assert.match(packet.text,/当前稿[\s\S]*整体补充日期/)
  assert.doesNotMatch(packet.text,/符号需要改写|😀|保密旧稿|私密上下文/)
  f.change('resolve',4,{comment:c.id,resolved:false})
  const reopened = documentMaterial(f.state(),f.job,5)
  assert.match(reopened.text,/第 1 版[\s\S]*😀[\s\S]*符号需要改写/)
  assert.doesNotMatch(reopened.text,/保密旧稿/)
})

test('adopting outputs is scoped to completed jobs in this project and restoration is append-only', t => {
  const f = fixture(t)
  for (const key of [f.pending, f.foreign, 'unknown']) {
    assert.throws(() => f.view({job:key}))
    assert.throws(() => f.change('adopt',0,{source:key}))
  }
  assert.throws(() => f.change('adopt',0,{source:f.job}))
  f.change('save',0,{text:'修订'})
  const adopted = f.change('adopt',1,{source:f.second,text:'不得伪造的结果'})
  assert.equal(adopted.versions[2].source, f.second)
  assert.equal(adopted.versions[2].text,'另一份完整结果')
  for (const version of [0, '2', -1, 2.5, 4]) assert.throws(() => f.change('restore',2,{version}))
  const rolled = f.change('restore',2,{version:2})
  assert.deepEqual(rolled.versions.slice(0,3), adopted.versions)
  assert.equal(rolled.versions.at(-1).text, '修订')
  assert.equal(rolled.versions.at(-1).from, 2)
  f.change('restore',3,{version:3})
  const d = f.change('restore',4,{version:5})
  assert.equal(d.versions.at(-1).text,'另一份完整结果')
  assert.equal(d.versions.at(-1).source,f.second)
  assert.equal(f.state().documents[0].versions.filter(v=>v.text).length,1)
  assert.equal(f.view({job:f.second}).versions.length,1)
})

function migrate(f, files) {
  const previous = f.state()
  return f.db.add('导入', [], project => {
    const complete = new Map()
    for (const old of previous.jobs.filter(j=>j.state==='done')) {
      const job = {...old, id:id()}
      project.jobs.push(job)
      complete.set(old.id, {job})
    }
    restoreDocuments(project, files, complete)
  })
}

test('portable documents relink source jobs and regenerate comment IDs, retaining historical annotations', t => {
  const f = fixture(t)
  assert.deepEqual(exportDocuments(f.state()),[])
  const old = f.change('comment',0,{note:'还要复查',quote:'😀'}).comments[0]
  f.change('resolve',1,{comment:old.id,resolved:true})
  f.change('save',2,{text:'新草稿'})
  f.change('adopt',3,{source:f.second})
  f.change('restore',4,{version:1})
  const original = f.change('restore',5,{version:3})
  const files = exportDocuments(f.state())
  assert.doesNotMatch(JSON.stringify(files),/私密上下文|保密旧稿|另一份完整结果/)
  files[0].prompt = files[0].versions[0].text = files[0].comments[0].skill = '注入内容'
  const project = migrate(f, files)
  const newP = f.db.read(project)
  const copy = f.view({project,job:newP.jobs[0].id})
  assert.deepEqual(copy.versions.map(v=>v.text),original.versions.map(v=>v.text))
  assert.deepEqual(copy.versions.map(v=>v.source),[newP.jobs[0].id,'',newP.jobs[1].id,newP.jobs[0].id,newP.jobs[1].id])
  assert.notEqual(copy.comments[0].id, old.id)
  assert.equal(copy.comments[0].resolved, true)
  assert.equal(copy.comments[0].quote, '😀')
  assert.equal(copy.rev, original.rev)
  assert.doesNotMatch(JSON.stringify(copy),/注入内容/)
  for (const oldKey of [f.job,f.second,old.id]) assert.equal(JSON.stringify(newP.documents).includes(oldKey),false)
  assert.equal(f.db.read(migrate(f, undefined)).documents, undefined)
})

test('bad links, forged selection ranges and cyclic or missing versions roll back the whole import', t => {
  const f = fixture(t)
  f.change('comment',0,{note:'检查',quote:'😀'})
  f.change('adopt',1,{source:f.second})
  f.change('restore',2,{version:1})
  const files = exportDocuments(f.state())
  const before = f.db.list()
  for (const tamper of [
    row=>{row.versions[1].source=f.foreign}, row=>{row.versions[2].from=3},
    row=>{row.versions[0].source=f.second}, row=>{row.comments[0].start=0},
    row=>{row.comments[0].note=''}, row=>{row.comments[0].version=7},
    row=>{row.rev=-1}, row=>{row.versions[1].kind='execute'}, row=>{row.versions[0].at='invalid'}
  ]) {
    const input = structuredClone(files)
    tamper(input[0])
    assert.throws(() => migrate(f, input))
  }
  assert.throws(() => migrate(f, [files[0],files[0]]), /重复/)
  assert.deepEqual(f.db.list(),before)
})
