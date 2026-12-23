import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {createHubServer,openHub} from '../team-hub.mjs'
import {createApp} from '../server.mjs'

function home(t){
 const path=mkdtempSync(join(tmpdir(),'tandem-invited-'))
 t.cleanupDir=()=>rmSync(path,{recursive:true,force:true,maxRetries:5})
 return path
}
const request=(url,path,b,token,origin=url)=>fetch(url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(b)})
const denied=(fn,code)=>assert.throws(fn,e=>e.status===code)
function setup(t){
 const dir=home(t),hub=openHub(dir)
 t.after(()=>hub.close())
 const owner=hub.dispatch('create',{display:'管理人',name:'保密组名'}).token
 const run=(action,b)=>hub.dispatch(action,b,owner)
 const task=run('task',{title:'内部标题',body:'不共享的旧稿'}).id
 const ref={task,base:1,epoch:1}
 const data={...ref,title:'访谈',text:'周五下午',confirmed:true,hours:1,mode:'comment'}
 return {dir,hub,run,owner,ref,data}
}
test('a guest reads only the confirmed excerpt, can reply once and is never a member',async t=>{
 const {dir,run,owner,ref,data}=setup(t)
 const s=createHubServer({dir,admin:'internal'})
 s.listen(0,'127.0.0.1');await once(s,'listening')
 t.after(async()=>{s.close();s.closeAllConnections();await once(s,'close');t.cleanupDir()})
 const url='http://127.0.0.1:'+s.address().port
 const page=await fetch(url+'/guest/')
 assert.equal(page.status,200)
 assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/)
 assert.equal((await page.text()).includes('tandem-key'),false)
 const {code,id}=run('guestinvite',data)
 const send=(op,b={},key=code,origin=url)=>request(url,'/guest/'+op,b,key,origin)
 assert.equal((await send('claim',{},code,'https://wrong.invalid')).status,403)
 assert.equal((await send('read',{},owner)).status,403)
 const response=await send('claim',{display:'发言者'})
 assert.equal(response.status,200)
 const {token}=await response.json()
 assert.equal((await send('claim',{display:'二次打开'})).status,403)
 assert.equal((await send('read')).status,403)
 const snapshot=await (await send('read',{},token)).json()
 assert.equal(snapshot.title,data.title)
 assert.equal(snapshot.text,data.text)
 for(const privateValue of ['内部标题','不共享的旧稿','管理人','保密组名',ref.task,owner,token])assert.ok(!JSON.stringify(snapshot).includes(privateValue))
 assert.equal((await send('state',{},token)).status,404)
 assert.equal((await request(url,'/v1/state',{},token)).status,403)
 const feedback={note:'请补结束时间',decision:'revise',display:'伪装'}
 assert.equal((await send('reply',feedback,token)).status,200)
 assert.equal((await send('reply',feedback,token)).status,409)
 const record=run('guestlist',ref).items[0]
 assert.equal(record.display,'发言者');assert.equal(record.note,feedback.note)
 assert.equal(run('state').members.length,1)
 assert.equal(run('state').tasks[0].body,'不共享的旧稿')
 assert.equal(run('state').tasks[0].guestReplies,1)
 run('guestclose',{...ref,id})
 assert.equal((await send('read',{},token)).status,403)
 assert.equal(run('guestlist',ref).items[0].note,feedback.note)
 for(const secret of [code,token])assert.equal(readFileSync(join(dir,'team-hub.sqlite')).includes(secret),false)
})
test('restrictions, new proposals, timeouts and removal independently withdraw access',t=>{
 const {hub,run,ref,data}=setup(t)
 t.after(t.cleanupDir)
 const call=hub.dispatch
 const other=call('join',{code:run('invite',{role:'editor'}).code,display:'同事'})
 denied(()=>call('guestinvite',data,other.token),403)
 denied(()=>run('guestinvite',{...data,confirmed:false}),400)
 denied(()=>run('guestinvite',{...data,hours:0}),400)
 denied(()=>run('guestinvite',{...data,epoch:2}),409)
 const reader=run('guestinvite',{...data,mode:'read'})
 const session=call('guestclaim',{display:'旁观者'},reader.code)
 denied(()=>call('guestreply',{note:'test',decision:'ok'},session.token),403)
 denied(()=>call('state',{},session.token),401)
 run('access',{...ref,audience:[]})
 denied(()=>call('guestread',{},session.token),403)
 const task=call('task',{title:'文档',body:'初稿',assignee:other.member.id},other.token).id
 const create=()=>call('guestinvite',{...data,task},other.token)
 const before=create()
 call('propose',{...ref,task,text:'二稿'},other.token)
 denied(()=>call('guestclaim',{display:'外部'},before.code),403)
 denied(()=>create(),409)
 const proposal=run('state').tasks.find(row=>row.id===task).proposals[0].id
 const next=()=>call('guestinvite',{...data,task,proposal},other.token)
 const latest=next()
 run('revoke',{member:other.member.id})
 denied(()=>call('guestclaim',{display:'外部'},latest.code),403)
 const limited=run('guestinvite',{...data,epoch:2})
 t.mock.timers.enable({apis:['Date'],now:Date.now()})
 t.mock.timers.tick(3600001)
 denied(()=>call('guestclaim',{display:'外部'},limited.code),403)
})
test('desktop guest page runs on a separate loopback origin without desktop or project APIs',async t=>{
 const dir=home(t),app=await createApp({dir})
 t.after(()=>{app.close();t.cleanupDir()})
 const project=app.db.list()[0].id
 const run=(action,b)=>app.api('team/'+action,{project,...b})
 await run('create',{name:'研究组',display:'主人'})
 const {id}=await run('task',{title:'问卷',body:'甲'})
 const result=await run('guestinvite',{task:id,base:1,epoch:1,title:'访谈',text:'乙',hours:1,mode:'comment',confirmed:true})
 const link=new URL(result.url)
 assert.notEqual(link.origin,app.address)
 assert.equal(link.hostname,'127.0.0.1')
 assert.equal(link.pathname,'/guest/')
 assert.equal(link.search,'')
 assert.match(link.hash,/^#[a-f0-9]{48}$/)
 assert.equal((await fetch(link)).status,200)
 assert.equal((await fetch(link.origin+'/')).status,404)
 assert.equal((await request(link.origin,'/v1/state',{},'ignored')).status,404)
 assert.equal((await fetch(app.address+'/guest/')).status,404)
 assert.equal((await request(link.origin,'/guest/claim',{display:'客人'},link.hash.slice(1))).status,200)
})
test('independent hub restarts preserve guest sessions, embedded startup and shutdown clear guest access without changing rooms or responses',t=>{
 const dir=home(t)
 let hub=openHub(dir)
 const db=new DatabaseSync(join(dir,'team-hub.sqlite'),{readOnly:true})
 t.after(()=>{db.close();hub.close();t.cleanupDir()})
 const owner=hub.dispatch('create',{display:'管理人',name:'样例团队'}).token
 const run=(action,b)=>hub.dispatch(action,b,owner)
 const task=run('task',{title:'标题',body:'内稿'}).id
 const data={task,base:1,epoch:1,title:'访谈',text:'节选',confirmed:true,hours:1,mode:'comment'}
 const invite=run('guestinvite',data)
 const {token}=hub.dispatch('guestclaim',{display:'同事'},run('guestinvite',data).code)
 hub.dispatch('guestreply',{note:'保留建议',decision:'ok'},token)
 const rooms=()=>db.prepare('SELECT data FROM rooms ORDER BY id').all()
 const stored=rooms()
 hub.close();hub=openHub(dir)
 assert.equal(hub.dispatch('guestread',{},token).note,'保留建议')
 assert.equal(run('guestlist',data).items.length,2)
 hub.close();hub=openHub(dir,{ephemeralGuests:true})
 denied(()=>hub.dispatch('guestclaim',{display:'同事'},invite.code),403)
 denied(()=>hub.dispatch('guestread',{},token),403)
 assert.equal(run('guestlist',data).items.find(r=>r.note)?.note,'保留建议')
 assert.ok(run('guestlist',data).items.every(r=>r.status==='closed'))
 const fresh=run('guestinvite',data)
 assert.ok(fresh.code)
 hub.close();hub=openHub(dir)
 denied(()=>hub.dispatch('guestclaim',{display:'同事'},fresh.code),403)
 assert.equal(db.prepare("SELECT count(*) n FROM guest_reviews WHERE digest IS NOT NULL OR body<>''").get().n,0)
 assert.equal(run('state').tasks[0].guestReplies,1)
 assert.deepEqual(rooms(),stored)
})
test('a room recovers unanswered link slots across tasks after closure, expiry and revision without losing replies',t=>{
 const {run,dir,hub,data,ref}=setup(t)
 const db=new DatabaseSync(join(dir,'team-hub.sqlite'),{readOnly:true})
 t.after(()=>{db.close();t.cleanupDir()})
 t.mock.timers.enable({apis:['Date'],now:Date.now()})
 const makeTask=()=>run('task',{title:'另一个任务',body:'内容'}).id
 const ids=[data.task,...Array.from({length:8},makeTask)]
 const {token}=hub.dispatch('guestclaim',{display:'访客'},run('guestinvite',data).code)
 hub.dispatch('guestreply',{note:'保留',decision:'ok'},token)
 const keys=[]
 for(const task of ids.slice(0,8)){
   for(let i=0;i<50;i++)keys.push(run('guestinvite',{...data,task}))
 }
 assert.throws(()=>run('guestinvite',data),/50/)
 const other={...data,task:ids[8],hours:24}
 assert.throws(()=>run('guestinvite',other),/400/)
 run('guestclose',{...ref,id:keys[0].id})
 run('guestinvite',other)
 assert.throws(()=>run('guestinvite',other),/400/)
 run('access',{...ref,audience:[]})
 assert.equal(db.prepare("SELECT count(*) n FROM guest_reviews WHERE task=? AND (digest IS NOT NULL OR body<>'')").get(data.task).n,0)
 run('guestinvite',other)
 denied(()=>hub.dispatch('guestread',{},token),403)
 t.mock.timers.tick(3600001)
 run('guestinvite',other)
 assert.equal(db.prepare('SELECT count(*) n FROM guest_reviews WHERE digest IS NOT NULL').get().n,3)
 const saved=run('guestlist',ref).items
 assert.equal(saved.length,1)
 assert.equal(saved[0].note,'保留')
})
test('comment links reserve space for future replies at both history limits while read-only links remain available',t=>{
 const {run,dir,hub,data,ref}=setup(t)
 const db=new DatabaseSync(join(dir,'team-hub.sqlite'))
 t.after(()=>{db.close();t.cleanupDir()})
 const {token}=hub.dispatch('guestclaim',{display:'访客'},run('guestinvite',data).code)
 hub.dispatch('guestreply',{note:'已答',decision:'ok'},token)
 const first=run('guestlist',ref).items[0]
 // Fill the archive through fixtures instead of thousands of HTTP round trips.
 const fill=db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<?)
   INSERT INTO guest_reviews(id,room,task,issuer,base,epoch,proposal,mode,title,body,expires,created,display,decision,note,answered,closed)
   SELECT ?||'-'||seq.i,room,?,issuer,base,epoch,proposal,mode,title,'',expires,created,display,decision,note,answered,1
   FROM guest_reviews,seq WHERE id=?`)
 fill.run(198,data.task,data.task,first.id)
 const held=run('guestinvite',data)
 assert.throws(()=>run('guestinvite',data),/200/)
 run('guestinvite',{...data,mode:'read'})
 run('guestclose',{...ref,id:held.id})
 const last=run('guestinvite',data)
 const v=hub.dispatch('guestclaim',{display:'第二位'},last.code)
 hub.dispatch('guestreply',{note:'最后一份',decision:'revise'},v.token)
 assert.equal(run('state').tasks[0].guestReplies,200)
 for(let i=0;i<9;i++){
   const task=run('task',{title:'归档任务',body:'材料'}).id
   fill.run(200,task,task,first.id)
 }
 const task=run('task',{title:'新任务',body:'材料'}).id
 assert.throws(()=>run('guestinvite',{...data,task}),/2000/)
 assert.ok(run('guestinvite',{...data,task,mode:'read'}).code)
 assert.equal(run('guestlist',data).items.filter(r=>r.note).length,200)
})
