import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createApp} from '../server.mjs'
import {setTimeout as wait} from 'node:timers/promises'
async function instance(t,extra={}) {
 const dir=await mkdtemp(join(tmpdir(),'tandem-duty-'))
 let app=await createApp({dir,...extra})
 t.after(async()=>{app.close();await rm(dir,{recursive:true,force:true,maxRetries:5})})
 const project=app.db.list()[0].id
 return {
  project,get app(){return app},get db(){return app.db.read(project)},
  local:async()=>JSON.parse(await readFile(join(dir,'local.json'),'utf8')),
  restart:async()=>{app.close();app=await createApp({dir,...extra})},
  call:(a,b={})=>app.api(a,{project,...b}),
  async worker(key,a,b={}){
    const r=await fetch(app.address+'/api/'+a,{method:'POST',headers:{'content-type':'application/json','x-tandem':key},body:JSON.stringify(b)})
    const data=await r.json()
    if(!r.ok)throw Error(data.error)
    return data
  }
 }
}
const config=(creator,extra={})=>({approved:true,creators:[creator],capabilities:['writing'],mode:'team',
    engine:'external',peer:'external',judge:'external',limit:1,minutes:30,open:true,deliver:true,...extra})
async function room(t,extra={}){
 const owner=await instance(t),editor=await instance(t,extra)
 const created=await owner.call('team/create',{name:'研究室',display:'发起人'})
 const invite=await owner.call('team/invite',{role:'editor'})
 const joined=await editor.call('team/join',{...invite,display:'协作者'})
 return {owner,editor,creator:created.member.id,member:joined.member.id}
}
const task=(c,fields={})=>c.call('team/task',{title:'文案校对',body:'核对星期三的安排',automation:true,capability:'writing',...fields})
async function grant(c,role){
 const {token}=await c.call('agent/issue',{name:'编辑',role,minutes:60})
 return token
}
test('worker keys restrict the project and stage, expire on revocation, and cannot operate the host',async t=>{
 const c=await instance(t)
 const other=(await c.call('add',{name:'隐私'})).project
 for(const project of [c.project,other])await c.call('run',{project,goal:'独立工作',mode:'team',engine:'external',peer:'external'})
 const first=await grant(c,'primary'),second=await grant(c,'peer')
 const [row]= (await c.worker(first,'inbox')).tasks
 const all=(await c.worker((await c.local()).pickup,'inbox')).tasks
 assert.equal(all.length,4)
 assert.equal((await c.worker(first,'inbox')).tasks.length,1)
 assert.equal(row.project,c.project)
 await assert.rejects(c.worker(second,'take',row))
 await assert.rejects(c.worker(first,'submit',{...all.find(v=>v.project===other),text:'不允许'}))
 await assert.rejects(c.worker(first,'agent/issue',{project:c.project}))
 const list=await c.call('agent/list')
 assert.ok(!JSON.stringify(list).includes(first))
 assert.ok(!JSON.stringify(await c.call('backup')).includes(first))
 assert.match((await c.worker(first,'take',row)).prompt,/独立工作/)
 for(const g of list.grants)await c.call('agent/revoke',{id:g.id})
 await assert.rejects(c.worker(first,'submit',{...row,text:'不允许'}))
})
test('automated pickup and two independent roles deliver only the final reviewed answer; owner still decides',async t=>{
 const {owner,editor:c,creator,member}=await room(t)
 const {id}=await task(owner)
 await task(owner,{capability:'research',title:'不匹配'})
 await task(owner,{title:'没授权',automation:false})
 await c.call('entry',{entry:{title:'私人',text:'personal-only-memo',kind:'memory'}})
 assert.equal(c.db.jobs.length,0)
 const a=await grant(c,'primary'),b=await grant(c,'peer'),j=await grant(c,'judge')
 await assert.rejects(c.call('duty/start',config(creator,{approved:false})))
 await c.call('duty/start',config(creator))
 await Promise.all([c.call('duty/check'),c.call('duty/check')])
 const state=async()=>(await owner.call('team/state')).tasks.find(t=>t.id===id)
 assert.equal((await state()).assignee,member)
 assert.equal(c.db.jobs.length,1)
 assert.equal((await c.worker((await c.local()).pickup,'inbox')).tasks.length,0)
 async function run(key,text){
   const list=(await c.worker(key,'inbox')).tasks
   assert.equal(list.length,1)
   const [row]=list
   const {prompt}=await c.worker(key,'take',row)
   assert.ok(!prompt.includes('personal-only-memo'))
   await c.worker(key,'submit',{...row,text})
   return prompt
 }
 await run(a,'路径甲')
 assert.equal((await c.worker(j,'inbox')).tasks.length,0)
 assert.ok(!(await run(b,'路径乙')).includes('路径甲'))
 const prompt=await run(j,'确认周三')
 assert.ok(prompt.includes('路径甲')&&prompt.includes('路径乙'))
 await c.call('duty/check')
 const pending=await state()
 assert.equal(pending.status,'review')
 assert.equal(pending.proposals.length,1)
 assert.equal(pending.proposals[0].text,'确认周三')
 assert.equal(pending.body,'核对星期三的安排')
 await owner.call('team/reject',{task:id,proposal:pending.proposals[0].id,base:1,epoch:pending.epoch,reason:'增加时区'})
 await c.call('duty/check')
 assert.equal(c.db.jobs.length,1)
 await c.call('duty/start',config(creator,{mode:'solo'}))
 await c.call('duty/check')
 assert.match(await run(a,'北京时间周三'),/增加时区/)
 await c.call('duty/check')
 const final=await state()
 assert.equal(final.proposals.at(-1).text,'北京时间周三')
 await owner.call('team/accept',{task:id,base:1,epoch:final.epoch,proposal:final.proposals.at(-1).id})
 assert.equal((await state()).rev,2)
 const outcome=await owner.call('learning/state',{query:'文案'})
 assert.ok(outcome.rows.length>0)
 const row=outcome.rows[0]
 assert.match(row.lesson.method,/北京时间周三/)
 const method='日期和时间需要写出时区，再核对星期与日历。'
 await owner.call('learning/approve',{id:row.id,rev:row.rev,confirmed:true,lesson:{...row.lesson,method},assertions:[]})
 const another=await task(owner,{assignee:creator})
 const token=await grant(owner,'primary')
 await owner.call('duty/start',config(creator,{mode:'solo',deliver:false,useLocal:true}))
 const [next]=(await owner.worker(token,'inbox')).tasks
 assert.ok((await owner.worker(token,'take',next)).prompt.includes(method))
 await owner.worker(token,'submit',{...next,text:'北京时间星期三'})
 const finished=await owner.call('duty/check')
 assert.equal(finished.history[0].delivery,'draft')
 assert.equal(finished.history[0].methods,1)
 assert.equal((await owner.call('team/state')).tasks.find(t=>t.id===another.id).proposals.length,0)
})
test('a changed assignment invalidates late work and explicit pause and restart never resume execution',async t=>{
 const {owner,editor:c,creator,member}=await room(t)
 const {id}=await task(owner,{assignee:member})
 const agent=await grant(c,'primary')
 await c.call('duty/start',config(creator,{mode:'solo',open:false,limit:3}))
 await c.call('duty/check')
 const [row]=(await c.worker(agent,'inbox')).tasks
 await owner.call('team/assign',{task:id,assignee:'',base:1})
 await owner.call('team/assign',{task:id,assignee:member,base:1})
 await assert.rejects(c.worker(agent,'submit',{...row,text:'过期结论'}))
 await c.call('duty/stop')
 assert.equal(c.db.jobs[0].state,'stopped')
 await c.restart()
 assert.equal((await c.call('duty/status')).active,false)
 await assert.rejects(c.worker(agent,'inbox'))
 assert.equal((await owner.call('team/state')).tasks[0].proposals.length,0)
})
test('no empty trust list, accidental external service, or indefinite automation',async t=>{
 const {owner,editor:c,creator}=await room(t)
 await task(owner)
 for(const edit of [{limit:0},{minutes:99999},{engine:'t3'},{creators:[]},{creators:['unknown']},{mode:'framework'},{limit:50},{capabilities:[]}]){
   await assert.rejects(c.call('duty/start',config(creator,edit)))
 }
 await wait(30)
 assert.equal(c.db.jobs.length,0)
})
test('restricted provenance survives mixing materials, quote and follow-up, legacy pickup and unrelated worker stay blind',async t=>{
 const {owner,editor:c,member}=await room(t)
 const ids=[]
 for(const title of ['受限项目甲','受限项目乙']){
   const {id}=await task(owner,{assignee:member,title,audience:[member]})
   const {id:doc}=await c.call('team/attach',{task:id,base:1})
   ids.push({task:id,doc})
 }
 const req={mode:'solo',engine:'external',goal:'复核'}
 const legacy=(await c.local()).pickup
 const only=await c.call('agent/issue',{role:'primary',name:'只接甲',minutes:20,task:ids[0].task})
 const general=await grant(c,'primary')
 const post=async body=>c.call('run',{...req,...body})
 const rows=async key=>(await c.worker(key,'inbox')).tasks
 const mixed=(await post({docs:ids.map(x=>x.doc)})).id
 assert.equal((await rows(legacy)).length,0)
 assert.equal((await rows(only.token)).length,0)
 const [first]=await rows(general)
 await c.worker(general,'submit',{...first,text:'合并后内容'})
 await post({previous:mixed})
 await post({docRef:{job:mixed,rev:0}})
 await post({docs:[ids[0].doc]})
 assert.equal((await rows(only.token)).length,1)
 assert.equal((await rows(legacy)).length,0)
 assert.equal((await rows(general)).length,3)
 await owner.call('team/revoke',{member})
 assert.equal((await rows(general)).length,0)
 await assert.rejects(c.call('run',{...req,previous:mixed}))
})
test('stop invalidates a start still waiting for the engine catalog',async t=>{
 const gate=Promise.withResolvers()
 const {owner,editor:c,creator}=await room(t,{engineCatalog:()=>gate.promise})
 await task(owner)
 const pending=c.call('duty/start',config(creator))
 await c.call('duty/stop')
 gate.resolve([])
 await assert.rejects(pending)
 assert.equal((await c.call('duty/status')).active,false)
 assert.equal(c.db.jobs.length,0)
 assert.equal((await owner.call('team/state')).tasks[0].status,'open')
})
test('a cancelled team step is omitted even when take and inbox already started',async t=>{
 const {owner,editor:c,member}=await room(t)
 const {id}=await task(owner,{assignee:member,audience:[member]})
 const {id:doc}=await c.call('team/attach',{task:id,base:1})
 const {id:job}=await c.call('run',{goal:'校稿',mode:'solo',engine:'external',docs:[doc]})
 const [row]=(await c.call('inbox')).tasks
 const pending=c.call('take',row),listed=c.call('inbox')
 await c.call('stop',{job})
 await assert.rejects(pending)
 assert.equal((await listed).tasks.length,0)
})
test('applied team revisions and derived project memories retain the original audience',async t=>{
 const {owner:c,editor,member}=await room(t)
 const req={goal:'复核',mode:'solo',engine:'external'}
 const {id:job}=await c.call('run',req)
 await c.call('submit',{...(await c.call('inbox')).tasks[0],text:'个人原稿'})
 const {id}=await task(c,{source:{job,rev:0},assignee:member,audience:[member]})
 const ref={task:id,base:1}
 await editor.call('team/propose',{...ref,text:'内部终稿'})
 const [pending]=(await c.call('team/state')).tasks
 await c.call('team/accept',{...ref,proposal:pending.proposals[0].id})
 await c.call('team/apply',{...ref,base:2})
 const a=await c.call('run',{...req,docRef:{job,rev:1}})
 const legacy=(await c.local()).pickup
 assert.equal((await c.worker(legacy,'inbox')).tasks.length,0)
 const [row]=(await c.call('inbox')).tasks
 assert.match((await c.call('take',row)).prompt,/内部终稿/)
 await c.call('submit',{...row,text:'核实完成'})
 await c.call('review',{job:a.id,remember:true,note:'受限资料衍生的规则',accepted:true})
 await c.call('run',req)
 assert.equal((await c.worker(legacy,'inbox')).tasks.length,0)
 assert.equal((await c.call('inbox')).tasks.length,1)
 assert.ok(!JSON.stringify(await c.call('backup')).includes(pending.id))
})
test('a long rejected proposal keeps the full brief and reason and excerpts optional material within budget',async t=>{
 const {owner,editor:c,member,creator}=await room(t)
 const body='稿'.repeat(57950)+'正文末尾'
 const {id}=await task(owner,{assignee:member,body})
 const ref={task:id,base:1}
 await c.call('team/propose',{...ref,text:'上轮开头'+'稿'.repeat(36000)})
 const [pending]=(await owner.call('team/state')).tasks
 await owner.call('team/reject',{...ref,proposal:pending.proposals[0].id,reason:'改'.repeat(3900)+'保留日期'})
 const result=await c.call('duty/start',config(creator,{mode:'solo'}))
 assert.equal(result.active,true)
 const [row]=(await c.call('inbox')).tasks
 const {prompt}=await c.call('take',row)
 assert.ok(prompt.includes(body)&&prompt.includes('上轮开头')&&prompt.includes('保留日期')&&prompt.includes('节选'))
 assert.ok(!prompt.includes('结尾附'))
})
test('two staged model adapters and a judge run autonomously within scope and do not touch unrelated memory',async t=>{
 const seen=[]
 const {owner,editor:c,creator}=await room(t,{
   engineCatalog:async()=>[{id:'ollama',available:true,label:'test'}],
   worker:async({prompt,signal})=>{
     assert.equal(signal.aborted,false)
     seen.push(prompt)
     return prompt.includes('# 意见 A')?'逐项复核后的交付稿':prompt.includes('反例')?'独立反例':'初稿'
   }
 })
 await task(owner)
 await c.call('entry',{entry:{kind:'memory',title:'私人',text:'never send this'}})
 const outcome=await c.call('duty/start',config(creator,{engine:'ollama',peer:'ollama',judge:'ollama'}))
 for(let i=0;i<50&&c.db.jobs[0]?.state!=='done';i++)await wait(15)
 assert.equal(outcome.used,1)
 assert.equal(seen.length,3)
 assert.ok(seen.every(x=>!x.includes('never send this')))
 assert.ok(!seen[1].includes('# 意见 A'))
 const status=await c.call('duty/check')
 assert.equal(status.active,false)
 const [pending]=(await owner.call('team/state')).tasks
 assert.equal(pending.proposals[0].text,'逐项复核后的交付稿')
 assert.equal(pending.rev,1)
})
