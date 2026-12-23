import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {learning} from '../learning.mjs'
import {dbAt} from '../store.mjs'

const event={kind:'accepted',id:'report-q2',title:'访谈排期复核',before:'每组 30 分钟\n甲组 20 人\n乙组 10 人',after:'每组 30 分钟\n甲组 10 人\n乙组 20 人',note:'逐组核对人数和时长，不能仅校验汇总，保持对照。'}
const checks=[
 {mode:'line',text:'甲组 10 人'},{mode:'line',text:'乙组 20 人'},
 {mode:'contains',text:'每组 30 分钟'},{mode:'excludes',text:'已延期'}
]
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'learn-test-'))
 const db=dbAt(dir),a=db.add('甲项目'),b=db.add('乙项目'),sent=[]
 const status={connected:true,url:'https://private.example',name:'someone',connection:'a'}
 const snap={catalog:[],inbox:[],updates:[]}
 const ain={async call(action,input){
   sent.push([action,input])
   if(action==='status')return status
   assert.equal(action,'snapshot')
   assert.deepEqual(input,{connection:status.connection})
   return snap
 }}
 const f={dir,db,a,b,sent,snap,status}
 function restart(){f.learn?.close();f.learn=learning(dir,db,ain)}
 restart()
 f.restart=restart
 f.call=(action,opts={})=>f.learn.call(action,{project:a,...opts})
 t.after(()=>{f.learn.close();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})})
 return f
}
async function approve(f,row,assertions=checks){
 return (await f.call('approve',{id:row.id,rev:row.rev,confirmed:true,lesson:row.lesson,assertions})).row
}
test('captures a bounded private correction once, checks consent, scopes recall to project and survives restart',async t=>{
 const f=fixture(t)
 const item=f.learn.capture(f.a,event)
 assert.ok(item?.id)
 assert.equal(f.learn.capture(f.a,event).id,item.id)
 assert.equal((await f.call('state')).pending,1)
 assert.deepEqual(f.learn.recall(f.a,'核对访谈排期'),[])
 const candidate=(await f.call('state')).rows[0]
 assert.equal(candidate.source.id,event.id)
 assert.equal(candidate.source.kind,event.kind)
 assert.equal(candidate.lesson.method,event.note)
 assert.match(candidate.source.before,/甲组 20/)
 assert.match(candidate.source.after,/甲组 10/)
 assert.ok(candidate.assertions.some(x=>x.text==='甲组 10 人'))
 await assert.rejects(f.call('approve',{id:item.id,rev:item.rev,lesson:item.lesson}),/确认/)
 await assert.rejects(f.call('use',{id:item.id}),/审核/)
 await assert.rejects(f.call('approve',{project:f.b,id:item.id,rev:item.rev,confirmed:true,lesson:item.lesson}),/找不到/)
 const approved=await approve(f,candidate)
 await assert.rejects(approve(f,candidate),/更新/)
 f.restart()
 const {matches}=await f.call('recall',{query:'复核访谈排期与人数'})
 assert.equal(matches.length,1)
 assert.equal(matches[0].origin,'local')
 assert.match(matches[0].text,/逐组核对/)
 assert.ok(!matches[0].text.includes('甲组 20'))
 assert.deepEqual(f.learn.recall(f.b,'访谈排期'),[])
 assert.deepEqual(f.learn.recall(f.a,'用户许可证法律分析'),[])
 assert.deepEqual(f.learn.recall(f.a,''),[])
 assert.equal((await f.call('use',{id:item.id})).id,item.id)
 await f.call('dismiss',{id:item.id,rev:approved.rev})
 assert.deepEqual(f.learn.recall(f.a,'访谈排期'),[])
 assert.equal(f.learn.capture(f.a,event).status,'dismissed')
 assert.equal((await f.call('state')).pending,0)
 assert.equal(f.sent.length,0)
 assert.deepEqual(f.db.read(f.a).entries,[])
})
test('never stores obvious credentials, caps excerpts and filters out empty captures',async t=>{
 const f=fixture(t)
 const secret='https://secret.example/?private=abcdef'
 f.learn.capture(f.a,{kind:'comment',id:'1',title:'访谈 '+secret,note:'contact me@example.org at '+secret+' password=sample-key',after:'甲组 10 人\n'+'z'.repeat(150000)})
 f.learn.capture(f.a,{kind:'decision',id:'2',title:'未处理的备注'})
 const state=await f.call('state')
 assert.equal(state.pending,1)
 assert.ok(JSON.stringify(state).length<9000)
 assert.doesNotMatch(JSON.stringify(state),/me@example|sample-key|secret\.example/)
 assert.equal(f.sent.length,0)
})
test('explicit checks separate fixed, broken, held and missed; a later regression suspends recommendations',async t=>{
 const f=fixture(t),row=await approve(f,f.learn.capture(f.a,event))
 const {trial}=await f.call('preview',{before:event.before,after:'每组 15 分钟\n甲组 10 人\n乙组 10 人',assertions:checks})
 assert.deepEqual(trial.counts,{fixed:1,broken:1,held:1,missed:1})
 assert.equal((await f.call('state')).rows[0].history.length,0)
 await assert.rejects(f.call('preview',{before:event.before,after:event.after,assertions:[checks[0],checks[0]]}),/重复/)
 await assert.rejects(f.call('preview',{before:event.before,after:event.after,assertions:[checks[0],checks[1]]}),/对照/)
 await assert.rejects(f.call('preview',{before:event.before,after:event.after,assertions:[{mode:'regex',text:'.*'}]}))
 const ok=await f.call('replay',{id:row.id,rev:row.rev,before:event.before,after:event.after})
 assert.deepEqual(ok.row.history[0].counts,{fixed:2,broken:0,held:2,missed:0})
 assert.equal(ok.row.status,'approved')
 const unrelated={...event,id:'report-x',kind:'check',title:'改写流程',note:'',before:event.after,after:event.before}
 f.learn.capture(f.a,unrelated)
 assert.equal((await f.call('state')).rows[0].history.length,1)
 const regression={...unrelated,title:'访谈排期复核',id:'report-q3'}
 f.learn.capture(f.a,regression)
 const last=(await f.call('state')).rows[0]
 assert.equal(last.status,'paused')
 assert.equal(last.history[0].auto,true)
 assert.equal(last.history[0].counts.broken,2)
 assert.equal(last.history[0].source,'report-q3')
 assert.deepEqual(f.learn.recall(f.a,event.title),[])
 await assert.rejects(f.call('use',{id:row.id}),/退步|审核/)
 assert.equal(f.sent.length,0)
})
test('only imports received AIN items on request, requires review, invalidates revisions and withdrawals before use',async t=>{
 const f=fixture(t)
 const lesson={problem:'访谈排期核实',method:event.note,evidence:'通过',limit:'适用范围'}
 const one={id:'a'.repeat(32),author:'peer',lesson,policy:'trial'}
 const two={...one,id:'b'.repeat(32),previous:one.id}
 f.snap.catalog=[one]
 assert.equal((await f.call('sync')).imported,0)
 f.snap.inbox=[{...one,received:true}]
 assert.equal((await f.call('sync')).imported,1)
 assert.equal((await f.call('sync')).imported,0)
 const row=(await f.call('state')).rows[0]
 assert.equal(row.origin,'ain')
 assert.deepEqual(f.learn.recall(f.a,event.title),[])
 const external=await approve(f,row,[])
 assert.equal(f.learn.recall(f.a,event.title)[0].origin,'ain')
 assert.equal((await f.call('use',{id:external.id})).origin,'ain')
 f.snap.inbox=[{...one,received:true,replaced:two.id}]
 f.snap.catalog=[{...one,replaced:two.id},two]
 await assert.rejects(f.call('use',{id:external.id}),/变更|失效|修订/)
 assert.equal(f.learn.recall(f.a,event.title).length,0)
 f.snap.inbox.push({...two,received:true})
 assert.equal((await f.call('sync')).imported,1)
 const latest=(await f.call('state')).rows.find(x=>x.status==='pending')
 await approve(f,latest,[])
 f.snap.catalog=[]
 f.snap.inbox=[{id:two.id,author:'peer',policy:'withdrawn'}]
 await f.call('sync')
 assert.equal(f.learn.recall(f.a,event.title).length,0)
 assert.equal((await f.call('state')).rows.find(x=>x.id===latest.id).status,'stale')
 assert.ok(f.sent.every(([action])=>['snapshot','status'].includes(action)))
})
test('changing AIN origin or receipt identity prevents stale cached methods being brought into a task',async t=>{
 const f=fixture(t)
 const card={id:'c'.repeat(32),author:'someone',policy:'trial',lesson:{problem:event.title,method:event.note,evidence:'核对结果',limit:'适用范围'}}
 f.snap.catalog=[card]
 await f.call('sync')
 const row=await approve(f,(await f.call('state')).rows[0],[])
 f.status.url='https://other.example'
 await assert.rejects(f.call('use',{id:row.id}),/变更|失效|中心/)
 assert.equal(f.learn.recall(f.a,event.title).length,0)
})
test('revising a decision takes the old method out of circulation; removal and restoring the same wording require new consent',async t=>{
 const f=fixture(t)
 const original={...event,kind:'decision',id:'previous'}
 const prior=await approve(f,f.learn.capture(f.a,original))
 const replacement=f.learn.capture(f.a,{...original,note:'改用总时长倒推对照，再逐条排除例外。'})
 assert.equal(f.learn.recall(f.a,event.title).length,0)
 await assert.rejects(f.call('use',{id:prior.id}),/失效|变更/)
 const retired=(await f.call('state')).rows.find(x=>x.id===prior.id)
 await assert.rejects(f.call('dismiss',{id:retired.id,rev:retired.rev}),/失效/)
 await approve(f,replacement)
 assert.equal(f.learn.recall(f.a,event.title)[0].id,replacement.id)
 f.learn.capture(f.a,{kind:'retire',id:'previous'})
 assert.equal(f.learn.recall(f.a,event.title).length,0)
 const reopened=f.learn.capture(f.a,original)
 assert.equal(reopened.id,prior.id)
 assert.equal(reopened.status,'pending')
 assert.equal(f.learn.recall(f.a,event.title).length,0)
})
test('an archive sync cannot collect private source data into a remote request or revive a declined method',async t=>{
 const f=fixture(t)
 const card={id:'d'.repeat(32),author:'someone',policy:'trial',lesson:{problem:event.title,method:event.note,evidence:'核对结果',limit:'适用范围'}}
 f.snap.catalog=[card]
 f.learn.capture(f.a,event)
 await f.call('sync')
 const row=(await f.call('state')).rows.find(r=>r.origin==='ain')
 await f.call('dismiss',{id:row.id,rev:row.rev})
 assert.equal((await f.call('sync')).imported,0)
 assert.equal((await f.call('state')).rows.find(r=>r.id===row.id).status,'dismissed')
 assert.ok(!JSON.stringify(f.sent).includes(event.title))
 assert.ok(!JSON.stringify(f.sent).includes(event.note))
})
