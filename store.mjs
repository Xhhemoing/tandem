import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
export const home=resolve(process.env.TANDEM_HOME || join(homedir(),'.tandem'))
export const id=()=>randomUUID()
export const now=()=>new Date().toISOString()
export function required(v, max=16000) {
  if(typeof v!=='string'||!v.trim()||v.length>max||v.includes('\x00'))throw Error('内容为空或超过 '+max+' 字符')
  return v.trim()
}
export function dbAt(dir=home) {
  mkdirSync(dir,{recursive:true,mode:0o700})
  const db=new DatabaseSync(join(dir,'work.sqlite'))
  db.exec('PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, data TEXT NOT NULL, touched TEXT NOT NULL);')
  const load=db.prepare('SELECT data FROM projects WHERE id=?')
  const read=k=>{
    const r=load.get(k)
    if(!r)throw Error('找不到项目')
    return JSON.parse(r.data)
  }
  function tx(cb){
    db.exec('BEGIN IMMEDIATE')
    try{const result=cb(); db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  const list=()=>db.prepare('SELECT id, json_extract(data,\'$.name\') AS name,json_array_length(data,\'$.jobs\') AS count,touched FROM projects ORDER BY touched DESC').all()
  function edit(k,change){
    return tx(()=>{
      const p=read(k)
      const result=change(p)
      p.revision++;p.touched=now()
      db.prepare('UPDATE projects SET data=?,touched=? WHERE id=?').run(JSON.stringify(p),p.touched,k)
      return result
    })
  }
  function add(name, entries=[], initialize){
    return tx(()=>{
      const p={id:id(),name:required(name,55),entries:entries.map(entry),jobs:[],revision:1,touched:now()}
      initialize?.(p)
      db.prepare('INSERT INTO projects VALUES(?,?,?)').run(p.id,JSON.stringify(p),p.touched)
      return p.id
    })
  }
  return {read,edit,add,list,close:()=>db.close()}
}
export function entry(e){
  return {id:id(),title:required(e.title,160),text:required(e.text,140000),kind:e.kind==='memory'?'memory':'doc',origin:String(e.origin||'手动添加').slice(0,120),at:now()}
}
export function findJob(p,k){const j=p.jobs.find(j=>j.id===k);if(!j)throw Error('未找到任务');return j}
export function stage(j){return j.stages.at(-1)}
export function checks(text){
  return [...text.matchAll(/^\s*[-*]\s+\[([ xX])\]\s+([^\n]+)/gm)].map(([,x,l])=>({label:l.trim().slice(0,500),done:x!==' '})).slice(0,60)
}
export function mark(j){
  return j.checks.map(c=>'- ['+(c.done?'x':' ')+'] '+c.label).join('\n')
}
export function finalText(j){
  const text=stage(j)?.text||''
  let i=0
  return text.replace(/^(\s*[-*]\s+)\[[ xX]\](\s+[^\n]+)/gm,(s,a,b)=>{const c=j.checks[i++];return c?a+'['+(c.done?'x':' ')+']'+b:s})
}
export function publicJob(j){
  const {context,snapshot,...left}=j
  return {...left,stages:j.stages.map(({prompt,...s})=>s)}
}
export function summary(p,j,withSource=false){
  const parts=['# '+p.name,'## 目标\n'+j.goal,'## 任务状态\n'+({done:'已完成',running:'处理中',ready:'待执行',waiting:'等待外部 Agent',stopped:'已停止',error:'需重试'}[j.state]||j.state)]
  if(j.review)parts.push('## 用户决定\n'+j.review)
  if(j.state==='done')parts.push('## 当前成果\n'+finalText(j))
  if(j.checks.length)parts.push('## 验收进度\n'+mark(j))
  const records=j.stages.filter(s=>s.text&&s!==stage(j))
  if(records.length)parts.push('## 独立意见\n'+records.map(s=>'### '+s.name+' · '+s.engine+'\n'+s.text).join('\n\n'))
  if(withSource&&j.context)parts.push('## 当时的材料与规则\n'+j.context)
  if(j.state==='waiting')parts.push('## 仍需处理\n'+j.stages.filter(s=>s.status==='waiting').map(s=>s.name).join('、'))
  parts.push('接手时以用户现有授权和实际文件为准。未验证的事项继续标为待验证。')
  return parts.join('\n\n')
}
