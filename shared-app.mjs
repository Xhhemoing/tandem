import {availableActions,compatible,parseApp,recordValues,independentCells} from './web/app-schema.js'

const fail=(status,message)=>{throw Object.assign(Error(message),{status})}
const denied=()=>fail(403,'没有执行此应用操作的权限。')
const bad=()=>fail(400,'请检查应用操作的参数。')
const stale=()=>fail(409,'此记录或应用已变更，请检查最新版本后重试。')
const parse=fn=>{
 try{return fn()}catch(e){fail(400,e.message)}
}
const rowId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
export const appMutations=['appinstall','appsave','appaction','apparchive']

// Call only from openHub's transaction after authentication, task visibility
// and the current scope have been established from the same database snapshot.
export function sharedApps(db){
 db.exec('CREATE TABLE IF NOT EXISTS task_apps (room TEXT REFERENCES rooms(id), task TEXT, seq INTEGER, data TEXT, PRIMARY KEY(room,task))')
 const get=db.prepare('SELECT seq, data FROM task_apps WHERE room=? AND task=?')
 const put=db.prepare('INSERT OR REPLACE INTO task_apps (room,task,seq,data) VALUES (?,?,?,?)')
 return function app(action,b,room,task,actor,perm){
  const saved=get.get(room,task.id)
  const seq=saved?.seq??0
  const info={seq,epoch:task.epoch,base:task.rev,permissions:perm}
  if(action==='app'&&b.seen===seq)return info
  const data=saved?JSON.parse(saved.data):{model:null,rows:[]}
  if(action==='app')return {...info,...data}
  if(!perm.edit||(['appinstall','apparchive'].includes(action)&&!perm.manage))denied()
  if(b.base!==task.rev||b.epoch!==task.epoch)stale()
  const {model,rows}=data
  const changed=(r,cells)=>{
   // Without per-cell history, every column was last written at the row revision.
   const history=r.cells??Object.fromEntries(model?.fields.map(f=>[f.id,r.rev])||[])
   r.rev++;r.editor=actor;r.updated=new Date().toISOString()
   if(cells){
    for(const key of cells)history[key]=r.rev
    r.cells=history
   }else delete r.cells
  }
  if(action==='appinstall'){
   if(seq!==b.seq)stale()
   if(b.confirmed!==true)bad()
   const next=parse(()=>parseApp(b.text))
   if(model&&!compatible(model,next))
    fail(409,'升级需沿用应用标识、原字段和流程字段，提高版本号。新字段只能追加。')
   for(const row of rows){
    const values={...row.values}
    if(next.flow)delete values[next.flow.field]
    row.values=parse(()=>recordValues(next,values))
    changed(row)
   }
   data.model=next
  }else{
   if(!model||model.version!==b.version)stale()
   if(typeof b.row!=='string'||!rowId.test(b.row))bad()
   let row=rows.find(r=>r.id===b.row)
   if(!row&&action==='appsave'&&b.rev===0){
    if(rows.length>=300)fail(409,'本应用已达到 300 条记录上限，请另建任务。')
    row={id:b.row,author:actor,rev:0,archived:false}
    rows.unshift(row)
   }
   const cells=action==='appsave'?b.changes:undefined
   if(!row)stale()
   if(cells!==undefined){
    if(!independentCells(model)||!Array.isArray(cells)||cells.length===0||cells.length>model.fields.length||
       new Set(cells).size!==cells.length||cells.some(k=>!model.fields.some(f=>f.id===k)||!Object.hasOwn(b.values??{},k)))bad()
    if(!Number.isSafeInteger(b.rev)||b.rev<1||b.rev>row.rev||cells.some(k=>(row.cells?.[k]??row.rev)>b.rev))stale()
   }else if(row.rev!==b.rev)stale()
   if(action==='apparchive'){
    if(typeof b.archived!=='boolean'||b.archived===row.archived)bad()
    row.archived=b.archived
   }else{
    if(row.archived)stale()
    if(action==='appsave'){
     const next=cells?{...row.values,...Object.fromEntries(cells.map(k=>[k,b.values[k]]))}:b.values
     row.values=parse(()=>recordValues(model,next))
    }else if(action==='appaction'){
     const step=model.flow?.steps.find(x=>x.id===b.step)
     if(!step)bad()
     if(step.manager&&!perm.manage)denied()
     if(!availableActions(model,row,perm).includes(step))stale()
     row.values[model.flow.field]=step.to
    }else bad()
   }
   changed(row,cells)
  }
  const encoded=JSON.stringify(data)
  if(Buffer.byteLength(encoded,'utf8')>1024*1024)fail(409,'应用超出 1 MiB，请精简记录。')
  put.run(room,task.id,seq+1,encoded)
  return {seq:seq+1}
 }
}
