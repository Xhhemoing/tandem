import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {createApp} from '../server.mjs'

const crew={
 planner:'external',reviewer:'external',limit:4,width:2,revise:true,
 pool:[{name:'作家',engine:'external',skills:['writing','research']},
 {name:'调研',engine:'external',skills:['research']},
 {name:'独立审核',engine:'external',skills:['audit','research']}]
}
const brief={goal:'核对春季访谈排期',mode:'crew',memory:false,approved:true,crew}
const plan={steps:[
 {name:'核对名单',skill:'research',task:'核对现有名单及缺口',needs:[]},
 {name:'复算时长',skill:'audit',task:'复核每组时间',needs:[]},
 {name:'起草报告',skill:'writing',task:'附上时间表',needs:[1]},
 {name:'交叉检查',skill:'audit',task:'列出差异',needs:[2,3]}
]}
async function setup(t,extra={}){
 const dir=await mkdtemp(join(tmpdir(),'tandem-crew-'))
 const settings={dir,engineCatalog:async()=>[],...extra}
 let app=await createApp(settings)
 t.after(async()=>{app.close();await rm(dir,{force:true,recursive:true,maxRetries:5})})
 const project=app.db.list()[0].id
 const call=(a,b={})=>app.api(a,{project,...b})
 const rows=async()=>(await call('inbox')).tasks
 const fill=(row,text)=>call('submit',{...row,text:typeof text==='string'?text:JSON.stringify(text)})
 return {dir,project,call,rows,fill,get app(){return app},job:()=>app.db.read(project).jobs[0],
  restart:async()=>{app.close();app=await createApp(settings)},
  async post(token,op,b={}){
    const r=await fetch(app.address+'/api/'+op,{method:'POST',headers:{'x-tandem':token,'content-type':'application/json'},body:JSON.stringify(b)})
    const data=await r.json()
    if(!r.ok)throw Error(data.error)
    return data
  }}
}
test('a coordinator creates a variable DAG, isolates sibling answers, routes to skills and bounds revision',async t=>{
 const {call,rows,fill,job}=await setup(t)
 await call('entry',{entry:{kind:'memory',title:'私人',text:'private unrelated'}})
 await call('run',brief)
 const [lead]=await rows()
 assert.match((await call('take',lead)).prompt,/"steps"/)
 await fill(lead,plan)
 const [a,b]=await rows()
 assert.equal(job().stages.length,6)
 assert.equal(job().stages[1].member,'p1')
 assert.equal(job().stages[2].member,'p2')
 await fill(a,'一号的证据')
 const [stillB,c]=await rows()
 assert.equal(stillB.step,b.step)
 assert.match((await call('take',c)).prompt,/一号的证据/)
 assert.doesNotMatch((await call('take',b)).prompt,/一号的证据|private unrelated/)
 await fill(c,'第一版')
 assert.equal((await rows()).length,1)
 await fill(b,'总时长')
 const [d]=await rows()
 const {prompt}=await call('take',d)
 assert.ok(prompt.includes('总时长')&&prompt.includes('第一版')&&!prompt.includes('一号的证据'))
 await fill(d,'复查确认')
 const [judge]=await rows()
 await fill(judge,{revise:3,reason:'标明时区'})
 const [fix]=await rows()
 assert.match((await call('take',fix)).prompt,/标明时区/)
 await fill(fix,'第二版北京时间')
 const [last]=await rows()
 assert.match((await call('take',last)).prompt,/第二版北京时间/)
 await assert.rejects(fill(last,{revise:3,reason:'继续'}))
 await fill(last,'复核后的排期')
 assert.equal(job().state,'done')
 assert.equal(job().stages.length,8)
 assert.equal(job().stages.at(-1).text,'复核后的排期')
 const backup=await call('backup')
 assert.ok(!backup.jobs[0].crew)
 const copy=(await call('restore',{data:backup})).project
 const copyJob=(await call('state',{project:copy})).p.jobs[0]
 assert.equal(copyJob.stages.at(-1).text,'复核后的排期')
 assert.equal(copyJob.stages.length,8)
 assert.equal(copyJob.imported,true)
 await assert.rejects(call('retry',{project:copy,job:copyJob.id}))
})
test('no plan can add engines, roles, dependencies on the future, unbounded work, or unapproved inputs',async t=>{
 const {call,rows,fill,job}=await setup(t)
 for(const opts of [{approved:false},{web:true},{crew:{...crew,width:8}},{crew:{...crew,planner:'t3'}},{crew:{...crew,reviewer:'fake'}},{crew:{...crew,pool:[]}}]){
   await assert.rejects(call('run',{...brief,...opts}))
 }
 await call('run',brief)
 const [lead]=await rows()
 const step=plan.steps[0]
 for(const bad of [{steps:[]},{steps:[step,step,step,step,step]}, {steps:[{...step,needs:[1]}]}, {steps:[{...step,skill:'code'}]}, {steps:[{...step,engine:'codex'}]},'plan goes here']){
   await assert.rejects(fill(lead,bad))
   assert.equal(job().stages.length,1)
 }
 await fill(lead,{steps:[step]})
 assert.equal(job().stages.length,3)
 await assert.rejects(fill(lead,plan))
})
test('only a job and member bound grant can act, rerouting invalidates the first attempt, restart freezes the graph',async t=>{
 const c=await setup(t)
 const {id:job}=await c.call('run',brief)
 const {pickup}=JSON.parse(await readFile(join(c.dir,'local.json'),'utf8'))
 const grant=async member=>(await c.call('agent/issue',{role:'crew',job,member,name:'接单人',minutes:10})).token
 const lead=await grant('planner'),first=await grant('p1'),replacement=await grant('p0')
 const old=await c.call('agent/issue',{role:'primary',minutes:60,name:'旧角色'})
 const jobs=async token=>(await c.post(token,'inbox')).tasks
 for(const token of [pickup,old.token,first])assert.equal((await jobs(token)).length,0)
 const [leader]=await jobs(lead)
 await c.post(lead,'submit',{...leader,text:JSON.stringify(plan)})
 const [mine]=await jobs(first)
 assert.equal((await jobs(lead)).length,0)
 assert.equal((await jobs(replacement)).length,0)
 await assert.rejects(c.post(first,'crew/reassign',{...mine,member:'p0'}))
 await c.call('crew/reassign',{...mine,member:'p0',approved:true})
 const [next]=await jobs(replacement)
 assert.equal(next.attempt,2)
 await assert.rejects(c.post(first,'submit',{...mine,text:'迟到'}))
 await assert.rejects(c.post(replacement,'submit',{...mine,text:'迟到'}))
 await c.restart()
 assert.equal((await c.rows()).length,0)
 assert.equal(c.job().state,'stopped')
 await assert.rejects(c.post(replacement,'inbox'))
 await assert.rejects(c.call('retry',{job}))
 await c.call('crew/resume',{job,approved:true})
 assert.ok((await c.rows()).every(row=>row.attempt>=2))
})
test('model planner dynamically dispatches only the permitted engines with a concurrency bound',async t=>{
 let active=0,max=0
 const calls=[]
 const c=await setup(t,{engineCatalog:async()=>['pi','ollama'].map(id=>({id,available:true})),
  worker:async({prompt,engine})=>{
    active++;max=Math.max(active,max);calls.push({prompt,engine})
    await delay(12)
    active--
    return calls.length===1?JSON.stringify(plan):'完成第 '+calls.length+' 步'
  }})
 const cfg={...crew,width:1,planner:'pi',reviewer:'ollama',pool:crew.pool.map((x,i)=>({...x,engine:i===0?'pi':'ollama'}))}
 await c.call('run',{...brief,crew:cfg})
 for(let i=0;i<60&&c.job().state!=='done';i++)await delay(20)
 assert.equal(c.job().state,'done')
 assert.equal(max,1)
 assert.deepEqual(calls.map(x=>x.engine),['pi','ollama','ollama','pi','ollama','ollama'])
})
test('autonomous shift invokes a planner, work pool and judge and submits only the final text for human approval',async t=>{
 const seen=[]
 const c=await setup(t,{engineCatalog:async()=>['pi','ollama','claude'].map(id=>({id,available:true})),
   worker:async({prompt,engine})=>{
     seen.push(engine)
     if(seen.length===1)return JSON.stringify({steps:plan.steps.slice(0,2)})
     return engine==='claude'?'完成三小时排期':'内部核对'
   }})
 const {member}=await c.call('team/create',{name:'访谈',display:'甲'})
 await c.call('team/task',{title:'排期',body:'核实用时',assignee:member.id,capability:'writing',automation:true})
 const config={approved:true,creators:[member.id],capabilities:['writing'],mode:'crew',engine:'pi',peer:'ollama',judge:'claude',
    open:false,limit:1,minutes:15,deliver:true}
 await c.call('duty/start',config)
 for(let i=0;i<50&&c.job()?.state!=='done';i++)await delay(20)
 await c.call('duty/check')
 assert.deepEqual(seen,['pi','ollama','ollama','claude'])
 const [task]=(await c.call('team/state')).tasks
 assert.equal(task.body,'核实用时')
 assert.equal(task.proposals[0].text,'完成三小时排期')
 assert.equal(task.status,'review')
 assert.equal(c.job().crew.budget,7)
 assert.ok(!JSON.stringify(task).includes('内部核对'))
})
test('a stale member cannot reuse a credential after cancellation and manual restart of a crew',async t=>{
 const c=await setup(t)
 const {id:job}=await c.call('run',brief)
 const {token}=await c.call('agent/issue',{role:'crew',job,member:'planner',name:'乙',minutes:15})
 assert.equal((await c.post(token,'inbox')).tasks.length,1)
 await c.call('stop',{job})
 await c.call('crew/resume',{job,approved:true})
 assert.equal((await c.call('agent/list')).grants.length,0)
 await assert.rejects(c.post(token,'inbox'))
})
test('two automatic runners cannot dispatch the same attempt, even with distinct authorized keys',async t=>{
 const c=await setup(t)
 const {id:job}=await c.call('run',brief)
 const key=async name=>(await c.call('agent/issue',{role:'crew',job,member:'planner',name,minutes:15}))
 const a=await key('主'),b=await key('备')
 const [ref]=await c.rows()
 const get=()=>c.post(a.token,'take',{...ref,reserve:30})
 const result=await Promise.allSettled([get(),get()])
 assert.equal(result.filter(r=>r.status==='fulfilled').length,1)
 const {lease}=result.find(r=>r.status==='fulfilled').value
 assert.equal(typeof lease,'string')
 assert.equal((await c.post(b.token,'inbox')).tasks.length,0)
 await assert.rejects(c.post(b.token,'submit',{...ref,lease,text:JSON.stringify(plan)}))
 await assert.rejects(c.post(a.token,'submit',{...ref,text:JSON.stringify(plan)}))
 await c.call('agent/revoke',{id:a.id})
 const another=await c.post(b.token,'take',{...ref,reserve:30})
 assert.notEqual(lease,another.lease)
 await c.post(b.token,'submit',{...ref,lease:another.lease,text:JSON.stringify(plan)})
 assert.equal(c.job().stages.length,6)
})
test('only a proved continuation under the original live grant can rotate a held attempt',async t=>{
 const c=await setup(t)
 const {id:job}=await c.call('run',brief)
 const issue=name=>c.call('agent/issue',{role:'crew',job,member:'planner',name,minutes:15})
 const a=await issue('甲'),b=await issue('乙')
 const [ref]=await c.rows()
 const continuity='e'.repeat(64)
 const req={...ref,reserve:300,continuation:continuity}
 const {lease}=await c.post(a.token,'take',req)
 await assert.rejects(c.post(a.token,'take',req))
 await assert.rejects(c.post(b.token,'take',{...req,recover:true}))
 await assert.rejects(c.post(a.token,'take',{...req,recover:true,continuation:'a'.repeat(64)}))
 await assert.rejects(c.post(a.token,'take',{...req,recover:true,continuation:undefined}))
 const next=await c.post(a.token,'take',{...req,recover:true})
 assert.notEqual(next.lease,lease)
 await assert.rejects(c.post(a.token,'submit',{...ref,lease,text:JSON.stringify(plan)}))
 await c.call('agent/revoke',{id:a.id})
 await assert.rejects(c.post(a.token,'take',{...req,recover:true}))
 const regular=await c.post(b.token,'take',{...ref,reserve:20})
 await assert.rejects(c.post(b.token,'take',{...req,recover:true}))
 await c.post(b.token,'submit',{...ref,lease:regular.lease,text:JSON.stringify(plan)})
 assert.equal(c.job().stages.length,6)
})
