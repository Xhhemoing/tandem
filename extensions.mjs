import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {parseExtension,evaluate,migrate,validateGrants} from './web/manifest.js'

// Detached from projects and backups. No code-loading hook or implicit access to project data.
// A stage names the server's exact preview and the installed revision it was based on.
export function extensions(dir,db){
 const store=new DatabaseSync(join(dir,'extensions.sqlite'))
 store.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS extensions(
    project TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,
    PRIMARY KEY(project,id)
  );`)
 const exists=store.prepare('SELECT payload FROM extensions WHERE project=? AND id=?')
 const list=store.prepare('SELECT payload FROM extensions WHERE project=? ORDER BY rowid DESC')
 const pending=new Map()
 const read=(project,id)=>{
   const record=exists.get(project,id)
   return record?JSON.parse(record.payload):null
 }
 const persist=(k,item)=>{
   const next={...item,rev:randomUUID(),updated:new Date().toISOString()}
   store.prepare('INSERT INTO extensions VALUES (?,?,?) ON CONFLICT(project,id) DO UPDATE SET payload=excluded.payload')
      .run(k,item.manifest.id,JSON.stringify(next))
   return next
 }
 const invalid=()=>{throw Error('插件已更改，请重新打开，再核对本机保存的内容。')}
 const confirm=b=>{if(b.confirmed!==true)throw Error('请先确认这项更改。')}
 function call(action,b={}){
   const k=b.project
   db.read(k)
   if(action==='list'){
     const items=list.all(k).map(x=>{
       const {manifest,grants,enabled,updated,rev}=JSON.parse(x.payload)
       const {id,title,description,version}=manifest
       return {id,title,description,version,grants,enabled,updated,rev}
     })
     return {items}
   }
   if(action==='preview'){
     const manifest=parseExtension(b.text)
     const current=read(k,manifest.id)
     const stage=randomUUID(),expires=Date.now()+600000
     for(const [id,s] of pending)if(s.expires<Date.now())pending.delete(id)
     if(pending.size>=40)pending.delete(pending.keys().next().value)
     const {kept,values}=migrate(manifest,current)
     pending.set(stage,{expires,k,manifest,rev:current?.rev,values})
     return structuredClone({stage,manifest,kept,values,previous:current?.manifest,enabled:current?.enabled})
   }
   store.exec(action==='get'||action==='prepare'||action==='export'?'BEGIN':'BEGIN IMMEDIATE')
   try{
     const result=apply(action,b,k)
     store.exec('COMMIT')
     return result
   }catch(error){
     store.exec('ROLLBACK')
     throw error
   }
 }
 function apply(action,b,k){
   if(action==='install'){
     confirm(b)
     const s=pending.get(b.stage)
     if(!s||s.k!==k||s.expires<Date.now())throw Error('预览已过期，请重新预览。')
     const {manifest,values}=s
     const old=read(k,manifest.id)
     if(old?.rev!==s.rev)invalid()
     if(old&&old.manifest.version>=manifest.version)throw Error('同名标识的插件须提高版本号才能更新。')
     if(!old&&store.prepare('SELECT count(*) AS n FROM extensions WHERE project=?').get(k).n>=48)
       throw Error('每个项目最多安装 48 个插件。')
     const grants=validateGrants(b.grants,manifest.permissions)
     pending.delete(b.stage)
     return persist(k,{manifest,values,grants,enabled:old?.enabled??true})
   }
   if(typeof b.id!=='string')throw Error('请选择已安装的插件。')
   const current=read(k,b.id)
   if(!current)throw Error('这个项目中没有此插件。')
   if(action==='get')return current
   if(current.rev!==b.rev)invalid()
   const {manifest}=current
   switch(action){
    case 'export':return {manifest}
    case 'remove':
      confirm(b)
      store.prepare('DELETE FROM extensions WHERE project=? AND id=?').run(k,b.id)
      for(const [id,s] of pending)if(s.k===k&&s.manifest.id===b.id)pending.delete(id)
      return {removed:true}
    case 'toggle':
      if(typeof b.enabled!=='boolean')throw Error('请指定启用或停用。')
      return persist(k,{...current,enabled:b.enabled})
    case 'grants':
      confirm(b)
      return persist(k,{...current,grants:validateGrants(b.grants,manifest.permissions)})
    case 'save':{
      if(!current.enabled)throw Error('插件已停用。')
      if(!b.values)throw Error('缺少要保存的表单。')
      const {values}=evaluate(manifest,b.values)
      if(Object.keys(values).some(id=>!Object.hasOwn(b.values,id)))throw Error('请填写完整表单。')
      return persist(k,{...current,values})
    }
    case 'prepare':{
      if(!current.enabled||!current.grants.includes(b.permission))throw Error('此插件未获授权或已停用。')
      const {text}=evaluate(manifest,current.values)
      if(b.permission==='draft'&&text.length>5000)throw Error('超出 5000 字草稿上限。请改用带入材料或缩短输入。')
      return {text}
    }
    default:throw Error('未知的插件操作。')
   }
 }
 return {call,close(){pending.clear();store.close()}}
}
