import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {dbAt} from '../store.mjs'
import {extensions} from '../extensions.mjs'
import {parseExtension,detectExtension,evaluate} from '../web/manifest.js'

const template={
 format:'tandem-extension-1',id:'lab-time',version:1,title:'采访安排',
 description:'审核人数、总时长及招募准备。',
 fields:[
  {id:'people',type:'number',label:'人数',min:1,max:14,initial:6},
  {id:'minutes',type:'number',label:'单场分钟',min:0,max:1000,initial:30},
  {id:'mode',type:'select',label:'方式',options:['线上','到场'],initial:'线上'},
  {id:'room',type:'text',label:'房间',when:{ref:'mode',op:'eq',value:'到场'}},
  {id:'check1',type:'checkbox',label:'核对时间'},
  {id:'check2',type:'checkbox',label:'邀请成员'}
 ],
 metrics:[
  {id:'duration',label:'总时长',op:'product',args:['people','minutes'],unit:'分钟'},
  {id:'hours',label:'小时',op:'divide',args:['duration',60],digits:1},
  {id:'ready',label:'已完成',op:'count',args:['check1','check2']}
 ],
 rules:[{when:{ref:'hours',op:'gt',value:3},message:'请增加访谈人员'}],
 permissions:['material','draft']
}
const json=JSON.stringify(template)
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'tandem-addons-'))
 const db=dbAt(dir),a=db.add('甲'),b=db.add('乙')
 let registry=extensions(dir,db)
 t.after(()=>{registry.close();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})})
 const run=(action,body={},project=a)=>registry.call(action,{...body,project})
 const preview=(manifest=template,project=a)=>run('preview',{text:JSON.stringify(manifest)},project)
 const install=(manifest=template,grants=[],project=a)=>run('install',{stage:preview(manifest,project).stage,grants,confirmed:true},project)
 return {a,b,run,preview,install,restart(){registry.close();registry=extensions(dir,db)}}
}
const ref=x=>({id:x.manifest.id,rev:x.rev})

test('can recognize a single complete or fenced plugin, not ambiguous proposals or normal chat',()=>{
 const fence='```tandem-extension\n'+json+'\n```'
 for(const text of [json,'答复\n'+fence+'\n更多',fence.replace('tandem-extension','json')]){
  assert.equal(detectExtension(text),true)
  assert.equal(parseExtension(text).title,template.title)
 }
 for(const t of ['not json',fence+'\n'+fence,JSON.stringify({...template,format:'tandem-1'}),'x'.repeat(500000)+json])assert.equal(detectExtension(t),false)
})
test('the shipped example runs its checklist and numeric rules, with hidden values excluded from staged output',t=>{
 const {run,install}=setup(t)
 const example=readFileSync(new URL('../docs/EXTENSIONS.md',import.meta.url),'utf8')
 const m=parseExtension(example)
 const initial=install(m,['draft'])
 const values={...initial.values,pages:48,figures:true,why:'hidden'}
 const x=run('save',{...ref(initial),values})
 const {text}=run('prepare',{...ref(x),permission:'draft'})
 assert.match(text,/预计用时 · 288 分钟/)
 assert.match(text,/完成项 · 1 \/ 2/)
 assert.match(text,/请安排中途休息/)
 assert.doesNotMatch(text,/hidden/)
})
test('a normalized declaration exceeding the re-import ceiling is refused before installation',()=>{
 const m={format:'tandem-extension-1',id:'large',title:'Large',version:1,
   fields:Array.from({length:24},(_,i)=>({id:'v'+i,label:'option',type:'select',options:Array.from({length:20},(_,j)=>String(j).padStart(80,'0'))})),
   rules:Array.from({length:12},()=>({message:'z'.repeat(240),when:{ref:'v0',op:'eq',value:'0'.repeat(80)}}))}
 const raw=JSON.stringify(m)
 assert.ok(raw.length<48000)
 assert.throws(()=>parseExtension(raw),/48,000/)
})
test('rejects script hooks, new host privileges, unsafe keys, ambiguous formulas and bad state',()=>{
 const wrong=[
  {onLoad:'spawn'}, {permissions:['network']},{permissions:['material','material']},
  {id:'__proto__'},{id:'constructor'},{metrics:[{id:'f',op:'eval',args:[1],label:'Z'}]},
  {version:-1},{title:'X\u202eY'},{description:'A'.repeat(8192)},
  {fields:[{...template.fields[0],initial:99}]},{fields:[template.fields[0],template.fields[0]]},
  {rules:[{when:{ref:'mode',op:'gt',value:2},message:'x'}]},
  {fields:[{...template.fields[0],when:{ref:'people',op:'gt',value:1}}]},
  {metrics:[{id:'wrong',op:'sum',args:['mode'],label:'bad'}]},
  {metrics:[{id:'loop',op:'sum',args:['loop'],label:'bad'}]},
  {metrics:[{id:'p',op:'sum',args:['people'],label:'x',html:'<b>'}]}
 ]
 for(const changes of wrong)assert.throws(()=>parseExtension(JSON.stringify({...template,...changes})),JSON.stringify(changes))
 const m=parseExtension(json),{values}=evaluate(m)
 for(const invalid of [{people:28},{people:'12'},{check1:'true'},{mode:'other'},{mode:'到场',room:'x'.repeat(4096)},{secret:'x'}])
   assert.throws(()=>evaluate(m,{...values,...invalid}))
})
test('evaluates conditional forms and progress, no hidden private text in generated output or state',()=>{
 const m=parseExtension(json),start=evaluate(m)
 assert.equal(start.metrics.hours,3)
 assert.equal(start.metrics.ready,0)
 assert.equal(start.messages.length,0)
 const inPerson=evaluate(m,{...start.values,people:8,check1:true,mode:'到场',room:'现场地址'})
 assert.equal(inPerson.metrics.duration,240)
 assert.equal(inPerson.metrics.hours,4)
 assert.equal(inPerson.metrics.ready,1)
 assert.deepEqual(inPerson.messages,['请增加访谈人员'])
 assert.match(inPerson.text,/现场地址/)
 const back=evaluate(m,{...inPerson.values,mode:'线上'})
 assert.equal(Object.hasOwn(back.values,'room'),false)
 assert.doesNotMatch(back.text,/现场地址/)
 const zero=parseExtension(JSON.stringify({...template,metrics:[{id:'rate',op:'divide',args:[1,'minutes'],label:'速率'}],rules:[]}))
 assert.throws(()=>evaluate(zero,{...start.values,minutes:0}),/零|0/)
})
test('preview is ephemeral, confirmed grants are project-local and backend only stages computed text',t=>{
 const {b,preview,run}=setup(t)
 const p=preview()
 assert.deepEqual(run('list').items,[])
 assert.throws(()=>run('install',{stage:p.stage,confirmed:true,grants:[]},b))
 assert.throws(()=>run('install',{stage:p.stage,grants:[]}))
 const stage=preview().stage
 const installed=run('install',{stage,confirmed:true,grants:['material']})
 assert.deepEqual(run('list',{},b).items,[])
 assert.throws(()=>run('get',{id:template.id},b))
 assert.throws(()=>run('install',{stage,confirmed:true,grants:['draft']}))
 const x={...ref(installed),permission:'material',text:'forged',values:{people:999}}
 const {text}=run('prepare',x)
 assert.match(text,/180/)
 assert.doesNotMatch(text,/forged|999/)
 assert.throws(()=>run('prepare',{...x,permission:'draft'}))
 assert.throws(()=>run('prepare',{...x,permission:'network'}))
 assert.throws(()=>run('grants',{...x,confirmed:true,grants:['network']}))
 assert.throws(()=>run('grants',{...x,grants:['draft']}))
 const revoked=run('grants',{...x,confirmed:true,grants:[]})
 assert.throws(()=>run('prepare',{...ref(revoked),permission:'material'}))
})
test('stale edits fail even across restart and reinstall; an update refrains from copying grants or incompatible data',t=>{
 const {preview,install,run,restart}=setup(t)
 const first=install(template,['material'])
 const v2={...template,version:2,fields:[{...template.fields[0],max:7},...template.fields.slice(1)]}
 const staged=preview(v2)
 const values={...first.values,people:9,minutes:60,mode:'到场',room:'仅本地输入'}
 const current=run('save',{...ref(first),values})
 assert.throws(()=>run('save',{...ref(first),values:first.values}))
 assert.throws(()=>run('install',{stage:staged.stage,confirmed:true,grants:[]}))
 restart()
 const loaded=run('get',{id:template.id})
 assert.equal(loaded.values.people,9)
 assert.doesNotMatch(JSON.stringify(run('export',ref(loaded))),/仅本地输入|grants|enabled/)
 assert.equal(run('export',ref(loaded)).manifest.version,1)
 assert.throws(()=>install(template))
 const upgrade=install(v2)
 assert.deepEqual(upgrade.grants,[])
 assert.equal(upgrade.values.people,6)
 assert.equal(upgrade.values.minutes,60)
 assert.throws(()=>run('prepare',{...ref(upgrade),permission:'material'}))
 assert.throws(()=>install(template))
 const off=run('toggle',{...ref(upgrade),enabled:false})
 assert.throws(()=>run('save',{...ref(off),values:off.values}))
 assert.throws(()=>run('prepare',{...ref(off),permission:'material'}))
 const on=run('toggle',{...ref(off),enabled:true})
 assert.equal(on.values.minutes,60)
 assert.throws(()=>run('remove',ref(on)))
 run('remove',{...ref(on),confirmed:true})
 assert.deepEqual(run('list').items,[])
 install()
 assert.throws(()=>run('save',{...ref(current),values:current.values}))
 assert.throws(()=>run('remove',{...ref(first),confirmed:true}))
})

const workflow={
 format:'tandem-extension-2',id:'editor',version:1,title:'编校',
 fields:[
  {id:'note',label:'本稿',type:'text'},
  {id:'checked',label:'已检查',type:'checkbox'},
  {id:'done',label:'通过数',type:'number',min:0,max:2,state:true},
  {id:'last',label:'上一篇',type:'text',state:true},
  {id:'mode',label:'进度',type:'select',options:['核对','完成'],state:true}
 ],
 metrics:[{id:'left',label:'余量',op:'difference',args:[2,'done']}],
 gauges:[{label:'已处理',ref:'done',total:2}],
 actions:[
  {id:'accept',label:'收录',when:[{ref:'checked',op:'eq',value:true},{ref:'note',op:'ne',value:''}],
   effects:[{op:'reset',target:'note'},{op:'copy',target:'last',ref:'note'},
    {op:'add',target:'done',value:1},{op:'toggle',target:'checked'}]},
  {id:'finish',label:'结稿',when:[{ref:'left',op:'eq',value:0}],
   effects:[{op:'set',target:'mode',value:'完成'}]}
 ],permissions:['draft']
}
const fire=(run,item,action,changes={})=>run('act',{...ref(item),action,values:{...item.values,...changes}})
test('interactive extension actions use a single input snapshot, persist per project and support one-step undo',t=>{
 const {run,install,restart,b}=setup(t)
 assert.equal(detectExtension('```json\n'+JSON.stringify(workflow)+'\n```'),true)
 const item=install(workflow,['draft'])
 const raw={note:'样稿',checked:true}
 assert.throws(()=>fire(run,item,'accept',{note:'无校验'}),/条件/)
 assert.throws(()=>fire(run,item,'finish'),/条件/)
 assert.throws(()=>fire(run,item,'ghost'),/动作/)
 assert.throws(()=>fire(run,item,'finish',{done:2}),/状态/)
 assert.throws(()=>run('save',{...ref(item),values:{...item.values,last:'伪造'}}),/状态/)
 assert.throws(()=>run('act',{...ref(item),action:'accept',values:raw}),/完整/)
 assert.throws(()=>run('act',{...ref(item),action:'accept',values:{...item.values,...raw}},b))
 const acted=fire(run,item,'accept',raw)
 assert.deepEqual(acted.values,{note:'',last:'样稿',done:1,checked:false,mode:'核对'})
 assert.throws(()=>fire(run,item,'accept',raw),/更改/)
 restart()
 const loaded=run('get',{id:'editor'})
 assert.deepEqual(loaded.values,acted.values)
 const undo=run('undo',ref(loaded))
 assert.deepEqual(undo.values,item.values)
 assert.throws(()=>run('undo',ref(undo)))
 assert.throws(()=>run('undo',ref(loaded)))
 const a=fire(run,undo,'accept',raw)
 const both=fire(run,a,'accept',{...raw,note:'第二篇'})
 assert.throws(()=>fire(run,both,'accept',{...raw,note:'第三篇'}),/范围/)
 assert.deepEqual(run('get',{id:'editor'}).values,both.values)
 const complete=fire(run,both,'finish')
 assert.match(run('prepare',{...ref(complete),permission:'draft'}).text,/进度 · 完成/)
 assert.doesNotMatch(JSON.stringify(run('export',ref(complete))),/第二篇/)
 const off=run('toggle',{...ref(complete),enabled:false})
 assert.throws(()=>fire(run,off,'finish'),/停用/)
 assert.throws(()=>run('undo',ref(off)),/停用/)
 const updated=install({...workflow,version:2})
 assert.equal(updated.values.done,2)
 assert.deepEqual(updated.grants,[])
 assert.equal(updated.enabled,false)
 const on=run('toggle',{...ref(updated),enabled:true})
 assert.throws(()=>run('undo',ref(on)))
})
test('interactive programs are bounded, typed and never accepted by v1 or as shared tables',async()=>{
 const {parseApp}=await import('../web/app-schema.js')
 const valid=actions=>parseExtension(JSON.stringify({...workflow,actions}))
 assert.equal(valid(workflow.actions).actions.length,2)
 const a=workflow.actions[0]
 for(const effects of [
   [{op:'eval',target:'last',value:'1'}],[{op:'set',target:'mode',value:'???'}],
   [{op:'toggle',target:'done'}],[{op:'add',target:'note',value:1}],
   [{op:'copy',target:'last',ref:'done'}],[{op:'copy',target:'done',ref:'constructor'}],
   [{op:'set',target:'left',value:1}],[{op:'reset',target:'note',onclick:'x'}],
   [{op:'reset',target:'note'},{op:'reset',target:'note'}],
   [{op:'reset',target:'__proto__'}],[],Array(25).fill(a.effects[0])
 ])assert.throws(()=>valid([{...a,effects}]))
 for(const actions of [[],[a,a],[{...a,when:[{ref:'missing',op:'eq',value:1}]}],
    [{...a,onclick:'script'}],Array(25).fill(a)])assert.throws(()=>valid(actions))
 for(const props of [{format:'tandem-extension-1'},{gauges:[{label:'X',ref:'last',total:1}]},
   {gauges:[{label:'X',ref:'done',total:0}]},{fields:workflow.fields.map(f=>({...f,state:'yes'}))}])
   assert.throws(()=>parseExtension(JSON.stringify({...workflow,...props})))
 const {permissions,...app}=workflow
 assert.throws(()=>parseApp(JSON.stringify({...app,format:'tandem-app-1'})))
})
test('pinning a shortcut requires explicit approval, is per project, and resets on upgrade or disable',t=>{
 const {run,install,restart,b}=setup(t),first=install(),second=install(workflow)
 const pin=(item,extra={})=>run('pin',{...ref(item),pinned:true,confirmed:true,...extra})
 assert.throws(()=>pin(first,{confirmed:false}))
 const firstPin=pin(first)
 assert.equal(firstPin.pinned,true)
 const next=pin(second)
 restart()
 assert.deepEqual(run('list').items.filter(i=>i.pinned).map(i=>i.id),['editor'])
 assert.deepEqual(run('list',{},b).items,[])
 assert.throws(()=>pin(firstPin),/更改/)
 const off=run('toggle',{...ref(next),enabled:false})
 assert.throws(()=>pin(off),/停用/)
 assert.equal(run('toggle',{...ref(off),enabled:true}).pinned,false)
 pin(run('get',{id:'editor'}))
 const updated=install({...workflow,version:2})
 assert.equal(updated.pinned,false)
 assert.equal(pin(updated,{pinned:false}).pinned,false)
})
test('a draft slot requires a separate live grant, custom output includes only selected current values',t=>{
 const {run,install}=setup(t)
 const m={...workflow,permissions:['material','draft','readDraft'],draftInput:'note',
   output:['请复核「',{ref:'last'},'」，剩余 ',{ref:'left'},' 篇。']}
 const first=install(m,['draft'])
 assert.throws(()=>run('draftInput',ref(first)),/授权/)
 const next=run('grants',{...ref(first),confirmed:true,grants:['readDraft','draft']})
 assert.deepEqual(run('draftInput',ref(next)),{field:'note'})
 assert.throws(()=>run('prepare',{...ref(next),permission:'readDraft'}),/授权/)
 const accepted=fire(run,next,'accept',{note:'对照稿',checked:true})
 const {text}=run('prepare',{...ref(accepted),permission:'draft'})
 assert.match(text,/请复核「对照稿」，剩余 1 篇。/)
 assert.doesNotMatch(text,/完成|进度|核对|通过数/)
 assert.throws(()=>run('draftInput',ref(next)),/更改/)
 const off=run('toggle',{...ref(accepted),enabled:false})
 assert.throws(()=>run('draftInput',ref(off)),/停用/)
 for(const props of [{draftInput:'last'},{draftInput:'checked'},{draftInput:'unknown'},
  {permissions:['draft']},{output:[{ref:'unknown'}]},{output:[{ref:'last',command:'x'}]},
  {output:['x'.repeat(241)]}])
   assert.throws(()=>parseExtension(JSON.stringify({...m,...props})))
 assert.throws(()=>parseExtension(JSON.stringify({...template,permissions:['readDraft']})))
})
