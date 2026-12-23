import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {learning} from '../learning.mjs'
import {dbAt} from '../store.mjs'
import {ainLink} from '../ain-link.mjs'
import {createApp} from '../server.mjs'

const event={kind:'accepted',id:'seed',title:'场次预算核算',note:'根据每种实际时长分别核算，保留正确的结果。',before:'时间 A\n标价 2',after:'时间 A\n标价 3'}
const ref=r=>({id:r.id,rev:r.rev})
const samples=(n='A')=>[{sample:'时长 '+n+' 场次 1',before:'2',expected:'2'},{sample:'时长 '+n+' 场次 2',before:'5',expected:'6'}]
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'evidence-'))
 const db=dbAt(dir),a=db.add('临时甲'),b=db.add('临时乙')
 const ain={call:ainLink(dir,{})}
 const f={dir,a,b,ain}
 f.restart=()=>{f.learn?.close();f.learn=learning(dir,db,ain)}
 f.restart()
 f.call=(action,data={})=>f.learn.call(action,{project:a,...data})
 f.get=async id=>(await f.call('state')).rows.find(row=>row.id===id)
 f.approve=async(row=f.learn.capture(a,event),edit={})=>(await f.call('approve',{...ref(row),lesson:row.lesson,assertions:row.assertions,confirmed:true,...edit})).row
 f.plan=async(row,name)=>f.call('plan',{...ref(row),samples:samples(name),confirmed:true})
 f.complete=async(row,name,values=['2','6'])=>{
    const {plan,row:locked}=await f.plan(row,name)
    const results=plan.samples.map((s,i)=>({key:s.key,after:values[i]})).reverse()
    return (await f.call('complete',{...ref(locked),batch:plan.id,results,confirmed:true})).row
 }
 t.after(()=>{f.learn.close();db.close();rmSync(dir,{force:true,recursive:true,maxRetries:5})})
 return f
}
test('verified recall excludes self-checks, rejects reused inputs, and requires fresh controls for two independent batches',async t=>{
 const f=setup(t),row=await f.approve()
 const verified=()=>f.learn.recall(f.a,event.title,{verifiedOnly:true,localOnly:true})
 assert.deepEqual(verified(),[])
 const self=(await f.call('replay',{...ref(row),before:event.before,after:event.after})).row
 assert.deepEqual(verified(),[])
 assert.equal((await f.get(row.id)).proof.level,'text')
 const one=await f.complete(self,'A')
 assert.deepEqual(verified(),[])
 assert.equal(one.proof.level,'paired')
 await assert.rejects(f.plan(one,'Ａ'),/重复/)
 const both=await f.complete(one,'B')
 assert.equal(both.proof.level,'reproduced')
 assert.equal(verified().length,1)
 assert.deepEqual(verified()[0].proof.counts,{fixed:2,held:2,broken:0,missed:0})
 assert.equal(verified()[0].proof.samples,4)
 assert.equal(verified()[0].version,1)
 assert.doesNotMatch(verified()[0].text,/时长 B 场次/)
 assert.equal(f.learn.receipt(f.a,verified()[0],{kind:'crew',id:'private job'}),true)
 assert.equal(f.learn.receipt(f.a,verified()[0],{kind:'crew',id:'private job'}),false)
 f.restart()
 const kept=await f.get(row.id)
 assert.equal(kept.receipts.length,1)
 assert.doesNotMatch(JSON.stringify(kept),/private job|时长 A 场次/)
 const late=await f.complete(kept,'C',['4','6'])
 assert.equal(late.status,'paused')
 assert.equal(late.proof.counts.broken,1)
 assert.equal(f.learn.recall(f.a,event.title).length,0)
 const changed=await f.approve(late,{lesson:{...late.lesson,limit:'新范围仅限工作日'}})
 assert.equal(changed.version,2)
 assert.equal(changed.proof.samples,0)
 assert.equal(changed.previous[0].proof.samples,6)
 assert.deepEqual(verified(),[])
 assert.equal((await f.call('use',{id:changed.id})).version,2)
})
test('precommit is mandatory, versioned, project isolated and matched by case ID across restart',async t=>{
 const f=setup(t),row=await f.approve()
 const [a,b]=samples()
 for(const invalid of [[a],[a,a],[a,{...a,sample:'其他'}],[b,{...b,sample:'其他'}],[a,{...b,after:'6'}],[a,{...b,sample:event.before}]]){
   await assert.rejects(f.call('plan',{...ref(row),samples:invalid,confirmed:true}),/预期|样本|对照|原稿|使用后|重复|输入/)
 }
 await assert.rejects(f.call('plan',{...ref(row),samples:[a,b]}),/确认/)
 const {plan,row:locked}=await f.plan(row,'A')
 assert.ok(plan.samples.every(s=>!Object.hasOwn(s,'expected')))
 assert.doesNotMatch(JSON.stringify(await f.call('state')),/时长 A 场次/)
 await assert.rejects(f.plan(locked,'C'),/锁定/)
 await assert.rejects(f.call('locked',{...ref(locked),project:f.b}),/找不到/)
 f.restart()
 assert.deepEqual((await f.call('locked',ref(locked))).plan,plan)
 const [ka,kb]=plan.samples.map(c=>c.key)
 const result={...ref(locked),batch:plan.id,results:[{key:ka,after:'2'},{key:kb,after:'7'}]}
 await assert.rejects(f.call('complete',result),/确认/)
 await assert.rejects(f.call('evaluate',{...result,batch:'wrong'}),/批次/)
 await assert.rejects(f.call('evaluate',{...result,results:[result.results[1],result.results[1]]}),/样本/)
 await assert.rejects(f.call('evaluate',{...result,results:[result.results[0],{...result.results[1],expected:'7'}]}),/样本/)
 assert.deepEqual(await f.call('evaluate',result),{size:2})
 assert.equal((await f.get(row.id)).proof.samples,0)
 const delivery=await f.call('complete',{...result,confirmed:true})
 assert.deepEqual(delivery.counts,{fixed:0,held:1,broken:0,missed:1})
 assert.deepEqual(delivery.expected,['2','6'])
 const r=delivery.row
 assert.equal(r.proof.counts.missed,1)
 await assert.rejects(f.call('complete',{...result,confirmed:true}),/更新/)
 const pending=await f.plan(r,'B')
 await assert.rejects(f.call('cancelPlan',{...ref(pending.row),batch:plan.id,confirmed:true}),/批次/)
 const abandoned=(await f.call('cancelPlan',{...ref(pending.row),batch:pending.plan.id,confirmed:true})).row
 assert.equal(abandoned.proof.samples,2)
 await assert.rejects(f.call('locked',ref(abandoned)),/锁定/)
})
test('an unchanged review cannot silently lift a text regression into verified-only recall',async t=>{
 const f=setup(t)
 const old=await f.complete(await f.complete(await f.approve(),'A'),'B')
 const paused=(await f.call('replay',{...ref(old),before:event.after,after:event.before})).row
 assert.equal(paused.status,'paused')
 const reviewed=await f.approve(paused)
 assert.equal(reviewed.status,'approved')
 assert.equal(reviewed.proof.level,'warning')
 assert.deepEqual(f.learn.recall(f.a,event.title,{verifiedOnly:true}),[])
 const changed=await f.approve(reviewed,{lesson:{...reviewed.lesson,method:'核对每项输入，对特殊字段保留独立检查。'}})
 assert.equal(changed.proof.level,'reviewed')
 assert.equal(changed.version,2)
})
test('crew previews do not count as use, dispatch records a receipt, and a new regression invalidates waiting work',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'learning-to-crew-'))
 const app=await createApp({dir,engineCatalog:async()=>[]})
 t.after(()=>{app.close();rmSync(dir,{recursive:true,force:true,maxRetries:5})})
 const initial=app.db.list()[0].id
 const pair=await app.api('team/sample',{project:initial})
 const call=(op,b={})=>app.api(op,{project:pair.project,...b})
 const task=(await call('team/state')).tasks.find(x=>x.id===pair.task)
 await call('team/accept',{task:pair.task,proposal:task.proposals[0].id,base:task.rev,epoch:task.epoch})
 const state=async()=>(await call('learning/state')).rows[0]
 let row=await state()
 const method='核对每场访谈的时长与人数，不要仅看总数。'
 row=(await call('learning/approve',{...ref(row),lesson:{...row.lesson,method},assertions:[],confirmed:true})).row
 const batch=async(s,values=['2','6'])=>{
   const lock=await call('learning/plan',{...ref(row),samples:samples(s),confirmed:true})
   const results=lock.plan.samples.map(({key},i)=>({key,after:values[i]}))
   row=(await call('learning/complete',{...ref(lock.row),batch:lock.plan.id,confirmed:true,results})).row
 }
 const crew={planner:'external',reviewer:'external',limit:2,width:1,verified:true,
   pool:[{name:'编辑',engine:'external',skills:['writing']}]}
 const taskSpec={goal:'认真核对首轮访谈排期',mode:'crew',crew,approved:true,memory:false}
 const preview=async extra=>(await call('preview',{...taskSpec,...extra})).text
 await batch('A')
 assert.ok(!(await preview()).includes(method))
 await batch('B')
 assert.ok((await preview()).includes(method))
 assert.ok(!(await preview({crew:{...crew,verified:false}})).includes(method))
 assert.equal((await state()).receipts.length,0)
 const {id}=await call('run',taskSpec)
 const [step]=(await call('inbox')).tasks
 assert.equal(step.job,id)
 const active=await state()
 assert.equal(active.receipts.length,1)
 assert.equal(active.receipts[0].kind,'crew')
 const prompt=(await call('take',step)).prompt
 assert.ok(prompt.includes(method))
 assert.doesNotMatch(prompt,/时长 A 场次/)
 await batch('C',['1','6'])
 assert.equal(row.status,'paused')
 assert.equal((await call('inbox')).tasks.length,0)
 await assert.rejects(call('take',step))
 await assert.rejects(call('submit',{...step,text:JSON.stringify({steps:[{name:'调查',task:'填表',skill:'writing',needs:[]}]})}))
})
test('method from a second account can send only its local batch aggregate after explicit consent and receipt revalidation',async t=>{
 const f=setup(t),sent=[]
 const lesson={evidence:'fresh paired samples',limit:'preselected trials only',method:'use separate checks',problem:'budget estimates'}
 const author='alice',source='a'.repeat(64),id='a'.repeat(32),delivery='c'.repeat(32)
 const fingerprint=createHash('sha256').update(JSON.stringify([author,source,lesson])).digest('hex')
 const card={id,author,source,lesson,fingerprint,policy:'trial',delivery,impact:{receivers:2,regressions:1,counts:{fixed:3,held:4,missed:1,broken:1}}}
 const server=createServer(async(req,res)=>{
   let raw=''
   for await(const chunk of req)raw+=chunk
   const b=raw?JSON.parse(raw):null
   const reply=x=>res.end(JSON.stringify(x))
   if(req.url==='/health')return reply({status:'ready',protocol:'v2'})
   if(req.url==='/v2/me')return reply({name:'bob'})
   if(req.url==='/v2/discover'||req.url==='/v2/inbox')return reply([card])
   if(req.url==='/v2/updates/mine')return reply([])
   sent.push(b)
   if(req.url==='/v2/'+id+'/effect')return reply({id,reviewer:'bob',evidence:b.evidence,fresh:true})
   res.writeHead(404);reply({})
 })
 server.listen(0,'127.0.0.1');await once(server,'listening')
 t.after(()=>{server.close();server.closeAllConnections()})
 const url='http://127.0.0.1:'+server.address().port
 const {connection}=await f.ain.call('connect',{url,token:'fixture-key'})
 await f.call('sync')
 const row=await f.approve((await f.call('state')).rows[0])
 assert.equal(row.community.receivers,2)
 assert.equal(row.proof.samples,0)
 const saved=await f.complete(row,'PRIVATE')
 assert.equal(sent.length,0)
 const payload={...ref(saved),batch:saved.batches[0].id,connection}
 await assert.rejects(f.call('report',payload),/确认/)
 await assert.rejects(f.call('report',{...payload,confirmed:true,connection:'wrong'}),/连接/)
 assert.equal(sent.length,0)
 const res=await f.call('report',{...payload,confirmed:true,counts:{fixed:80}})
 assert.ok(res.row.batches[0].reported)
 assert.deepEqual(sent[0],{delivery,fingerprint,mode:'replay',evidence:sent[0].evidence,broken:0,held:1,missed:0,fixed:1})
 assert.match(sent[0].evidence,/^[a-f0-9]{64}$/)
 const other=await f.complete(res.row,'PRIVATE2')
 card.superseded_by='e'.repeat(32)
 await assert.rejects(f.call('report',{...ref(other),batch:other.batches[0].id,confirmed:true,connection}),/失效|更新|修订|变更/)
 assert.equal(sent.length,1)
})
