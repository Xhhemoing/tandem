import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as pause} from 'node:timers/promises'
import {learning} from '../learning.mjs'
import {dbAt} from '../store.mjs'
import {effectKey} from '../ain-link.mjs'
import {DatabaseSync} from 'node:sqlite'

const sample=(tag='A')=>[{sample:'场次 '+tag+' 一',expected:'己核一'},{sample:'场次 '+tag+' 二',expected:'己核二'}]
const event={kind:'accepted',id:'case-001',title:'场次预算核算',note:'分场次核算用量',before:'私密摘要甲',after:'私密摘要乙'}
const ref=row=>({id:row.id,rev:row.rev})
async function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'auto-learning-'))
 const db=dbAt(dir),project=db.add('A'),other=db.add('B')
 const f={calls:[],other,project,dir,available:true,model:'example:7b'}
 f.respond=({prompt})=>prompt.includes('一')?'己核一':prompt.includes(event.note)?'己核二':'旧错'
 const options={engineCatalog:async()=>[{id:'ollama',available:f.available,detail:f.model,label:'Ollama'},
    {id:'unknown',available:true},{id:'codex',available:false}],
   worker:async a=>{f.calls.push(a);return f.respond(a)}}
 f.restart=()=>{f.learn?.close();f.learn=learning(dir,db,{call:(...args)=>f.ain?f.ain(...args):assert.fail('no AIN network in local test')},options)}
 f.restart()
 t.after(()=>{f.learn.close();db.close();rmSync(dir,{force:true,recursive:true,maxRetries:4})})
 f.call=(action,b={})=>f.learn.call(action,{project,...b})
 const source=f.learn.capture(project,event)
 f.row=(await f.call('approve',{...ref(source),lesson:source.lesson,assertions:[],confirmed:true})).row
 f.current=async()=>(await f.call('state')).rows[0]
 f.preview=async(tag,extra={})=>f.call('autoPreview',{...ref(await f.current()),engine:'ollama',samples:sample(tag),...extra})
 f.start=async(ticket,extra={})=>f.call('autoStart',{...ref(await f.current()),ticket,confirmed:true,...extra})
 f.wait=async run=>{
   for(let i=0;i<100;i++){
     const r=await f.call('autoStatus',{id:f.row.id,run})
     if(r.row.auto.state!=='running')return r
     await pause(10)
   }
   assert.fail('run did not stop')
 }
 f.go=async(tag,extra={})=>f.wait((await f.start((await f.preview(tag,extra)).ticket)).run)
 return f
}

test('automatic trials seal both prompts before authorization, isolate references and atomically record measured pairs',async t=>{
 const f=await setup(t)
 const {engines}=await f.call('autoOptions',ref(f.row))
 assert.deepEqual(engines.map(e=>e.id),['ollama'])
 await assert.rejects(f.preview('A',{engine:'unknown'}),/执行者/)
 await assert.rejects(f.preview('A',{samples:[...sample(),{sample:'场次 Ａ  一',expected:'秘密'}]}),/重复/)
 await assert.rejects(f.preview('A',{samples:[...sample(),{sample:event.before,expected:'秘密'}]}),/重复/)
 await assert.rejects(f.preview('A',{samples:sample().map(x=>({...x,before:'伪造'}))}),/输入/)
 const p=await f.preview('A')
 assert.equal(p.requests.length,4)
 assert.equal(p.requests[0].arm,'before')
 assert.equal(p.requests[2].arm,'after')
 assert.equal(p.requests[1].prompt.includes(event.note),true)
 assert.equal(p.requests[0].prompt.includes(event.note),false)
 assert.doesNotMatch(JSON.stringify(p),/己核|私密摘要/)
 await assert.rejects(f.start(p.ticket,{confirmed:false}),/确认/)
 await assert.rejects(f.start(p.ticket,{results:[]}),/只接受/)
 await assert.rejects(f.start(p.ticket,{project:f.other}),/找不到/)
 assert.equal(f.calls.length,0)
 const r=await f.wait((await f.start(p.ticket)).run)
 assert.equal(r.row.auto.state,'complete')
 assert.equal(r.row.batches[0].source,'automatic')
 assert.equal(r.row.batches[0].engine,'ollama')
 assert.equal(r.row.proof.automatic,1)
 assert.equal(r.row.proof.level,'paired')
 assert.equal(r.details[1].expected,'己核二')
 assert.equal(r.details[1].before,'旧错')
 assert.equal(r.details[1].after,'己核二')
 assert.deepEqual(f.calls.map(c=>c.prompt),p.requests.map(c=>c.prompt))
 assert.ok(f.calls.every(c=>c.engine==='ollama'&&!c.web))
 assert.doesNotMatch(JSON.stringify(await f.current()),/己核|场次 A|旧错/)
 await assert.rejects(f.start(p.ticket),/预览/)
 await assert.rejects(f.preview('Ａ'),/重复/)
 await assert.rejects(f.call('plan',{...ref(r.row),samples:sample().map((s,i)=>({...s,before:i?'错':s.expected})),confirmed:true}),/重复/)
 f.restart()
 assert.equal((await f.call('autoStatus',{id:f.row.id,run:r.row.auto.id})).details,undefined)
 const next=await f.go('B')
 assert.equal(next.row.proof.level,'reproduced')
 assert.equal(next.row.proof.automatic,2)
 assert.equal(f.learn.recall(f.project,event.title,{verifiedOnly:true}).length,1)
 f.respond=({prompt})=>prompt.includes('一')?'己核一':prompt.includes(event.note)?'旧错':'己核二'
 const bad=await f.go('C')
 assert.equal(bad.row.status,'paused')
 assert.equal(bad.row.proof.counts.broken,1)
 assert.equal(f.learn.recall(f.project,event.title).length,0)
})

test('unbalanced controls cannot count towards a two-batch result and stop, model drift, or failed output never grants a pass',async t=>{
 const f=await setup(t)
 f.respond=({prompt})=>prompt.includes('一')?'己核一':'己核二'
 const flat=await f.go('D')
 assert.equal(flat.row.proof.level,'inconclusive')
 assert.equal(flat.row.batches[0].qualifies,false)
 f.respond=async()=>{throw Error('provider contains private data')}
 const fail=await f.go('E')
 assert.equal(fail.row.auto.state,'failed')
 assert.doesNotMatch(JSON.stringify(fail),/private data/)
 assert.equal(fail.row.proof.batches,1)
 const p=await f.preview('E')
 f.model='different'
 await assert.rejects(f.start(p.ticket),/变更/)
 assert.equal(f.calls.length,5)
 f.respond=({signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true}))
 const begin=await f.start((await f.preview('F')).ticket)
 for(let i=0;i<100&&f.calls.length===5;i++)await pause(5)
 assert.equal(f.calls.length,6)
 assert.ok(f.learn.busy())
 const current=await f.current()
 await assert.rejects(f.preview('G'),/执行中/)
 await assert.rejects(f.call('dismiss',ref(current)),/执行中/)
 await assert.rejects(f.call('autoStop',{id:f.row.id,run:'obsolete'}),/变化/)
 await f.call('autoStop',{id:f.row.id,run:begin.run})
 const stop=await f.wait(begin.run)
 assert.equal(stop.row.auto.state,'stopped')
 assert.equal(stop.row.proof.batches,1)
 assert.equal(f.learn.busy(),false)
})
test('a measured regression pauses recall even when another answer is missing, recovery never resubmits',async t=>{
 const f=await setup(t)
 f.respond=({prompt})=>!prompt.includes('一')?'':prompt.includes(event.note)?'错':'己核一'
 const bad=await f.go('H')
 assert.equal(bad.row.auto.state,'failed')
 assert.equal(bad.row.status,'paused')
 assert.equal(bad.row.proof.level,'warning')
 assert.equal(bad.row.proof.batches,0)
 const recheck=(await f.call('approve',{...ref(bad.row),lesson:bad.row.lesson,assertions:[],confirmed:true})).row
 assert.equal(recheck.proof.level,'warning')
 assert.match((await f.call('use',ref(recheck))).text,/未完成.*退步/)
 await f.go('H1')
 f.respond=({signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('stop')),{once:true}))
 await f.start((await f.preview('I')).ticket)
 f.restart()
 const interrupted=await f.current()
 assert.equal(interrupted.auto.state,'interrupted')
 const n=f.calls.length
 await pause(20)
 assert.equal(f.calls.length,n)
 assert.equal(f.learn.busy(),false)
 assert.equal(interrupted.status,'paused')
})
test('manual records and different automatic model identities cannot be pooled into a reproduced label',async t=>{
 const f=await setup(t)
 const one=await f.go('A')
 const {row,plan}=await f.call('plan',{...ref(one.row),samples:sample('B').map((s,i)=>({...s,before:i?'错':s.expected})),confirmed:true})
 const manual=await f.call('complete',{...ref(row),batch:plan.id,confirmed:true,
   results:plan.samples.map(({key},i)=>({key,after:sample('B')[i].expected}))})
 assert.equal(manual.row.proof.level,'split')
 f.model='different:8b'
 const split=await f.go('C')
 assert.equal(split.row.proof.level,'split')
 assert.equal(f.learn.recall(f.project,event.title,{verifiedOnly:true}).length,0)
 const both=await f.go('D')
 assert.equal(both.row.proof.level,'reproduced')
 assert.equal(both.row.proof.automatic,3)
 assert.equal(both.row.proof.matched,2)
 assert.equal(f.learn.recall(f.project,event.title,{verifiedOnly:true}).length,1)
 const store=new DatabaseSync(join(f.dir,'learning.sqlite'),{readOnly:true})
 try{
   const rows=store.prepare('SELECT data FROM experiments').all()
   assert.equal(rows.length,4)
   assert.doesNotMatch(JSON.stringify(rows),/场次|己核|旧错/)
 }finally{store.close()}
})
test('AIN checks eligibility before starting, and never shares an automated measurement without explicit reporting',async t=>{
 const f=await setup(t),sent=[]
 const card={id:'example',author:'author',policy:'trial',lesson:f.row.lesson,received:true,
   [effectKey]:{delivery:'d'.repeat(32),source:'s'.repeat(64),fingerprint:'f'.repeat(64)}}
 f.ain=async(action,data)=>{
   if(action==='status')return {connected:true,name:'tester',url:'http://127.0.0.1:10000',connection:'test'}
   if(action==='snapshot')return {catalog:[card],inbox:[card]}
   if(action==='feedback'){sent.push(data);return {fresh:true}}
   assert.fail(action)
 }
 await f.call('sync')
 const first=(await f.call('state')).rows.find(r=>r.origin==='ain')
 f.row=(await f.call('approve',{...ref(first),lesson:first.lesson,assertions:[],confirmed:true})).row
 f.current=async()=>(await f.call('state')).rows.find(r=>r.id===first.id)
 const {row}=await f.go('PRIVATE')
 assert.equal(row.batches[0].canReport,true)
 assert.equal(sent.length,0)
 const payload={...ref(row),batch:row.batches[0].id,connection:'test'}
 await assert.rejects(f.call('report',payload),/确认/)
 await f.call('report',{...payload,confirmed:true})
 assert.equal(sent.length,1)
 assert.equal(sent[0][effectKey].fixed,1)
 assert.doesNotMatch(JSON.stringify(sent[0][effectKey]),/PRIVATE|己核|旧错|example:7b/)
 const preview=await f.preview('B')
 card.replaced=true
 await assert.rejects(f.start(preview.ticket),/变化/)
 assert.equal(f.calls.length,4)
 assert.equal((await f.current()).status,'stale')
})
