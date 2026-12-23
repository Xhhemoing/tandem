import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
import {beta} from '../beta.mjs'
import {dbAt} from '../store.mjs'
import {coordinator,prepare} from '../work.mjs'

const secret='readers@private.invalid'
function profile(t){
 const dir=mkdtempSync(join(tmpdir(),'tandem-beta-')),db=dbAt(dir)
 const project=db.add(secret),other=db.add('B')
 const queue=coordinator(db,{})
 let collector=beta(dir,db)
 t.after(()=>{collector.close();queue.shutdown();db.close();rmSync(dir,{force:true,recursive:true,maxRetries:4})})
 const call=(action,b={})=>collector.call(action,{project,...b})
 const start=(scenario='writing')=>call('start',{scenario,confirmed:true}).id
 function launch(mode='solo',previous='',options={}){
   const job=db.edit(project,p=>{
     const j=prepare(p,{goal:secret,mode,previous,engine:'external',peer:'external',judge:'external',...options})
     p.jobs.unshift(j)
     return j.id
   })
   queue.pump(project,job)
   return job
 }
 function complete(job){
   for(let i=0;i<3;i++){
     const s=db.read(project).jobs.find(j=>j.id===job).stages.find(s=>s.status==='waiting')
     if(!s)break
     queue.submit(project,job,s.id,'private output '+secret,secret,s.attempt)
   }
 }
 function save(id){
   const {report}=call('preview',{id,rating:'help',issue:'routing'})
   return call('save',{report,confirmed:true}).report
 }
 return {project,other,db,queue,call,start,launch,complete,save,get collector(){return collector},
   restart(){collector.close();collector=beta(dir,db)}}
}
test('new trial excludes previous work, preserves role and time buckets, distinguishes job reviews from project events',t=>{
 const f=profile(t)
 const older=f.launch()
 f.collector.decision(f.project,'reject')
 const id=f.start()
 assert.throws(()=>f.start(),/正在/)
 f.complete(older)
 f.collector.decision(f.other,'reject')
 const job=f.launch('team')
 f.queue.stop(f.project,job)
 f.queue.retry(f.project,job)
 f.complete(job)
 f.db.edit(f.project,p=>{
   const j=p.jobs.find(x=>x.id===job)
   j.finished=new Date(Date.parse(j.created)+300000).toISOString()
   j.accepted=true
   j.reviewedAt=j.finished
   j.review=secret
 })
 f.collector.decision(f.project,'review',job)
 f.collector.decision(f.project,'reject')
 const next=f.launch('solo',job)
 f.complete(next)
 f.launch()
 const waiting=f.launch()
 f.queue.stop(f.project,waiting)
 f.restart()
 assert.equal(f.call('state').active.id,id)
 const report=f.save(id)
 assert.deepEqual(report.activity,{review:1,accept:0,reject:1})
 assert.deepEqual(report.modes.team,{runs:1,done:1,open:0,stopped:0,errors:0,steps:3,retries:2,repairs:0,followups:0,reviewed:1,adopted:1,elapsed:[0,0,1,0,0]})
 assert.equal(report.modes.solo.runs,3)
 assert.equal(report.modes.solo.followups,1)
 assert.equal(report.modes.solo.stopped,1)
 assert.equal(report.modes.solo.open,1)
 assert.equal(report.modes.solo.reviewed,0)
 const output=JSON.stringify(report)
 for(const piece of [secret,f.project,job,next,older,'private output','external','2026-', 'T00:'])assert.ok(!output.includes(piece))
 assert.equal(f.call('state').active,null)
 assert.equal(f.call('state',{project:f.other}).rows.length,0)
 assert.throws(()=>f.call('read',{project:f.other,id}))
 f.restart()
 assert.deepEqual(f.call('read',{id}).report,report)
 assert.equal(f.call('state').summary.total.runs,4)
})
test('opt in is explicit, stale previews fail closed and cancelled runs cannot be resumed or submitted',t=>{
 const f=profile(t)
 assert.throws(()=>f.call('start',{scenario:'writing'}))
 assert.throws(()=>f.start(secret))
 const id=f.start()
 assert.throws(()=>f.call('preview',{id}),/暂无/)
 const job=f.launch()
 const {report}=f.call('preview',{id})
 assert.throws(()=>f.call('save',{report}))
 f.complete(job)
 assert.throws(()=>f.call('save',{report,confirmed:true}),/变更/)
 assert.throws(()=>f.call('cancel',{id}))
 const newer=f.call('preview',{id}).report
 f.call('cancel',{id,confirmed:true})
 assert.throws(()=>f.call('save',{report:newer,confirmed:true}))
 const second=f.start()
 assert.throws(()=>f.call('cancel',{id,confirmed:true}))
 assert.notEqual(second,id)
 assert.equal(f.call('state').active.total.runs,0)
 assert.equal(f.call('state').rows.length,0)
})
test('two local installations exchange previewed records, count retries once, reject conflicting IDs and permit deletion',t=>{
 const a=profile(t),b=profile(t)
 const id=a.start('research')
 a.collector.decision(a.project,'accept')
 const report=a.save(id)
 const {stage}=b.call('check',{report})
 assert.equal(b.call('state').summary.samples,0)
 assert.throws(()=>b.call('import',{stage}))
 assert.throws(()=>b.call('import',{stage,confirmed:true,project:b.other}))
 b.call('import',{stage,confirmed:true})
 assert.throws(()=>b.call('import',{stage,confirmed:true}))
 b.restart()
 const another=b.start('writing')
 b.complete(b.launch())
 b.save(another)
 const state=b.call('state')
 assert.equal(state.summary.samples,2)
 assert.equal(state.summary.imported,1)
 assert.equal(state.summary.activity.accept,1)
 assert.equal(state.summary.issues.routing,2)
 assert.equal(state.summary.ratings.help,2)
 assert.equal(b.call('state',{focus:'research'}).summary.total.runs,0)
 assert.equal(b.call('state',{focus:'writing'}).summary.samples,1)
 assert.equal(b.call('check',{report}).duplicate,true)
 assert.throws(()=>b.call('check',{report:{...report,rating:'easy'}}),/冲突/)
 assert.throws(()=>b.call('remove',{id}))
 b.call('remove',{id,confirmed:true})
 assert.equal(b.call('state').summary.samples,1)
 assert.throws(()=>b.call('read',{id}))
})
test('untrusted feedback must be a small, anonymous, consistent, versioned record',t=>{
 const a=profile(t),b=profile(t)
 const id=a.start()
 a.complete(a.launch())
 const report=a.save(id)
 const row=report.modes.solo
 const change=(patch)=>({...report,modes:{solo:{...row,...patch}}})
 for(const bad of [null,[],{...report,id:secret},{...report,format:'tandem-1'},{...report,version:'999.0'},
   {...report,extra:secret},{...report,scenario:secret},{...report,issue:secret},{...report,rating:'bad'},
   {...report,activity:{...report.activity,reject:-1}},{...report,modes:{}},
   {...report,modes:{...report.modes,[secret]:row}},change({steps:-1}),change({adopted:1,reviewed:0}),
   change({runs:3}),change({done:1.3}),change({elapsed:[1,2,3,4,5]}),change({elapsed:[-1,2,0,0,0]}),
   change({input:secret}),change({followups:700000000}),change({open:1}),change({retries:1e22})]){
   assert.throws(()=>b.call('check',{report:bad}))
 }
 assert.equal(b.call('state').summary.samples,0)
})
test('example and imported workspaces stay out of live trials after rename and restart',t=>{
 const f=profile(t)
 f.collector.markSample(f.project)
 f.collector.markSample(f.other,'import')
 f.db.edit(f.project,p=>{p.name='renamed demo'})
 f.restart()
 assert.equal(f.call('state').kind,'sample')
 assert.equal(f.call('state',{project:f.other}).kind,'import')
 assert.throws(()=>f.start(),/项目/)
 assert.throws(()=>f.call('start',{project:f.other,scenario:'writing',confirmed:true}))
 assert.throws(()=>f.call('start',{project:'unknown',scenario:'writing',confirmed:true}))
})

test('only equivalent local inputs qualify; blind sides are stable, one vote survives restart and only the modes and outcome travel',t=>{
 const f=profile(t),other=profile(t),id=f.start()
 const first=f.launch()
 f.complete(first)
 const text='private supporting material'
 f.complete(f.launch('team','',{document:{title:'x',text}}))
 f.complete(f.launch('team','',{goal:'a different question'}))
 f.complete(f.launch('solo'))
 const shared=f.launch('team')
 f.complete(shared)
 f.db.edit(f.project,p=>{p.jobs.find(j=>j.id===shared).teamRef={restricted:true}})
 assert.equal(f.call('state').active.comparison,'none')
 assert.throws(()=>f.call('compare',{id}))
 const crew={planner:'external',reviewer:'external',width:1,limit:1,revise:true,
    pool:[{name:'internal',engine:'external',skills:['writing']}]}
 const job=f.launch('crew','',{crew})
 for(const result of [JSON.stringify({steps:[{name:'稿',skill:'writing',task:'初稿',needs:[]}]}),
    'internal draft',JSON.stringify({revise:1,reason:'核实'}),'second draft','final answer']){
   const stage=f.db.read(f.project).jobs.find(j=>j.id===job).stages.find(s=>s.status==='waiting')
   f.queue.submit(f.project,job,stage.id,result,'internal reviewer',stage.attempt)
 }
 assert.equal(f.call('state').active.comparison,'available')
 const pair=f.call('compare',{id})
 assert.deepEqual(Object.keys(pair).sort(),['goal','key','left','right'])
 assert.deepEqual([pair.left,pair.right].sort(),['final answer','private output '+secret])
 assert.ok(!JSON.stringify(pair).includes('internal'))
 f.restart()
 assert.deepEqual(f.call('compare',{id}),pair)
 const vote={id,key:pair.key,pick:pair.left==='final answer'?'left':'right'}
 assert.throws(()=>f.call('vote',{...vote,key:'unknown'}))
 assert.throws(()=>f.call('vote',{...vote,pick:'crew'}))
 assert.throws(()=>f.call('vote',{...vote,project:f.other}))
 f.call('vote',vote)
 assert.throws(()=>f.call('vote',vote))
 f.restart()
 assert.equal(f.call('state').active.comparison,'voted')
 const report=f.save(id)
 assert.deepEqual(report.pair,{a:'solo',b:'crew',pick:'crew'})
 assert.equal(report.modes.crew.repairs,1)
 for(const piece of [secret,'internal','final answer',pair.key,first,job])assert.ok(!JSON.stringify(report).includes(piece))
 const stage=other.call('check',{report}).stage
 other.call('import',{stage,confirmed:true})
 assert.equal(other.call('state').summary.comparisons.solo_crew.crew,1)
 assert.equal(other.call('state').summary.comparisons.solo_crew.solo,0)
})

test('blind picks have to come from a real pair, with a matching scenario and valid modes',t=>{
 const f=profile(t)
 const id=f.start()
 f.complete(f.launch())
 f.complete(f.launch('team'))
 const report=f.call('preview',{id}).report
 const forged={...report,pair:{a:'solo',b:'team',pick:'team'}}
 assert.throws(()=>f.call('save',{confirmed:true,report:forged}))
 const g=profile(t)
 for(const pair of [{a:'solo',b:'crew',pick:'solo'},{a:'solo',b:'team',pick:'crew'},{a:'solo',b:'solo',pick:'tie'},
     {a:'team',b:'solo',pick:'none'},{a:'solo',b:'team',pick:'skip',note:secret}]){
   assert.throws(()=>g.call('check',{report:{...report,pair}}))
 }
 f.call('cancel',{confirmed:true,id})
 const next=f.start()
 assert.throws(()=>f.call('compare',{id:next}))
})
