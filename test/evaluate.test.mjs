import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {score,runTrial,plan,provider,workload} from '../evaluate.mjs'
test('model evaluation is opt-in, local only, and rejects a mismatch or multiple answers',()=>{
 const opts=plan([])
 assert.equal(opts.run,false)
 assert.equal(opts.calls,workload.length*6)
 assert.throws(()=>plan(['--run']))
 for(const url of ['https://somewhere.invalid','http://localhost:8000','http://127.0.0.1:5000/other','http://127.0.0.1:5000?secret=1']){
   assert.throws(()=>plan(['--endpoint',url]))
 }
 assert.equal(score('RESULT 180\n- [ ] Confirm',180).pass,true)
 for(const bad of ['180','RESULT 1800','RESULT 180 or 270','RESULT 180\nRESULT 180','RESULT 180.5','RESULT -180','RESULT 0180'])assert.equal(score(bad,180).pass,false)
})
test('one real coordinator project per arm, counts calls and costs, never sends answers',async()=>{
 const requests=[]
 const opts=plan(['--run','--model','fixture','--rates','1,2'])
 const report=await runTrial(opts,async(prompt,signal)=>{
  assert.equal(signal.aborted,false)
  requests.push(prompt)
  return {text:'RESULT 93476',input:20,output:5}
 },[{id:'test',task:'What is today?',expected:93476}])
 assert.equal(requests.length,6)
 assert.equal(requests.filter(p=>p.includes('93476')).length,1)
 assert.ok(requests.at(-1).length)
 assert.equal(report.arms.team.calls,3)
 assert.equal(report.arms.team.estimatedUSD,0.00009)
 assert.equal(report.arms.method.pass,1)
 assert.equal(report.arms.direct.calls,1)
 assert.equal(report.answers.length,4)
 assert.equal(report.answers.find(r=>r.arm==='team').responses.length,3)
 assert.equal(JSON.stringify(report).includes('127.0.0.1'),false)
})
test('fresh tasks are independent from calibration and use the actual local calculation skill',async()=>{
 const options=plan(['--run','--arithmetic','--model','fixture'])
 assert.equal(options.calls,16)
 const a=await runTrial(options,async prompt=>({text:prompt.includes('CALC ')?'CALC 6*7':'RESULT 43'}),[{id:'a',task:'6 times 7',expected:42}])
 assert.equal(a.arms.expression.pass,1)
 assert.equal(a.arms.direct.pass,0)
 assert.equal(a.arms.expression.calls,1)
})
test('a missing token count remains unknown, a failed or truncated trial is never scored as correct',async t=>{
 const opts=plan(['--run','--model','fixture'])
 const report=await runTrial(opts,async()=>({text:'RESULT 4'}),[{id:'a',task:'2+2',expected:4}])
 assert.equal(report.arms.team.input,null)
 assert.equal(report.arms.direct.estimatedUSD,null)
 await assert.rejects(runTrial(opts,async()=>{throw Error('offline')},[{id:'a',task:'2+2',expected:4}]))
 const s=createServer((req,res)=>{req.resume();res.setHeader('content-type','application/json');res.end(JSON.stringify({model:'fixture',choices:[{finish_reason:'length',message:{content:'RESULT 4'}}]}))})
 s.listen(0,'127.0.0.1');await once(s,'listening')
 t.after(()=>{s.close();s.closeAllConnections()})
 const local=provider({...opts,endpoint:'http://127.0.0.1:'+s.address().port})
 const truncated=await runTrial(opts,local,[{id:'a',task:'2+2',expected:4}])
 for(const arm of Object.values(truncated.arms)){
   assert.equal(arm.truncated,1)
   assert.equal(arm.pass,0)
 }
})
