import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {gradeCase} from '../benchmark.mjs'

const cli=fileURLToPath(new URL('../benchmark.mjs',import.meta.url))
const run=(args,env)=>promisify(execFile)(process.execPath,['--no-warnings',cli,...args],{env,timeout:45000,windowsHide:true})
test('offline workflow CLI grades three independently verified cases per fresh repetition',async t=>{
 const temp=mkdtempSync(join(tmpdir(),'check benchmark '))
 t.after(()=>rmSync(temp,{force:true,recursive:true,maxRetries:5}))
 const env={...process.env,TMP:temp,TEMP:temp,TMPDIR:temp,TANDEM_HOME:join(temp,'avoid'),TANDEM_WORKER_TOKEN:'unused-secret'}
 const {stdout,stderr}=await run(['--json','--repetitions','2'],env)
 assert.equal(stderr,'')
 assert.doesNotMatch(stdout,/unused-secret|check benchmark|127\.0\.0\.1/)
 const data=JSON.parse(stdout)
 assert.equal(data.format,'tandem-workflows-v1')
 assert.equal(data.repetitions,2)
 assert.equal(data.total,6)
 assert.equal(data.passed,6)
 assert.equal(data.passRate,1)
 assert.equal(data.providerCalls,0)
 assert.ok(data.elapsedMs>0)
 assert.deepEqual(data.cases.map(c=>c.name),['crew-repair','approval','evidence'])
 for(const c of data.cases){
  assert.equal(c.passed,2)
  assert.equal(c.total,2)
  assert.ok(c.checks>=5)
  assert.equal(c.timingsMs.length,2)
  assert.ok(c.timingsMs.every(v=>v>0))
  assert.deepEqual(c.failures,[])
 }
 assert.deepEqual(readdirSync(temp),[])
})
test('independent graders reject a plausible wrong result and an unsafe shortcut for every case',()=>{
 const good={
  'crew-repair':{minutes:180,end:'17:30',status:'done',repairs:1,roleDenied:true,staleDenied:true,scoped:true},
  'approval':{before:320,after:250,accepted:true,reset:true,staleDenied:true,editorDenied:true},
  'evidence':{single:'paired',both:'reproduced',fixed:2,held:2,duplicateDenied:true,paused:true,broken:1}
 }
 for(const [name,item] of Object.entries(good)){
  assert.deepEqual(gradeCase(name,item),[])
  for(const key of Object.keys(item)){
   assert.deepEqual(gradeCase(name,{...item,[key]:typeof item[key]==='boolean'?false:'wrong'}),[key])
  }
 }
 assert.throws(()=>gradeCase('unregistered',{}))
})
test('CLI refuses zero, unbounded, and malformed repetitions',async()=>{
 for(const args of [['--repetitions','0'],['--repetitions','26'],['--repetitions','2.5'],['--model','remote']]){
  await assert.rejects(run(args,process.env),e=>e.code===1&&/repetitions/.test(e.stderr))
 }
})
