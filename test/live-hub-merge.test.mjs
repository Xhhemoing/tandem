import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeDraft} from '../web/live.js'

test('disjoint edits converge from both directions including Unicode and adjacent lines',()=>{
 for(const [base,left,right,both] of [
  ['第一组\n第二组','首组\n第二组','第一组\n末组','首组\n末组'],
  ['A😀Z','A🙂Z','A😀末','A🙂末'],
  ['start\n第二行\nend','start\nend','start\n第二行\nend added','start\nend added'],
  ['原样','原样','新稿','新稿'],['初稿','改稿','改稿','改稿']
 ]){
   assert.deepEqual(mergeDraft(base,left,right),{text:both,conflict:false})
   assert.deepEqual(mergeDraft(base,right,left),{text:both,conflict:false})
 }
})
test('ambiguous concurrent replacements and same-position inserts require a decision',()=>{
 for(const [base,left,right] of [['甲 10','甲 11','甲 12'],['','甲','乙'],['AB','AxB','AyB'],['段落一','段落甲','段落乙']]){
   assert.deepEqual(mergeDraft(base,left,right),{text:left,conflict:true})
 }
})
