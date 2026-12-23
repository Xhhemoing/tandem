import test from 'node:test'
import assert from 'node:assert/strict'
import {calculate,readFormula} from '../web/arithmetic.js'
import {prepare,makePrompt} from '../work.mjs'
import {methodText} from '../methods.mjs'
test('bounded arithmetic can be inspected independently from the answer',()=>{
 for(const [src,n] of [['20-3-4',13],['-2*-4',8],['(5+6)*3',33],['ceil(11/2)',6],['max(8, 3*4)+2',14],['7/2',3.5],['min(6,8)',6]]){
   assert.equal(calculate(src),n)
 }
 const answer=readFormula('CALC (4+5)*3\nA short note.')
 assert.deepEqual(answer,{expression:'(4+5)*3',value:27})
 for(const bad of ['', '2**3','NaN','1/0','min(1,)','1,4','1.2.3','999999999*999999999','process.exit()','alert(2)','x=2','2+','()','6x7','('.repeat(25)+'1'+')'.repeat(25)]){
   assert.throws(()=>calculate(bad))
   assert.equal(readFormula('CALC '+bad),null)
 }
 assert.equal(readFormula('CALC 3+1\nCALC 9+1'),null)
 assert.equal(readFormula('CALC 3+1\nRESULT 7'),null)
})
test('the calculation skill exposes its prompt only on explicit selection',()=>{
 const p={jobs:[],entries:[]},base={goal:'Compute a quantity',mode:'solo',engine:'external'}
 const plain=prepare(p,base)
 assert.doesNotMatch(makePrompt(plain,plain.stages[0]),/CALC /)
 const j=prepare(p,{...base,skill:'method/arithmetic',skillName:'核对算式'},methodText('method/arithmetic'))
 const prompt=makePrompt(j,j.stages[0])
 assert.match(prompt,/CALC /)
 assert.doesNotMatch(prompt,/结尾附/)
})
