import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createApp} from '../server.mjs'
import {diffLines} from '../web/workspace.js'
import {sheetFor,sheetTotal} from '../web/sheet.js'

async function demo(t){
 const dir=mkdtempSync(join(tmpdir(),'tandem-integration-'))
 const app=await createApp({dir,worker:async()=>{throw Error('模型调用不在测试范围')}})
 t.after(()=>{app.close();rmSync(dir,{recursive:true,force:true})})
 const {project}=await app.api('tour',{})
 const call=(route,body={})=>app.api(route,{project,...body})
 const {p}=await call('state')
 return {app,call,p,job:p.jobs[0].id}
}
test('the shipped workshop is usable without a provider and survives an independent import',async t=>{
 const {app,call,p,job}=await demo(t)
 const spec=sheetFor(p.jobs[0])
 assert.equal(sheetTotal(spec,{}),'体验总预留时间 · 180 分钟')
 const inputs={job,rev:0,values:{people:8,metric:'并肩获胜人数',note:'核对一次'}}
 const result=await call('sheet',inputs)
 assert.equal(sheetTotal(spec,result.values),'体验总预留时间 · 240 分钟')
 await assert.rejects(call('sheet',inputs),/工作表已有更新/)
 const old=await call('document',{job})
 const edit=await call('document',{job,rev:old.document.rev,action:'save',text:'这里是特别修订的文稿。'})
 const annotated=await call('document',{job,rev:edit.document.rev,action:'comment',quote:'文稿',note:'补一个独立例子'})
 const input={mode:'solo',engine:'external',goal:'继续工作',previous:job,docRef:{job,rev:annotated.document.rev},sheetRef:{job,rev:1},branch:{job:p.jobs[1].id,index:1}}
 const {text}=await call('preview',input)
 for(const term of ['特别修订','补一个独立例子','240 分钟','独立方案 B'])assert.ok(text.includes(term))
 await assert.rejects(call('preview',{...input,sheetRef:{job,rev:0}}),/工作表有更新/)
 const {id}=await call('run',input)
 const {tasks}=await call('inbox')
 assert.equal(tasks[0].job,id)
 const {prompt}=await call('take',tasks[0])
 assert.ok(prompt.includes('补一个独立例子'))
 await call('enqueue',{job:id,goal:'不可导出的排队指令'})
 const archive=await call('backup')
 assert.ok(!JSON.stringify(archive).includes('不可导出的排队指令'))
 assert.ok(!JSON.stringify(archive).includes('snapshot'))
 const next=await call('restore',{data:archive})
 const copied=(await app.api('state',next)).p
 assert.equal(copied.jobs.length,2)
 assert.notEqual(copied.jobs[0].id,job)
 assert.equal(copied.jobs[0].sheet.values.people,8)
 assert.equal(copied.documents[0].comments[0].quote,'文稿')
 assert.equal((await call('inbox')).tasks.length,1)
})
test('session attributes survive restore and cannot change the original goal',async t=>{
 const {app,call,p}=await demo(t)
 const root=p.jobs.at(-1),name='开源发布'
 await call('session',{job:root.id,title:name,archived:true,pinned:true})
 const restored=await call('restore',{data:await call('backup')})
 const entry=(await app.api('state',restored)).p.jobs.at(-1)
 assert.deepEqual([entry.title,entry.archived,entry.pinned,entry.goal],[name,true,true,root.goal])
})
test('line comparison preserves original and new content including blank lines',()=>{
 const inputs=[['甲\n乙\n丙','甲\n丁\n丙'],['\n中\n','中\n'],['a\nb\nc','d\na\nb\nc\ne'],['','']]
 for(const [a,b] of inputs){
  const rows=diffLines(a,b)
  const project=skip=>rows.filter(([op])=>op!==skip).map(r=>r[1]).join('\n')
  assert.equal(project('add'),a);assert.equal(project('del'),b)
 }
})
test('version 0.1 exports still open into a browsable session',async t=>{
 const {app,call}=await demo(t)
 const data=JSON.parse(readFileSync(new URL('../docs/first-run.json',import.meta.url)))
 const {project}=await call('restore',{data})
 const {p}=await app.api('state',{project})
 assert.equal(p.jobs[0].stages.length,3)
 assert.equal(sheetFor(p.jobs[0]).source,'branches')
 assert.equal((await app.api('document',{project,job:p.jobs[0].id})).document.versions.length,1)
})
