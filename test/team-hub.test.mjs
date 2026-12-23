import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,dirname,join,resolve} from 'node:path'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {openHub,createHubServer} from '../team-hub.mjs'

function fixture(t){
  const root=resolve(tmpdir())
  const dir=mkdtempSync(join(root,'tandem-hub-'))
  const connections=new Set()
  t.after(()=>{
    for(const h of connections)h.close()
    if(dirname(dir)===root&&basename(dir).startsWith('tandem-hub-'))rmSync(dir,{recursive:true,force:true})
  })
  function connect(){
    const h=openHub(dir);connections.add(h)
    return h
  }
  const h=connect()
  function owner(display='小林'){return h.dispatch('create',{name:'春季报告',display})}
  function member(who,display,role='editor'){
    const {code}=h.dispatch('invite',{role},who.token)
    return h.dispatch('join',{display,code})
  }
  return {dir,connect,owner,member,call:h.dispatch,close(){h.close();connections.delete(h)}}
}
const denied=(fn,status)=>assert.throws(fn,e=>e.status===status&&!!e.message)

test('one-time invite, separate identities and durable private state',t=>{
  const f=fixture(t),a=f.owner(),b=f.owner()
  const invite=f.call('invite',{role:'editor'},a.token)
  assert.ok(Date.parse(invite.expires)>Date.now())
  denied(()=>f.call('join',{code:invite.code,display:''}),400)
  const c=f.call('join',{code:invite.code,display:'小张',role:'owner',room:b.room.id})
  assert.deepEqual(c.room,a.room)
  assert.equal(c.member.role,'editor')
  denied(()=>f.call('join',{code:invite.code,display:'小陈'}),403)
  const {id}=f.call('task',{title:'核对 17 行',body:'项目中仅披露此段',assignee:c.member.id},a.token)
  const state=f.call('state',{room:b.room.id},c.token)
  assert.deepEqual(state.me,c.member)
  assert.equal(state.tasks[0].id,id)
  assert.equal(state.tasks[0].status,'claimed')
  assert.equal(state.members.length,2)
  assert.equal(state.events[0].actor,a.member.id)
  assert.equal(state.events[0].task,id)
  assert.deepEqual(f.call('state',{room:a.room.id},b.token).tasks,[])
  denied(()=>f.call('assign',{task:id,assignee:'',base:1},b.token),404)
  denied(()=>f.call('revoke',{member:c.member.id},b.token),404)
  denied(()=>f.call('task',{title:'跨项目',body:'不可见',assignee:b.member.id},a.token),404)
  denied(()=>f.call('state',{},invite.code),401)
  for(const s of [invite.code,c.token,a.token,b.token]){
    assert.ok(!JSON.stringify(state).includes(s))
    for(const file of readdirSync(f.dir))assert.ok(!readFileSync(join(f.dir,file)).includes(s))
  }
  f.close()
  assert.deepEqual(f.connect().dispatch('state',{},c.token),state)
})

test('viewer is read-only; only owner manages membership; expiry and revocation are enforced',t=>{
  const {call,owner,member}=fixture(t)
  const a=owner(),b=member(a,'编辑甲'),v=member(a,'访客','viewer')
  const {code}=call('invite',{role:'viewer'},a.token)
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  t.mock.timers.tick(2*86400000)
  denied(()=>call('join',{code,display:'超时'}),403)
  denied(()=>call('invite',{role:'owner'},a.token),400)
  denied(()=>call('invite',{role:'editor'},b.token),403)
  denied(()=>call('revoke',{member:a.member.id},a.token),403)
  const task=call('task',{title:'主题',body:'原材料'},b.token).id
  assert.equal(call('state',{},v.token).tasks[0].body,'原材料')
  for(const action of ['invite','revoke','task','claim','propose','accept','reject','assign'])
    denied(()=>call(action,{title:'代写',body:'不允许',task,base:1},v.token),403)
  denied(()=>call('assign',{task,base:1,assignee:v.member.id},b.token),403)
  call('claim',{task},b.token)
  call('propose',{task,base:1,text:'未采纳的修改'},b.token)
  call('revoke',{member:b.member.id},a.token)
  denied(()=>call('state',{},b.token),401)
  denied(()=>call('task',{title:'无效',body:'未授权'},b.token),401)
  const s=call('state',{},a.token)
  assert.equal(s.members.length,2)
  assert.equal(s.tasks[0].status,'open')
  assert.equal(s.tasks[0].assignee,'')
  assert.equal(s.tasks[0].proposals[0].status,'stale')
})

test('two connections, a single claimant, precise task + proposal + revision and immutable history',t=>{
  const {owner,call,connect,member}=fixture(t)
  const a=owner(),b=member(a,'作者'),c=member(a,'校对'),d=member(a,'译者')
  const task=call('task',{title:'核对',body:'  甲\n乙  '},b.token).id
  const other=call('task',{title:'另外一篇',body:'甲乙',assignee:d.member.id},a.token).id
  const read=()=>call('state',{},c.token).tasks.find(x=>x.id===task)
  const peer=connect()
  call('claim',{task},c.token)
  denied(()=>peer.dispatch('claim',{task},d.token),409)
  denied(()=>call('assign',{task,base:1,assignee:d.member.id},d.token),403)
  denied(()=>call('propose',{task,base:1,text:'越位'},d.token),403)
  const p=call('propose',{task,base:1,text:'甲\n乙',note:'去掉缩进'},c.token)
  const p2=call('propose',{task:other,base:1,text:'甲和乙'},d.token)
  const review={task,base:1,proposal:p.id}
  assert.equal(read().status,'review')
  denied(()=>call('accept',review,c.token),403)
  denied(()=>call('accept',{...review,proposal:p2.id},b.token),409)
  denied(()=>call('accept',{...review,base:'1'},b.token),409)
  denied(()=>call('propose',{task,base:1,text:'重复'},c.token),409)
  call('reject',review,b.token)
  assert.equal(read().status,'claimed')
  assert.equal(read().proposals[0].status,'rejected')
  assert.equal(read().rev,1)
  const again=call('propose',{task,base:1,text:'  甲\n丙  '},c.token)
  denied(()=>call('accept',review,b.token),409)
  call('accept',{...review,proposal:again.id},a.token)
  const s=read()
  assert.equal(s.status,'accepted')
  assert.equal(s.rev,2)
  assert.equal(s.body,'  甲\n丙  ')
  assert.deepEqual(s.versions,[{rev:1,text:'  甲\n乙  ',author:b.member.id},{rev:2,text:'  甲\n丙  ',author:c.member.id}])
  denied(()=>call('assign',{task,base:1,assignee:d.member.id},a.token),409)
  call('assign',{task,base:2,assignee:d.member.id},b.token)
  denied(()=>call('propose',{task,base:1,text:'旧版'},d.token),409)
  call('propose',{task,base:2,text:'下一版'},d.token)
  call('assign',{task,base:2,assignee:''},b.token)
  assert.equal(read().proposals.at(-1).status,'stale')
  assert.equal(read().status,'open')
})

test('reject malformed payloads without recording history',t=>{
  const {call,owner}=fixture(t)
  const {token}=owner()
  const before=call('state',{},token)
  for(const data of [null,[],true,{title:'过长',body:'文'.repeat(140001)},{title:'空',body:'  '},{title:'\0',body:'文本'},{title:'坏字',body:'\ud83d'}])
    denied(()=>call('task',data,token),400)
  denied(()=>call('unknown',{},token),404)
  assert.deepEqual(call('state',{},token),before)
})

test('HTTP server checks admin, member tokens, origin, size, malformed JSON and concurrent claims',async t=>{
  let server
  t.after(async()=>{if(server?.listening){server.close();await once(server,'close')}})
  const f=fixture(t)
  const admin=randomBytes(24).toString('hex')
  server=createHubServer({dir:f.dir,admin})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/v1/'
  const post=(route,body={},key='',extra={})=>fetch(url+route,{
    method:'POST',headers:{'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{}),...extra},
    body:typeof body==='string'?body:JSON.stringify(body)
  })
  const init={name:'独立中心',display:'项目负责人'}
  assert.equal((await post('create',init)).status,403)
  assert.equal((await post('create',init,'wrong')).status,403)
  const a=await (await post('create',init,admin)).json()
  assert.ok(a.token)
  assert.equal((await post('state',{},admin)).status,401)
  assert.equal((await post('create',init,a.token)).status,403)
  assert.equal((await post('state','{',a.token)).status,400)
  assert.equal((await post('state','a'.repeat(1024*1024+1),a.token)).status,413)
  const cross=await post('state',{},a.token,{origin:'https://example.invalid'})
  assert.equal(cross.status,403)
  assert.equal(cross.headers.has('access-control-allow-origin'),false)
  const b=f.member(a,'同事')
  const {id:task}=await (await post('task',{title:'争取',body:'分工'},a.token)).json()
  const claims=await Promise.all([a,b].map(x=>post('claim',{task},x.token)))
  assert.deepEqual(claims.map(x=>x.status).sort(),[200,409])
  const response=await post('state',{},a.token)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.equal((await response.json()).tasks[0].assignee,[a,b][claims.findIndex(x=>x.ok)].member.id)
})
