import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {openHub} from '../team-hub.mjs'
import {parseApp,report,recordValues} from '../web/app-schema.js'

const manifest={format:'tandem-app-1',id:'test-log',version:1,title:'校验记录',
 fields:[{id:'title',type:'text',label:'样本'},{id:'cost',type:'number',label:'费用',min:0,max:600},
  {id:'state',type:'select',label:'状态',options:['待核','通过','重做']}],
 metrics:[{id:'double',label:'预计',op:'product',args:['cost',2]}],totals:['double'],group:'state',
 flow:{field:'state',steps:[
   {id:'accept',label:'核对通过',from:'待核',to:'通过',manager:true},
   {id:'redo',label:'退回',from:'通过',to:'重做',manager:true},
   {id:'submit',label:'提交',from:'重做',to:'待核'}]}}
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'tandem-shared-'))
 let hub=openHub(dir)
 t.after(()=>{hub.close();rmSync(dir,{recursive:true,force:true})})
 const user=({token,member})=>Object.assign((name,b)=>hub.dispatch(name,b,token),{id:member.id})
 const a=user(hub.dispatch('create',{name:'分析',display:'负责人'}))
 const add=(display,role='editor')=>user(hub.dispatch('join',{code:a('invite',{role}).code,display}))
 const b=add('编辑'),v=add('读者','viewer'),c=add('访客')
 const task=a('task',{title:'共享数据',body:'正文',audience:[v.id,b.id]}).id
 const ref={task,base:1,epoch:1}
 const install=(m=manifest,seq=0)=>a('appinstall',{...ref,seq,text:JSON.stringify(m),confirmed:true})
 const save=(fields={},extra={})=>({...ref,version:1,row:randomUUID(),rev:0,values:{title:'甲',cost:120,...fields},...extra})
 const restart=()=>{hub.close();hub=openHub(dir)}
 return {a,b,c,v,ref,install,save,restart}
}
const fails=(status,fn)=>assert.throws(fn,e=>e.status===status)
test('the published example imports as one declaration and totals only matching records',t=>{
 const {a,ref,save,install}=setup(t)
 const source=readFileSync(new URL('../docs/APPS.md',import.meta.url),'utf8')
 const m=parseApp(source)
 assert.equal(m.title,'物料补充')
 assert.throws(()=>parseApp(source+'\n'+source))
 install(m)
 const x=save({}, {values:{item:'桌卡',stock:2,order:10}})
 const y=save({}, {values:{item:'海报',stock:0,order:3}})
 a('appsave',x);a('appsave',y)
 a('appaction',{...ref,row:x.row,rev:1,version:1,step:'approve'})
 const {model,rows}=a('app',ref)
 const totals=filter=>report(model,rows,filter).totals.map(x=>x.text)
 assert.deepEqual(totals({}),['13','15'])
 assert.deepEqual(totals({group:'已确认'}),['10','12'])
 assert.deepEqual(totals({search:'海报'}),['3','3'])
 assert.deepEqual(totals({search:'海报',group:'已确认'}),['—','—'])
 assert.deepEqual(report(model,rows,{search:'桌卡'}).items[0].messages,['请核对补货量。'])
 assert.equal(a('state').tasks[0].hasApp,true)
})
test('conditional numeric inputs leave no hidden values or invisible totals',()=>{
 const local={...manifest,fields:[manifest.fields[0],{id:'yes',type:'checkbox',label:'计费'},
  {...manifest.fields[1],when:{ref:'yes',op:'eq',value:true}},manifest.fields.at(-1)]}
 const model=parseApp(JSON.stringify(local))
 const values=recordValues(model,{title:'测试',yes:false,cost:500})
 assert.equal(Object.hasOwn(values,'cost'),false)
 const result=report(model,[{values,archived:false}])
 assert.equal(result.totals[0].text,'—')
 assert.equal(result.items[0].values.double,null)
})
test('task app is persisted separately, scoped by view/edit/manage and membership changes, with no row leakage',t=>{
 const {a,b,c,v,ref,install,save,restart}=setup(t)
 assert.equal(a('app',ref).model,null)
 fails(403,()=>b('appinstall',{...ref,seq:0,text:JSON.stringify(manifest),confirmed:true}))
 fails(400,()=>a('appinstall',{...ref,seq:0,text:JSON.stringify(manifest)}))
 install()
 const row=save({title:'confidential#917'})
 b('appsave',row)
 const seen=v('app',ref)
 assert.equal(seen.rows[0].values.title,row.values.title)
 assert.equal(seen.rows[0].author,b.id)
 assert.equal(v('app',{...ref,seen:seen.seq}).rows,undefined)
 assert.equal(JSON.stringify(a('state')).includes('confidential#917'),false)
 assert.ok(!JSON.stringify(c('state')).includes(ref.task))
 fails(404,()=>c('app',ref))
 fails(403,()=>v('appsave',save()))
 restart()
 assert.deepEqual(a('app',ref).rows,seen.rows)
 assert.equal(a('state').tasks[0].body,'正文')
 a('access',{...ref,audience:[v.id]})
 fails(404,()=>b('app',ref))
 fails(404,()=>b('appsave',save()))
 fails(409,()=>a('appsave',save()))
 a('revoke',{member:v.id})
 fails(401,()=>v('app',ref))
})
test('concurrent edits compare row revision, not unrelated edits, and do not create duplicates',t=>{
 const {a,b,ref,install,save}=setup(t)
 install()
 const x=save(), y=save({title:'乙'})
 a('appsave',x)
 b('appsave',y)
 fails(409,()=>a('appsave',x))
 b('appsave',{...x,rev:1,values:{title:'再次',cost:30}})
 a('appsave',{...y,rev:1,values:{title:'乙新',cost:10}})
 fails(409,()=>a('appsave',{...x,rev:1}))
 const data=b('app',ref)
 assert.deepEqual(data.rows.map(r=>r.values.title).sort(),['乙新','再次'])
 const req={...ref,row:y.row,version:1,rev:2,archived:true}
 fails(403,()=>b('apparchive',req))
 a('apparchive',req)
 fails(409,()=>b('appsave',{...y,rev:3}))
 assert.equal(b('app',ref).rows.find(r=>r.id===y.row).archived,true)
 a('apparchive',{...req,rev:3,archived:false})
 assert.equal(b('app',ref).rows.find(r=>r.id===y.row).rev,4)
})
test('explicit field edits merge independent cells only and reject ABA and archive races',t=>{
 const {a,b,ref,install,save,restart}=setup(t)
 const {flow,...plain}=manifest
 install(plain)
 const x=save()
 a('appsave',x)
 const edit=(rev,key,value)=>({...x,rev,changes:[key],values:{...x.values,[key]:value}})
 b('appsave',edit(1,'cost',130))
 restart()
 a('appsave',edit(1,'title','新条目'))
 assert.deepEqual(a('app',ref).rows[0].values,{title:'新条目',cost:130,state:'待核'})
 fails(409,()=>b('appsave',edit(1,'title','旧覆盖')))
 b('appsave',edit(3,'cost',120))
 fails(409,()=>a('appsave',edit(1,'cost',180)))
 fails(400,()=>a('appsave',edit(4,'unsafe','x')))
 fails(409,()=>a('appsave',edit(9,'cost',210)))
 a('apparchive',{...x,rev:4,archived:true})
 a('apparchive',{...x,rev:5,archived:false})
 fails(409,()=>b('appsave',edit(4,'title','过期')))
})
test('server enforces flow transitions and resets approval when edited, including direct API calls',t=>{
 const {a,b,ref,install,save}=setup(t)
 install()
 const row=save(), action={...ref,row:row.row,version:1,rev:1,step:'accept'}
 for(const bad of [{title:' '},{cost:'59'},{cost:601},{state:'通过'},{state:'待核'},{other:'value'}]){
   fails(400,()=>b('appsave',save(bad)))
 }
 b('appsave',row)
 fails(403,()=>b('appaction',action))
 fails(409,()=>a('appaction',{...action,step:'redo'}))
 a('appaction',action)
 const first=b('app',ref).rows[0]
 assert.equal(first.values.state,'通过')
 assert.equal(first.editor,a.id)
 fails(409,()=>a('appaction',action))
 b('appsave',{...row,rev:2,values:{title:'已修改',cost:300}})
 assert.equal(a('app',ref).rows[0].values.state,'待核')
 assert.equal(a('state').tasks[0].rev,1)
})
test('schema and upgrade cannot execute code, change existing controls, or preserve old approvals',t=>{
 const {a,b,ref,install,save}=setup(t)
 const step=manifest.flow.steps[0]
 for(const bad of [{url:'https://example.org'},{fields:[]},{totals:['title']},{flow:{field:'state',steps:[{...step,to:'unknown'}]}},
   {flow:{field:'state',steps:[{...step,manager:'yes'}]}},{flow:{field:'state',steps:[step,step]}},
   {flow:{field:'cost',steps:[step]}},{group:'double'},{permissions:['draft']},{format:'html'}]){
   fails(400,()=>install({...manifest,...bad}))
 }
 install()
 const row=save()
 a('appsave',row)
 a('appaction',{...ref,row:row.row,version:1,rev:1,step:'accept'})
 const v2={...manifest,version:2,fields:[...manifest.fields,{id:'memo',type:'text',label:'备注'}]}
 fails(409,()=>install(v2,2))
 fails(400,()=>install({...manifest,version:2,fields:manifest.fields.slice(1)},3))
 fails(409,()=>install({...v2,fields:[{...v2.fields[0],label:'改了名称'},...v2.fields.slice(1)]},3))
 fails(409,()=>install({...v2,id:'other'},3))
 assert.equal(a('app',ref).rows[0].values.state,'通过')
 install(v2,3)
 const r=b('app',ref).rows[0]
 assert.equal(r.values.memo,'')
 assert.equal(r.values.title,'甲')
 assert.equal(r.values.state,'待核')
 assert.equal(r.rev,3)
 fails(409,()=>a('appsave',{...row,rev:3}))
 assert.equal(a('app',ref).seq,4)
})
