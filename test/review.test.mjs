import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFeedback, reviewPage} from '../web/review.js'

const job = {
  id:'job-123',state:'done',goal:'检查跨工具交付\r\n能直接继续吗？',
  context:'private-material',review:'private-review',skill:'private-skill',
  stages:[{text:'private-branch'}, {prompt:'private-prompt', text:'# 交付\n先复核材料。\n- [ ] 核对数据'}],
  checks:[{label:'核对数据',done:true}]
}
const returned = {
  job:job.id,goal:job.goal.replace('\r',''),format:'tandem-feedback-1',note:'请补一项复测记录。',
  checks:[{label:'核对数据',done:false}]
}

test('share only the final deliverable and an independent checklist',()=>{
  const page = reviewPage(job)
  assert.match(page, /先复核材料。/)
  assert.doesNotMatch(page, /private-/)
  assert.equal(page.match(/核对数据/g).length,1)
  assert.doesNotMatch(page, /<input [^>]*checked/)
  assert.throws(()=>reviewPage({...job,state:'running'}))
  assert.throws(()=>reviewPage({...job,stages:[]}))
})

test('all active content stays inert in every output context',()=>{
  const hostile = '</script><img src="https://example.org"><script>throw 42</script>'
  const page = reviewPage({...job,id:'" autofocus onfocus="throw 0',goal:hostile,
    checks:[{label:hostile}],stages:[{text:'**'+hostile+'**\n\x60\x60\x60html\n'+hostile+'\n\x60\x60\x60'}]})
  assert.equal(page.match(/<script\b/g).length,1)
  assert.equal(page.match(/<\/script>/g).length,1)
  assert.equal(page.match(/&lt;img/g).length,4)
  assert.doesNotMatch(page, /<img |<body data-job="" autofocus/)
  const nonce = page.match(/script-src 'nonce-([a-f0-9]{32})'/)[1]
  assert.ok(page.includes('<script nonce="'+nonce+'">'))
  assert.match(page, /connect-src 'none'/)
  assert.doesNotMatch(page, /unsafe-inline|\.innerHTML/)
})

test('the generated offline script downloads feedback accepted by the original job only',async ()=>{
  const page = reviewPage(job), src = page.match(/<script [^>]+>([\s\S]+?)<\/script>/)[1]
  let download
  const ui = {goal:{textContent:returned.goal},note:{value:returned.note},
    count:{},manual:{},save:{},copy:{},status:{}}
  const document = {
    getElementById:id => ui[id],
    body:{dataset:{job:job.id},append(){}},
    addEventListener(){},querySelectorAll:()=>[{checked:false,nextElementSibling:{textContent:job.checks[0].label}}],
    createElement:()=>({click(){},remove(){}})
  }
  runInNewContext(src,{window:{addEventListener(){}},document,Blob,setTimeout(){},
    URL:{createObjectURL(blob){download = blob}}})
  ui.save.onclick()
  const decoded = JSON.parse(await download.text())
  assert.deepEqual(decoded,returned)
  const before = structuredClone(job)
  const material = readFeedback({...decoded,accepted:true,run:'should-be-ignored'}, job)
  assert.deepEqual(job,before)
  assert.deepEqual(Object.keys(material).sort(),['text','title'])
  assert.match(material.text,/未勾选 · 核对数据/)
  assert.match(material.text,/请补一项复测记录。/)
  assert.doesNotMatch(material.text,/should-be-ignored/)
})

test('reject stale, mismatched, empty or malformed feedback and support tasks without checks',()=>{
  for(const bad of [{job:'other'},{format:'tandem-1'},{goal:'changed'},{checks:[]},
    {checks:[{label:'wrong',done:true}]},{checks:[{label:'核对数据',done:1}]},
    {note:5},{note:' '},{note:'x'.repeat(8001)},{note:'\x00'}]){
    assert.throws(()=>readFeedback({...returned,...bad},job))
  }
  assert.throws(()=>readFeedback(null,job))
  const empty = {...job,checks:[],stages:[{text:'仅正文'}]}
  assert.match(reviewPage(empty),/仅正文/)
  assert.match(readFeedback({...returned,checks:[]},empty).text,/请补一项复测记录。/)
})
