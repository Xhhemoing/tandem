import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {dbAt} from '../store.mjs'
import {extensions} from '../extensions.mjs'
import {detectExtension} from '../web/manifest.js'

const sample=`// tandem-sdk-1 {"id":"book","version":1,"title":"阅读单","permissions":["material","transfer"]}
function init(){return {books:[]};}
function label(x){return text(x);}
function view(s){
 let list=[];
 for(const x of s.books){list=append(list,label(x));}
 return stack(entry("title","书名"),button("add","收藏"),list);
}
function update(s,e){
 if(e.id==="receive"){return {books:append(s.books,e.value)};}
 return {books:append(s.books,e.fields.title)};
}
function report(s){return "共 "+s.books.length+" 本";}`
const ref=r=>({id:r.manifest.id,rev:r.rev})
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'sdk-')),db=dbAt(dir),a=db.add('甲'),b=db.add('乙')
 let apps=extensions(dir,db)
 t.after(()=>{apps.close();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})})
 const call=(act,p={},project=a)=>apps.call(act,{project,...p})
 const preview=text=>call('preview',{text})
 const install=(text,grants=[])=>call('install',{stage:preview(text).stage,confirmed:true,grants})
 const run=(r,title)=>call('invoke',{...ref(r),slot:0,fields:{title}})
 return {call,preview,install,run,b,restart(){apps.close();apps=extensions(dir,db)}}
}
test('SDK source, dynamic view, confirmed grants, stale events, per-project persistence and undo',t=>{
 const {call,preview,install,run,b,restart}=setup(t)
 const reply='示例\n```tandem-sdk\n'+sample+'\n```'
 assert.ok(detectExtension(reply))
 assert.throws(()=>preview(reply+'\n'+reply))
 const initial=install(reply,['material'])
 assert.deepEqual(initial.values,{books:[]})
 assert.throws(()=>call('invoke',{...ref(initial),slot:3,fields:{title:'x'}}))
 assert.throws(()=>call('invoke',{...ref(initial),slot:0,fields:{title:'x'},value:'forged'}))
 assert.throws(()=>call('invoke',{...ref(initial),slot:0,fields:{title:'x',token:'x'}}))
 assert.throws(()=>call('invoke',{...ref(initial),slot:0,fields:{title:'x'}},b))
 assert.throws(()=>call('save',{...ref(initial),values:{books:['bad']}}))
 const item=run(initial,'private')
 assert.throws(()=>run(initial,'stale'),/更改/)
 restart()
 assert.deepEqual(call('get',{id:'book'}).values.books,['private'])
 assert.match(call('prepare',{...ref(item),permission:'material'}).text,/共 1 本/)
 assert.throws(()=>call('prepare',{...ref(item),permission:'draft'}))
 const exported=JSON.stringify(call('export',ref(item)).manifest)
 assert.doesNotMatch(exported,/private/)
 assert.equal(preview(exported).manifest.id,'book')
 const back=call('undo',ref(item))
 assert.deepEqual(back.values.books,[])
 assert.throws(()=>call('undo',ref(back)))
 const off=call('toggle',{...ref(back),enabled:false})
 assert.throws(()=>run(off,'stop'),/停用/)
})
test('upgrades keep compatible state, restore one prior version and data without restoring grants',t=>{
 const {call,install,run}=setup(t)
 const before=run(install(sample,['transfer']),'before')
 const upgraded=install(sample.replace('"version":1','"version":2').replace('收藏','新增'))
 assert.deepEqual(upgraded.values,before.values)
 assert.deepEqual(upgraded.grants,[])
 const changed=run(upgraded,'after')
 assert.throws(()=>call('rollback',ref(changed)))
 const rolled=call('rollback',{...ref(changed),confirmed:true})
 assert.deepEqual(rolled.values,before.values)
 assert.equal(rolled.manifest.version,1)
 assert.deepEqual(rolled.grants,[])
 assert.throws(()=>call('rollback',{...ref(rolled),confirmed:true}))
 assert.throws(()=>run(changed,'stale'))
})
test('hand off just the displayed report and recheck both grants, revisions and approval',t=>{
 const {call,run,install}=setup(t)
 const a=run(install(sample,['transfer']),'private')
 const b=install(sample.replace('"book"','"two"'))
 const handoff=target=>({...ref(a),target:ref(target),confirmed:true})
 assert.throws(()=>call('handoff',handoff(b)))
 const c=call('grants',{...ref(b),confirmed:true,grants:['transfer']})
 assert.throws(()=>call('handoff',{...handoff(c),confirmed:false}))
 const text=call('prepare',{...ref(a),permission:'transfer'}).text
 const accepted=call('handoff',handoff(c))
 assert.deepEqual(accepted.values.books,[text])
 assert.doesNotMatch(text,/private/)
 assert.throws(()=>call('handoff',handoff(c)))
 const off=call('toggle',{...ref(a),enabled:false})
 assert.throws(()=>call('handoff',{...handoff(accepted),...ref(off)}))
})
test('bounded interpreter rejects host access, forged elements, runaway code and malformed controls',t=>{
 const {preview,install,run,call}=setup(t)
 assert.ok(preview(sample).stage)
 for(const code of ['fetch("x")','window.top','globalThis','document.cookie','eval("1")','s.constructor',
  's["__proto__"]','Function("alert()")','{kind:"button",args:["x","x"]}','button("receive","fake")',
  'stack(entry("x","a"),entry("x","b"))','view(s)','s.books.map(label)','{}'])
  assert.throws(()=>preview(sample.replace('stack(entry("title","书名"),button("add","收藏"),list)',code)),code)
 assert.throws(()=>preview(sample.replace('["material","transfer"]','["network"]')))
 assert.throws(()=>preview(sample.replace('let list=[];','while(true){}')))
 assert.throws(()=>preview(sample.replace('let list=[];','let list=[];'+('list=append(list,list);'.repeat(40)))))
 const app=install(sample.replace('append(s.books,e.fields.title)','update(s,e)'))
 assert.throws(()=>run(app,'x'))
 assert.deepEqual(call('get',{id:'book'}).values.books,[])
})
test('a button that changes nothing cannot consume undo or report a misleading successful transfer',t=>{
 const {install,run,call}=setup(t)
 const source=run(install(sample,['transfer']),'value')
 const target=install(sample.replace('"book"','"target"').replace('if(e.id==="receive")','if(true){return s;} if(e.id==="receive")'),['transfer'])
 assert.throws(()=>run(target,'ignore'),/未改变/)
 assert.throws(()=>call('handoff',{...ref(source),target:ref(target),confirmed:true}),/未改变/)
 assert.equal(call('get',{id:'target'}).rev,target.rev)
})
test('SDK view checks use the same JSON identity as a saved database record',t=>{
 const {preview}=setup(t)
 const divergent=sample.replace('return {books:[]};','let list=[];return {books:list,other:list};')
   .replace('function view(s){','function view(s){if(s.books!==s.other){return "invalid";}')
 assert.throws(()=>preview(divergent),/组件/)
})
test('shipped SDK apps compose real summaries, keep updates isolated and reset or restore incompatible state',async t=>{
 const {board,notebook,sdkPrompt}=await import('../web/sdk-demo.js')
 const {install,run,call,preview}=setup(t)
 assert.ok(sdkPrompt('x'.repeat(1200)).length<=5000)
 const boardApp=install(board,['transfer'])
 const notes=install(notebook,['transfer'])
 const done=call('invoke',{...ref(boardApp),slot:1,fields:{task:''}})
 const target=call('handoff',{...ref(done),target:ref(notes),confirmed:true})
 assert.match(target.values.log[0].body,/补充受访者/)
 assert.doesNotMatch(target.values.log[0].body,/访谈时长/)
 const different=sample.replace('"book"','"delivery-board"').replace('"version":1','"version":2')
 assert.equal(preview(different).compatible,false)
 const upgraded=install(different)
 assert.deepEqual(upgraded.values,{books:[]})
 const next=run(upgraded,'new')
 const restored=call('rollback',{...ref(next),confirmed:true})
 assert.deepEqual(restored.values,done.values)
})
test('text and decimal helpers allow bounded calculations with no coercion to NaN',t=>{
 const {install,call,run}=setup(t)
 const app=install(sample.replace('append(s.books,e.fields.title)','append(s.books,round(decimal(trim(e.fields.title))*60))')
   .replace('text(x)','text(clip("共 "+x+" 分钟",40))')
   .replace('s.books.length','split("one,two",",").length'),['material'])
 assert.throws(()=>run(app,'no number'))
 assert.throws(()=>run(app,''))
 const saved=run(app,' 2.25 ')
 assert.deepEqual(saved.values.books,[135])
 assert.match(call('prepare',{...ref(saved),permission:'material'}).text,/共 2 本/)
})
test('the SDK quickstart installs and produces a usable time log',t=>{
 const {install,call}=setup(t)
 const md=readFileSync(new URL('../docs/SDK.md',import.meta.url),'utf8')
 const item=install(md,['draft'])
 const updated=call('invoke',{...ref(item),slot:0,fields:{work:'核对标题',hours:'1.5'}})
 assert.match(call('prepare',{...ref(updated),permission:'draft'}).text,/90 分钟/)
})
