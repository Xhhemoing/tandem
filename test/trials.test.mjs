import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {workload,followUp,score} from '../evaluate.mjs'
import {readFormula} from '../web/arithmetic.js'

for(const [file,tasks,arms] of [['model-run',workload,['direct','solo','method','team']],['arithmetic-run',followUp,['direct','expression']]]){
 test(file+' preserves every response and recomputes the published scores',()=>{
  const report=JSON.parse(readFileSync(new URL('../site/'+file+'.json',import.meta.url),'utf8'))
  assert.deepEqual(report.workload,tasks)
  assert.deepEqual(Object.keys(report.arms),arms)
  assert.equal(report.answers.length,tasks.length*arms.length)
  for(const arm of arms){
   const rows=report.answers.filter(row=>row.arm===arm)
   const summary=report.arms[arm]
   assert.deepEqual(rows.map(r=>r.id),tasks.map(t=>t.id))
   for(const [i,row] of rows.entries()){
    assert.equal(row.responses.length,arm==='team'?3:1)
    const text=row.responses.at(-1).text
    const value=arm==='expression'?readFormula(text)?.value??null:score(text,tasks[i].expected).value
    assert.equal(row.value,value)
    assert.equal(row.formatError,value===null)
    assert.equal(row.truncated,row.responses.some(r=>r.truncated))
    assert.equal(row.pass,!row.truncated&&value===tasks[i].expected)
   }
   const calls=rows.flatMap(r=>r.responses)
   assert.equal(summary.calls,calls.length)
   for(const key of ['input','output'])assert.equal(summary[key],calls.reduce((n,c)=>n+c[key],0))
   assert.equal(summary.ms,rows.reduce((n,r)=>n+r.ms,0))
   assert.equal(summary.total,rows.length)
   assert.equal(summary.estimatedUSD,null)
   for(const [key,flag] of [['pass','pass'],['truncated','truncated'],['formatErrors','formatError']])assert.equal(summary[key],rows.filter(r=>r[flag]).length)
  }
 })
}
