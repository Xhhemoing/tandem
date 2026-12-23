import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join,resolve,basename,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {dbAt} from '../store.mjs'
import {collaboration} from '../collaboration.mjs'

async function desktop(t){
 const root=resolve(tmpdir()),dir=mkdtempSync(join(root,'tandem-live-c-'))
 const db=dbAt(dir),project=db.add('桌面')
 const hub=collaboration(dir,db,()=>url)
 const http=createServer((req,res)=>hub.serve(req,res))
 http.listen(0,'127.0.0.1')
 await once(http,'listening')
 const url='http://127.0.0.1:'+http.address().port
 t.after(()=>{
   http.close(); http.closeAllConnections(); hub.close();db.close()
   if(dirname(dir)===root&&basename(dir).startsWith('tandem-live-c-'))rmSync(dir,{recursive:true,force:true})
 })
 const call=(action,b)=>hub.api(action,{...b,project})
 call.data=()=>db.read(project)
 return call
}
test('remote client activity, drafts, membership, assigned reviewers, scoped material and epochs',async t=>{
 const owner=await desktop(t),peer=await desktop(t),reviewer=await desktop(t),outside=await desktop(t)
 const {room}=await owner('create',{display:'负责人',name:'专案'})
 async function add(account,display,role='editor'){
   const {member}=await account('join',{display,...await owner('invite',{role})})
   return member.id
 }
 const editor=await add(peer,'处理人')
 const viewer=await add(reviewer,'特邀','viewer')
 const third=await add(outside,'旁观者')
 const task=(await owner('task',{title:'受限稿',body:'原文',assignee:editor,automation:true,capability:'research',audience:[editor,viewer],reviewers:[viewer]})).id
 assert.equal((await outside('summary')).next,null)
 assert.equal((await outside('state')).tasks.length,0)
 await assert.rejects(outside('attach',{task,base:1}))
 await assert.rejects(outside('live',{task}))
 const req={task,epoch:1,base:1}
 await peer('profile',{capabilities:['audit','research']})
 const data=await owner('state')
 assert.deepEqual(data.members.find(m=>m.id===editor).capabilities,['audit','research'])
 assert.equal(data.tasks[0].automation,true)
 assert.equal(data.tasks[0].capability,'research')
 const attached=await peer('attach',req)
 assert.deepEqual(peer.data().teamRefs[attached.id],{room:room.id,task,base:1,epoch:1,restricted:true})
 await peer('draft',{...req,version:0,text:'稿件'})
 assert.equal((await reviewer('live',{task})).text,'稿件')
 const cm=await reviewer('comment',{...req,version:1,note:'补证据'})
 await peer('resolve',{...req,comment:cm.id,resolved:true})
 assert.equal((await reviewer('live',{task})).comments[0].resolved,true)
 const proposal=await peer('propose',{...req,text:'稿件'})
 assert.equal((await reviewer('summary')).todo,1)
 await reviewer('reject',{...req,proposal:proposal.id,reason:'仍需校对'})
 assert.equal((await peer('state')).tasks[0].proposals[0].reason,'仍需校对')
 await assert.rejects(peer('propose',{...req,text:'过时'}))
 await assert.rejects(peer('attach',req))
 const next=await peer('attach',{...req,epoch:2})
 assert.equal(peer.data().teamRefs[next.id].epoch,2)
 await owner('access',{...req,epoch:2,audience:[third],reviewers:[]})
 assert.equal((await outside('state')).tasks.length,1)
 await assert.rejects(peer('live',{task}))
 await assert.rejects(peer('attach',{...req,epoch:3}))
})
test('client does not downgrade restricted tasks to a server that accepts a legacy public task',async t=>{
 const seen=[]
 const client=await desktop(t)
 const stub=createServer(async(req,res)=>{
  for await(const _ of req){}
  seen.push(req.url)
  if(req.url==='/v1/join')res.end(JSON.stringify({member:{id:'actor'},room:{id:'room',name:'old'},token:'oldtoken'}))
  else if(req.url==='/v1/task')res.end(JSON.stringify({id:'public'}))
  else{res.writeHead(404);res.end(JSON.stringify({error:'unsupported'}))}
 })
 stub.listen(0,'127.0.0.1')
 await once(stub,'listening')
 t.after(()=>{stub.close();stub.closeAllConnections()})
 await client('join',{url:'http://127.0.0.1:'+stub.address().port,display:'甲',code:'single'})
 await assert.rejects(client('task',{title:'隐私',body:'隔离',audience:[]}))
 assert.equal(seen.includes('/v1/task'),false)
})
