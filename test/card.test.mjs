import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {randomBytes} from 'node:crypto'
import {openHub} from '../team-hub.mjs'

const unpack=card=>JSON.parse(gunzipSync(Buffer.from(card.fragment,'base64url')))
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'tandem-review-'))
 const open=()=>openHub(dir,{ephemeralGuests:true})
 let hub=open()
 t.after(()=>{hub.close();rmSync(dir,{recursive:true,force:true})})
 const {token:owner,member}=hub.dispatch('create',{name:'Internal',display:'Owner'})
 const run=(action,b)=>hub.dispatch(action,b,owner)
 const task=run('task',{title:'Private title',body:'Private contents',assignee:member.id}).id
 const details={task,base:1,epoch:1,confirmed:true,portable:true,title:'Six interviews',text:'17:30 见',hours:24,mode:'comment'}
 const issue=()=>run('guestcard',details)
 const accept=({code},extra={})=>run('guestimport',{task,receipt:'TR1.'+Buffer.from(JSON.stringify({code,display:'Reviewer',decision:'ok',note:'核算正确',...extra})).toString('base64url')})
 return {issue,accept,details,run,reopen(){hub.close();hub=open()}}
}
test('phone cards contain only approved text and survive restart, with one return accepted',t=>{
 const {issue,accept,details,run,reopen}=setup(t)
 const card=issue(),info=unpack(card)
 assert.deepEqual(Object.keys(info).sort(),['code','expires','text','title','v'])
 assert.equal(info.text,details.text)
 assert.equal(info.title,details.title)
 assert.equal(info.v,1)
 assert.ok(!JSON.stringify(run('guestlist',details)).includes(info.code))
 reopen()
 assert.throws(()=>accept(info,{decision:'invalid'}))
 const other=run('task',{title:'Other',body:'Details'}).id
 assert.throws(()=>run('guestimport',{task:other,receipt:'TR1.'+Buffer.from(JSON.stringify({...info,display:'A',decision:'ok',note:'test'})).toString('base64url')}))
 assert.deepEqual(accept(info),{ok:true})
 assert.throws(()=>accept(info))
 const [entry]=run('guestlist',details).items
 assert.equal(entry.status,'answered')
 assert.equal(entry.note,'核算正确')
 assert.equal(entry.display,'Reviewer')
 assert.equal(run('state').tasks.find(r=>r.id===details.task).body,'Private contents')
})
test('review cards require consent and reject oversized, expired, cancelled and superseded replies',t=>{
 const {issue,accept,details,run}=setup(t)
 for(const change of [{portable:false},{confirmed:false},{mode:'read'},{text:randomBytes(2400).toString('hex')}]){
  assert.throws(()=>run('guestcard',{...details,...change}))
 }
 assert.equal(run('guestlist',details).items.length,0)
 const cancelled=issue()
 run('guestclose',{task:details.task,id:cancelled.id})
 assert.throws(()=>accept(unpack(cancelled)))
 const old=issue()
 run('propose',{...details,text:'Replacement',note:'Updated'})
 assert.throws(()=>accept(unpack(old)))
 const card=run('guestcard',{...details,proposal:run('state').tasks[0].proposals[0].id})
 t.mock.method(Date,'now',()=>card.expires+50)
 assert.throws(()=>accept(unpack(card)))
})
