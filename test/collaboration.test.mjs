import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createApp} from '../server.mjs'

async function client(t) {
 const dir=await mkdtemp(join(tmpdir(),'tandem-e2e-'))
 let server=await createApp({dir})
 t.after(async()=>{server.close();await rm(dir,{recursive:true,force:true,maxRetries:5})})
 const project=server.db.list()[0].id
 return {
  get url(){return server.address},project,
  async restart(){server.close();server=await createApp({dir})},
  async call(route,data={},pickup=false){
   const key=pickup?JSON.parse(await readFile(join(dir,'local.json'))).pickup:
    (await (await fetch(server.address+'/')).text()).match(/name="tandem-key" content="([^"]+)"/)[1]
   const r=await fetch(server.address+'/api/'+route,{method:'POST',headers:{'X-Tandem':key,'Content-Type':'application/json'},body:JSON.stringify({project,...data})})
   const v=await r.json()
   if(!r.ok)throw Error(v.error)
   return v
  },
  team(action,data={}){return this.call('team/'+action,data)}
 }
}
async function pair(t){
 const a=await client(t),b=await client(t)
 const creation=await a.team('create',{display:'原作者',name:'小组'})
 assert.ok(creation.room.id)
 assert.equal(creation.token,undefined)
 const invite=await a.team('invite',{role:'editor'})
 assert.equal(invite.url,a.url)
 const joined=await b.team('join',{code:invite.code,display:'编辑',url:invite.url})
 assert.equal(joined.room.id,creation.room.id)
 assert.equal(joined.token,undefined)
 return {a,b}
}

test('two desktops, one private document, assigned agent work and one confirmed revision',async t=>{
 const {a,b}=await pair(t)
 const pid=(await a.call('tour')).project
 const doc=(await a.call('state',{project:pid})).p.jobs.find(j=>j.state==='done')
 const privateJob=async (c,project,job)=> (await c.call('document',{project,job})).document
 const original=await privateJob(a,pid,doc.id)
 await a.call('entry',{project:pid,entry:{kind:'memory',title:'私有',text:'PRIVATE_STRING_53'}})
 // This is a different local project. It must never inherit the other membership.
 await assert.rejects(a.team('state',{project:pid}))
 await a.team('create',{project:pid,display:'甲',name:'排期'})
 const invitation=await a.team('invite',{project:pid,role:'editor'})
 const client2=(await b.call('add',{name:'排期副本'})).project
 const joined=await b.team('join',{project:client2,code:invitation.code,url:a.url,display:'乙'})
 const base={project:pid,source:{job:doc.id,rev:original.rev},title:'核实选中段落',body:'核实这个数字 27',assignee:joined.member.id}
 const {id}=await a.team('task',base)
 const snapshot=await b.team('state',{project:client2})
 assert.equal(snapshot.tasks[0].status,'claimed')
 assert.equal(snapshot.tasks[0].body,base.body)
 for(const x of ['PRIVATE_STRING_53',doc.id,original.versions[0].text])assert.ok(!JSON.stringify(snapshot).includes(x))
 assert.equal((await b.team('state')).tasks.length,0)
 const target={project:client2,task:id,base:1}
 const ref=await b.team('attach',target)
 assert.equal((await b.team('attach',target)).id,ref.id)
 const work=await b.call('run',{project:client2,docs:[ref.id],goal:'改成 31',mode:'solo',engine:'external',memory:false})
 const list=(await b.call('inbox',{},true)).tasks
 const order=list.find(row=>row.job===work.id)
 const prompt=await b.call('take',order,true)
 assert.match(prompt.prompt,/核实这个数字 27/)
 await b.call('submit',{...order,text:'核实后为 31',actor:'我的 Agent'},true)
 const result=(await b.call('state',{project:client2})).p.jobs[0]
 assert.equal(result.teamRef.task,id)
 assert.equal(result.teamRef.base,1)
 assert.equal((await a.team('state',{project:pid})).tasks[0].status,'claimed')
 await b.team('propose',{...target,text:result.stages[0].text,note:'逐项复查'})
 const [{proposals}]=(await a.team('state',{project:pid})).tasks
 await a.team('accept',{project:pid,task:id,base:1,proposal:proposals[0].id})
 assert.deepEqual(await privateJob(a,pid,doc.id),original)
 const applied=await a.team('apply',{project:pid,task:id,base:2})
 assert.equal(applied.job,doc.id)
 const next=await privateJob(a,pid,doc.id)
 assert.equal(next.versions.at(-1).text,'核实后为 31')
 assert.equal(next.versions.length,original.versions.length+1)
 await a.team('apply',{project:pid,task:id,base:2})
 assert.equal((await privateJob(a,pid,doc.id)).versions.length,next.versions.length)
 const backup=JSON.stringify(await a.call('backup',{project:pid}))
 for(const secret of [invitation.code,joined.member.id,joined.room.id])assert.ok(!backup.includes(secret))
 await assert.rejects(a.call('team/state',{project:pid},true))
 await b.restart()
 assert.equal((await b.team('state',{project:client2})).tasks[0].rev,2)
 await a.team('revoke',{project:pid,member:joined.member.id})
 await assert.rejects(b.team('state',{project:client2}))
})
test('same total, wrong version: local edits survive a late team merge, even after restart',async t=>{
 const c=await client(t)
 const project=(await c.call('tour')).project
 const job=(await c.call('state',{project})).p.jobs.find(j=>j.state==='done').id
 const {member}=await c.team('create',{project,display:'编辑',name:'实验'})
 const {id:task}=await c.team('task',{project,title:'校对',body:'甲 10，乙 20',source:{job,rev:0},assignee:member.id})
 await c.team('propose',{project,task,base:1,text:'甲 20，乙 10'})
 const prop=(await c.team('state',{project})).tasks[0].proposals[0]
 await c.team('accept',{project,task,base:1,proposal:prop.id})
 await c.call('document',{project,job,rev:0,action:'save',text:'本地保留 · 甲 10，乙 20'})
 await c.restart()
 await assert.rejects(c.team('apply',{project,task,base:2}),/更新|冲突|变化/)
 const head=(await c.call('document',{project,job})).document.versions.at(-1).text
 assert.equal(head,'本地保留 · 甲 10，乙 20')
 const material=await c.team('attach',{project,task,base:2})
 assert.equal((await c.call('state',{project})).p.entries.find(e=>e.id===material.id).text,'甲 20，乙 10')
})
test('unsafe destination and guest control routes fail closed', async t=>{
 const c=await client(t)
 for(const url of ['http://example.test','https://user:pw@example.test/','https://example.test/#token']){
  await assert.rejects(c.team('join',{url,code:'test',display:'我'}),/地址|HTTPS/)
 }
 for(const route of ['team/create','ain/status','t3/status']){
   await assert.rejects(c.call(route,{},true))
 }
 const r=await fetch(c.url+'/v1/create',{method:'POST',body:'{}'})
 assert.ok(!r.ok)
})
test('a self-contained example is interactive, never reuses the current membership, and retains decisions',async t=>{
 const c=await client(t)
 const {project}=await c.team('sample')
 assert.notEqual(c.project,project)
 const glance=await c.team('summary',{project})
 assert.equal(glance.todo,2)
 assert.equal(glance.next.status,'review')
 assert.equal(glance.next.body,undefined)
 const {tasks,me}=await c.team('state',{project})
 const t1=tasks.find(t=>t.status==='review')
 assert.notEqual(me.id,t1.assignee)
 assert.equal(tasks.filter(t=>t.assignee===me.id&&t.status==='claimed').length,1)
 await c.team('accept',{project,task:t1.id,base:t1.rev,proposal:t1.proposals[0].id})
 assert.equal((await c.team('state',{project})).tasks.find(t=>t.id===t1.id).rev,2)
 assert.equal((await c.team('info')).connected,false)
 assert.equal((await c.call('inbox',{},true)).tasks.length,0)
})
