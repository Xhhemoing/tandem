import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {createApp} from '../server.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v,(_,val)=>val&&typeof val==='object'&&!Array.isArray(val)?
 Object.fromEntries(Object.keys(val).sort().map(k=>[k,val[k]])):val)).digest('hex')
const goal='budget estimates for travel'
const lesson={problem:'budget estimates',method:'check quantity per group',limit:'only known rates',evidence:'paired budget checks'}
const crew={planner:'external',reviewer:'external',pool:[{name:'Writer',engine:'external',skills:['writing']}],limit:2,width:1}
const job=network=>({goal,mode:'crew',crew:{...crew,network},memory:false,approved:true})
const ref=row=>({id:row.id,rev:row.rev})
async function fixture(t,overrides={}){
 const dir=mkdtempSync(join(tmpdir(),'network-learning-'))
 const app=await createApp({dir,engineCatalog:async()=>[],...overrides})
 const project=app.db.list()[0].id
 const call=(op,b={})=>app.api(op,{project,...b})
 const id='1'.repeat(32),source='c'.repeat(64),author='alice',delivery='b'.repeat(32),name='buyer'
 const fingerprint=hash([author,source,lesson])
 const env={call,events:[],sent:[],card:{id,author,source,lesson,fingerprint,policy:'trial',created:Date.now()}}
 env.another=()=>app.db.add('other project')
 const add=(actor,kind,detail)=>{
   const previous=env.events.at(-1)?.seal||'',timestamp=Date.now()
   env.events.push({seq:env.events.length+1,method:id,previous,actor,kind,detail,timestamp,
      seal:hash([id,actor,kind,detail,timestamp,previous])})
 }
 add(author,'publish',{fingerprint,source})
 const receipts=new Map()
 function receive(actor,key){
   if(receipts.has(actor))return
   receipts.set(actor,key)
   add(actor,'receive',{recipient:actor,delivery:key,sender:author})
 }
 env.effect=(actor,evidence=hash(actor),patch={})=>{
   receive(actor,hash(actor).slice(0,32))
   add(actor,'effect',{evidence,delivery:receipts.get(actor),fingerprint,mode:'replay',fixed:1,held:1,broken:0,missed:0,...patch})
 }
 env.invalidate=actor=>add(actor,'invalidate',{evidence:hash(actor)})
 const server=createServer(async(req,res)=>{
   let raw=''
   for await(const part of req)raw+=part
   env.sent.push([req.url,raw])
   const reply=x=>res.end(JSON.stringify(x))
   if(req.url==='/health')return reply({status:'ready',protocol:'v2'})
   if(req.url==='/v2/me')return reply({name})
   if(req.url==='/v2/discover')return reply(env.retired?[]:[...(env.extra||[]),env.card])
   if(req.url==='/v2/inbox')return reply(receipts.has(name)?[env.card]:[])
   if(req.url==='/v2/updates/mine')return reply([])
   if(req.url==='/v2/'+id+'/receive'){
     env.card.delivery=delivery
     receive(name,delivery)
     return reply({id,recipient:name})
   }
   if(req.url==='/v2/'+id+'/trace'&&!env.legacy)return reply({id,author,fingerprint,events:env.events,head:env.events.at(-1).seal})
   if(req.url==='/v2/'+id+'/effect'&&req.method==='POST'){
     const data=JSON.parse(raw)
     add(name,'effect',data)
     return reply({id,reviewer:name,evidence:data.evidence,fresh:true})
   }
   if(req.url.startsWith('/v2/'+id+'/effect/')&&req.method==='DELETE'){
     add(name,'invalidate',{evidence:req.url.split('/').at(-1)})
     return reply({id,impact:{}})
   }
   res.writeHead(404);reply({})
 })
 do{server.listen(0,'127.0.0.1');await once(server,'listening')
   if(![5060,5061,6000,6665,6666,6667,6668,6669,6697,10080].includes(server.address().port))break
   await new Promise(resolve=>server.close(resolve))
 }while(true)
 t.after(()=>{app.close();server.close();server.closeAllConnections();rmSync(dir,{recursive:true,force:true,maxRetries:8})})
 const url='http://127.0.0.1:'+server.address().port
 env.conn=await call('ain/connect',{url,token:'temporary-local-token'})
 env.discover=async query=>(await call('learning/networkDiscover',{query})).items
 env.current=async()=>(await call('learning/state')).rows[0]
 env.sync=async()=>{
   const item=(await env.discover(goal))[0]
   const row=(await call('learning/networkReceive',{selection:item.selection,confirmed:true})).row
   assert.equal(row.status,'pending')
   return (await call('learning/approve',{...ref(row),lesson:row.lesson,assertions:[],confirmed:true})).row
 }
 env.candidates=async()=>(await call('learning/networkCandidates',{query:goal})).items
 env.candidate=async()=>(await env.candidates())[0]
 env.trial=async()=>{
   const {selection}=(await env.discover(goal))[0]
   return (await call('learning/networkReceive',{selection,trial:true,confirmed:true})).row
 }
 env.measure=async(tag,answers=['6','12'])=>{
   const row=await env.current()
   const {plan,row:locked}=await call('learning/plan',{...ref(row),confirmed:true,samples:[
     {sample:tag+' control',before:'6',expected:'6'},{sample:tag+' challenge',before:'3',expected:'12'}]})
   await call('learning/complete',{...ref(locked),batch:plan.id,confirmed:true,results:plan.samples.map((s,i)=>({key:s.key,after:answers[i]}))})
 }
 return env
}

test('network reuse is opt-in, checks distinct reviewers and scope, and stops a waiting team as soon as evidence changes',async t=>{
 const f=await fixture(t),call=f.call
 assert.equal((await f.discover('unrelated')).length,0)
 const [card]=await f.discover(goal)
 assert.equal(card.author,'alice')
 assert.equal(card.received,false)
 assert.doesNotMatch(JSON.stringify(f.sent),/travel/)
 assert.equal((await call('learning/state')).rows.length,0)
 await assert.rejects(call('learning/networkReceive',{selection:card.selection}),/确认/)
 await assert.rejects(call('learning/networkReceive',{selection:card.selection,confirmed:'false'}),/确认/)
 await assert.rejects(call('learning/networkReceive',{project:f.another(),selection:card.selection,confirmed:true}),/核对|变化/)
 assert.equal(f.sent.some(([path])=>path.endsWith('/receive')),false)
 await f.sync()
 assert.equal((await f.candidate()).eligible,false)
 f.effect('buyer')
 f.effect('carol')
 f.effect('carol',hash('second'))
 const one=await f.candidate()
 assert.equal(one.others,1)
 assert.equal(one.eligible,false)
 f.effect('dave')
 const positive=await f.candidate()
 assert.equal(positive.others,2)
 assert.equal(positive.eligible,true)
 assert.equal(positive.reports.length,3)
 assert.equal(positive.basis,'peers')
 assert.doesNotMatch(JSON.stringify(positive),/temporary-local-token|bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb|delivery/)
 const choice={...positive.selection,confirmed:true}
 await assert.rejects(call('preview',job(positive.selection)),/确认/)
 await assert.rejects(call('preview',{...job(choice),goal:'changed budget estimates'}),/核对|目标/)
 assert.ok(!(await call('preview',{...job(),crew:{...crew,verified:true}})).text.includes(lesson.method))
 const preview=await call('preview',job(choice))
 assert.ok(preview.text.includes(lesson.method))
 assert.doesNotMatch(preview.text,/carol|dave|buyer|alice|delivery/)
 assert.equal((await f.current()).receipts.length,0)
 const id=(await call('run',job(choice))).id
 const row=await f.current()
 assert.equal(row.receipts.length,1)
 assert.equal(row.proof.level,'reviewed')
 const [step]=(await call('inbox')).tasks
 assert.equal(step.job,id)
 assert.ok((await call('take',step)).prompt.includes(lesson.method))
 f.invalidate('dave')
 assert.equal((await f.candidate()).eligible,false)
 assert.equal((await call('inbox')).tasks.length,0)
 await assert.rejects(call('take',step))
 await assert.rejects(call('submit',{...step,text:'{"steps":[]}' }))
 await assert.rejects(call('run',job(choice)))
 assert.ok(!JSON.stringify(f.sent).includes(goal))
})
test('a receiver may qualify using two local batches, but risk, stale versions, and a withdrawn source stop reuse',async t=>{
 const f=await fixture(t)
 await f.sync()
 await f.measure('private-1')
 assert.equal((await f.candidate()).eligible,false)
 await f.measure('private-2')
 const proof=await f.candidate()
 assert.equal(proof.eligible,true)
 assert.equal(proof.basis,'local')
 const choice={...proof.selection,confirmed:true}
 await f.call('run',job(choice))
 assert.equal((await f.call('inbox')).tasks.length,1)
 f.effect('dave',hash('risk'),{broken:1})
 assert.equal((await f.candidate()).eligible,false)
 assert.equal((await f.call('inbox')).tasks.length,0)
 f.card.superseded_by='4'.repeat(32)
 await assert.rejects(f.call('run',job(choice)),/版本|更新|失效|撤回|修订/)
 f.retired=true
 assert.equal((await f.call('inbox')).tasks.length,0)
 assert.doesNotMatch(JSON.stringify(f.sent),/private-[12]/)
})
test('stale reports, damaged history and v2 without trace support cannot create checked crew references',async t=>{
 const f=await fixture(t)
 await f.sync()
 f.effect('carol');f.effect('dave')
 const current=await f.candidate()
 t.mock.timers.enable({apis:['Date'],now:Date.now()})
 t.mock.timers.tick(31*86400000)
 assert.equal((await f.candidate()).eligible,false)
 await assert.rejects(f.call('preview',job({...current.selection,confirmed:true})))
 t.mock.timers.reset()
 f.events.at(-1).detail.fixed=9
 assert.equal((await f.candidate()).eligible,false)
 f.legacy=true
 assert.equal((await f.candidate()).eligible,false)
 const previous=await f.current()
 assert.equal((await f.call('learning/use',ref(previous))).origin,'ain')
})
test('conflicting or duplicated reports do not qualify and a user can end access locally',async t=>{
 const f=await fixture(t)
 await f.sync()
 f.effect('carol')
 f.effect('dave',hash('carol'))
 assert.equal((await f.candidate()).eligible,false)
 f.effect('dave',hash('dave'),{missed:1})
 f.effect('eve')
 const conflict=await f.candidate()
 assert.equal(conflict.others,2)
 assert.equal(conflict.eligible,false)
 f.invalidate('dave')
 const current=await f.candidate()
 assert.equal(current.eligible,true)
 const choice={...current.selection,confirmed:true}
 await f.call('run',job(choice))
 const [step]=(await f.call('inbox')).tasks
 assert.ok(step)
 await f.call('learning/dismiss',ref(await f.current()))
 await assert.rejects(f.call('take',step))
 await assert.rejects(f.call('submit',{...step,text:'late report'}))
 await assert.rejects(f.call('preview',job(choice)))
})
test('one short-lived approval covers previews and at most one new crew, even on a double submission',async t=>{
 const f=await fixture(t)
 await f.sync()
 f.effect('carol');f.effect('dave')
 const choice={...(await f.candidate()).selection,confirmed:true}
 await f.call('preview',job(choice))
 await f.call('preview',job(choice))
 const results=await Promise.allSettled([f.call('run',job(choice)),f.call('run',job(choice))])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
 await assert.rejects(f.call('run',job(choice)),/失效|重新/)
 const second={...(await f.candidate()).selection,confirmed:true}
 t.mock.timers.enable({apis:['Date'],now:Date.now()})
 t.mock.timers.tick(11*60000)
 await assert.rejects(f.call('preview',job(second)),/失效|重新/)
 assert.equal((await f.call('inbox')).tasks.length,1)
})
test('trial keeps a peer lesson out of recall and crew until a local pass and explicit adoption',async t=>{
 const f=await fixture(t)
 const first=await f.trial()
 assert.equal(first.status,'trial')
 assert.equal(first.proof.level,'untried')
 assert.deepEqual(first.proof.groups,[])
 const approve=row=>f.call('learning/approve',{...ref(row),lesson:row.lesson,assertions:[],confirmed:true})
 await assert.rejects(approve(first),/试用|通过/)
 f.effect('carol');f.effect('dave')
 await assert.rejects(f.call('learning/use',ref(first)),/审核/)
 assert.deepEqual(await f.candidates(),[])
 await f.measure('private numbers')
 const measured=await f.current()
 assert.equal(measured.status,'trial')
 assert.deepEqual(measured.proof.groups,[{source:'manual',batches:1,samples:2,before:1,after:2,net:1}])
 assert.deepEqual((await f.call('learning/recall',{query:goal})).matches,[])
 assert.equal((await f.call('learning/state',{query:goal})).pending,1)
 assert.equal((await f.call('learning/approve',{...ref(measured),lesson,assertions:[],confirmed:true})).row.status,'approved')
 assert.equal((await f.candidate()).eligible,true)
 f.extra=[{...f.card,delivery:undefined,id:'9'.repeat(32),author:'john',fingerprint:hash(['john',f.card.source,lesson])}]
 const items=await f.discover(goal)
 assert.equal(items[0].author,'alice')
 assert.equal(items[0].local.net,1)
 assert.doesNotMatch(JSON.stringify(f.sent),/private numbers|travel|\/effect/)
})
test('negative trial can be reported then retracted after exit without deleting local evidence or exposing samples',async t=>{
 const f=await fixture(t)
 await f.trial()
 await f.measure('private trade',['bad','3'])
 const failed=await f.current()
 assert.equal(failed.status,'paused')
 assert.equal(failed.proof.groups[0].net,-1)
 await assert.rejects(f.call('learning/approve',{...ref(failed),lesson,assertions:[],confirmed:true}),/试用|通过/)
 const batch=failed.batches[0].id,connection=f.conn.connection
 const reported=(await f.call('learning/report',{...ref(failed),connection,batch,confirmed:true})).row
 const off=(await f.call('learning/dismiss',ref(reported))).row
 assert.deepEqual(await f.discover(goal),[])
 assert.equal((await f.discover(''))[0].status,'dismissed')
 const params={...ref(off),batch,connection}
 await assert.rejects(f.call('learning/retract',params),/确认/)
 await assert.rejects(f.call('learning/retract',{...params,confirmed:true,connection:'stale'}),/账号|连接/)
 await assert.rejects(f.call('ain/retract',{id:f.card.id,connection,confirmed:true,evidence:hash('secret')}))
 assert.equal(f.sent.some(([path])=>path.includes('/effect/')),false)
 const done=(await f.call('learning/retract',{...params,confirmed:true})).row
 assert.equal(done.status,'dismissed')
 assert.equal(done.proof.groups[0].net,-1)
 assert.ok(done.batches[0].retracted)
 assert.equal(f.events.at(-1).detail.evidence,f.events.at(-2).detail.evidence)
 assert.doesNotMatch(JSON.stringify(f.sent),/private trade/)
 assert.doesNotMatch(JSON.stringify(done),new RegExp(f.events.at(-1).detail.evidence))
})
test('automatic trial measures the same inputs and keeps manual and model effectiveness separate',async t=>{
 const f=await fixture(t,{engineCatalog:async()=>[{id:'ollama',available:true,detail:'fixture'}],
   worker:async({prompt})=>prompt.includes('control')?'6':prompt.includes(lesson.method)?'12':'3'})
 await f.trial()
 await f.measure('private totals')
 const row=await f.current()
 const p=await f.call('learning/autoPreview',{...ref(row),engine:'ollama',samples:[
   {sample:'new control',expected:'6'},{sample:'new challenge',expected:'12'}]})
 const {run}=await f.call('learning/autoStart',{...ref(row),ticket:p.ticket,confirmed:true})
 for(let i=0;i<50;i++){
   const r=await f.call('learning/autoStatus',{id:row.id,run})
   if(r.row.auto.state!=='running')break
   await new Promise(resolve=>setTimeout(resolve,10))
 }
 const result=await f.current()
 assert.equal(result.proof.level,'split')
 assert.equal(result.status,'trial')
 assert.equal(result.proof.groups.length,2)
 assert.equal(result.proof.groups[0].model,'fixture')
 assert.equal(result.proof.groups[0].net,1)
 assert.equal(result.proof.groups[1].source,'manual')
 assert.deepEqual(await f.candidates(),[])
})
