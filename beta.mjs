import {DatabaseSync} from 'node:sqlite'
import {randomInt,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'

const format='tandem-beta-1'
const version=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version
const scenarios=['writing','research','code','coordination','other']
const ratings=['easy','help','blocked','skip']
const issues=['start','routing','review','learning','app','sharing','reliability','none','skip']
const comparable=['solo','team','crew']
const modes=[...comparable,'desk','framework']
const counters=['runs','done','open','errors','stopped','steps','retries','repairs','followups','reviewed','adopted']
const decisions=['accept','reject','review']
const zero=fields=>Object.fromEntries(fields.map(k=>[k,0]))
const blank=()=>({...zero(counters),elapsed:[0,0,0,0,0]})
const maxCount=1000000
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=maxCount
const requireValue=(ok,message='反馈内容或统计值无效，请选用本版本导出的匿名反馈文件。')=>{
 if(!ok)throw Error(message)
}
function fields(o,keys){
 requireValue(o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)))
}
function add(total,row){
 for(const key of counters)total[key]+=row[key]
 row.elapsed.forEach((n,i)=>total.elapsed[i]+=n)
}
function validate(report){
 fields(report,['format','version','id','scenario','issue','rating','activity','modes','pair'])
 requireValue(report.format===format&&report.version===version&&typeof report.id==='string'&&
   /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(report.id))
 requireValue(scenarios.includes(report.scenario)&&issues.includes(report.issue)&&ratings.includes(report.rating))
 fields(report.activity,decisions)
 requireValue(Object.values(report.activity).every(count))
 const rows=report.modes
 requireValue(rows&&Object.getPrototypeOf(rows)===Object.prototype)
 let runs=0
 for(const [mode,row] of Object.entries(rows)){
   requireValue(modes.includes(mode))
   fields(row,[...counters,'elapsed'])
   requireValue(counters.every(key=>count(row[key])))
   requireValue(row.runs>0&&row.done+row.open+row.stopped+row.errors===row.runs&&
     row.adopted<=row.reviewed&&row.reviewed<=row.done&&row.followups<=row.runs&&
     row.steps>=row.done*(mode==='crew'||mode==='team'?3:1)&&row.steps<=row.runs*(mode==='crew'?10:mode==='team'?3:1)&&
     row.repairs<=(mode==='crew'?row.runs:0)&&(!row.retries||row.steps>0))
   requireValue(Array.isArray(row.elapsed)&&row.elapsed.length===5&&row.elapsed.every(count)&&
     row.elapsed.reduce((x,y)=>x+y,0)===row.done)
   runs+=row.runs
 }
 if(report.pair!==null){
   fields(report.pair,['a','b','pick'])
   const {a,b,pick}=report.pair
   requireValue(comparable.includes(a)&&comparable.indexOf(a)<comparable.indexOf(b)&&
     rows[a]?.done&&rows[b]?.done&&[a,b,'tie','neither'].includes(pick))
 }
 requireValue(runs+Object.values(report.activity).reduce((x,y)=>x+y,0)>0,'暂无新任务或人工操作，请完成一次实际试用再保存。')
 return report
}
function aggregate(rows){
 const summary={samples:rows.length,imported:0,total:blank(),modes:{},activity:zero(decisions),issues:zero(issues),ratings:zero(ratings),comparisons:{}}
 for(const {report,origin} of rows){
   if(origin==='import')summary.imported++
   for(const key of decisions)summary.activity[key]+=report.activity[key]
   summary.issues[report.issue]++
   summary.ratings[report.rating]++
   if(report.pair){
     const {a,b,pick}=report.pair
     const group=summary.comparisons[a+'_'+b]??=zero([a,b,'tie','neither'])
     group[pick]++
   }
   for(const [mode,row] of Object.entries(report.modes)){
     add(summary.modes[mode]??=blank(),row)
     add(summary.total,row)
   }
 }
 return summary
}

// Jobs are prepended to the project, never reordered or removed. A changed
// boundary invalidates the observation rather than silently including history.
function recent(p,active){
 const n=p.jobs.length-active.base
 requireValue(n>=0&&(p.jobs[n]?.id??'')===active.boundary,'本次观察的任务范围已变更，请取消后重开。')
 return p.jobs.slice(0,n).filter(j=>!j.imported)
}
// Compare only independent personal roots. The actual context must match,
// not a short title, a total input length, or the set of selected materials.
function inputOf(j){
 if(!j||j.state!=='done'||!comparable.includes(j.mode)||j.previous||j.teamRef||j.teamRefs||j.duty||
   j.imported||typeof j.context!=='string'||!j.stages.at(-1)?.text)return
 return JSON.stringify([j.goal,j.context,j.web,j.memory,j.skill,j.documentOf,j.docs])
}
function pairFor(p,active,selection){
 const jobs=recent(p,active)
 if(selection){
   const l=jobs.find(j=>j.id===selection.lid),r=jobs.find(j=>j.id===selection.rid)
   const key=inputOf(l)
   if(key&&key===inputOf(r)&&l.mode!==r.mode)return [l,r]
   return
 }
 const seen=new Map()
 for(const j of jobs.reverse()){
   const key=inputOf(j)
   if(!key)continue
   const earlier=seen.get(key)
   if(!earlier)seen.set(key,j)
   else if(earlier.mode!==j.mode)return [earlier,j]
 }
}
function measure(p,active,selection){
 const {id,scenario,review,accept,reject}=active
 const report={format,version,id,scenario,rating:'skip',issue:'skip',activity:{review,accept,reject},modes:{},
   pair:selection?.vote?JSON.parse(selection.vote):null}
 for(const j of recent(p,active)){
   requireValue(modes.includes(j.mode))
   const row=report.modes[j.mode]??=blank()
   row.runs++
   if(j.previous)row.followups++
   for(const s of j.stages)if(s.attempt>0){
     row.steps++
     if(j.mode==='crew'&&s.role==='repair')row.repairs++
     row.retries+=s.attempt-1
   }
   if(j.state==='done'){
     row.done++
     if(j.reviewedAt){
       row.reviewed++
       if(j.accepted)row.adopted++
     }
     const ms=Date.parse(j.finished)-Date.parse(j.created)
     const bucket=!Number.isFinite(ms)||ms<0?4:ms<60000?0:ms<300000?1:ms<900000?2:3
     row.elapsed[bucket]++
   }else if(j.state==='error')row.errors++
   else if(j.state==='stopped')row.stopped++
   else row.open++
 }
 return report
}

export function beta(dir,db){
 const store=new DatabaseSync(join(dir,'beta.sqlite'))
 store.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;'+
   'CREATE TABLE IF NOT EXISTS examples(project TEXT PRIMARY KEY,kind TEXT NOT NULL);'+
   'CREATE TABLE IF NOT EXISTS sessions(project TEXT PRIMARY KEY,id TEXT NOT NULL,scenario TEXT NOT NULL,started TEXT NOT NULL,'+
     'base INTEGER NOT NULL,boundary TEXT NOT NULL,review INTEGER DEFAULT 0,accept INTEGER DEFAULT 0,reject INTEGER DEFAULT 0);'+
   'CREATE TABLE IF NOT EXISTS comparisons(project TEXT PRIMARY KEY REFERENCES sessions(project) ON DELETE CASCADE,key TEXT NOT NULL,'+
     'lid TEXT NOT NULL,rid TEXT NOT NULL,vote TEXT);'+
   'CREATE TABLE IF NOT EXISTS reports(project TEXT NOT NULL,id TEXT NOT NULL,origin TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project,id));')
 const get=store.prepare('SELECT * FROM sessions WHERE project=?')
 const stop=store.prepare('DELETE FROM sessions WHERE project=? AND id=?')
 const read=store.prepare('SELECT payload,origin FROM reports WHERE project=? AND id=?')
 const find=store.prepare('SELECT payload,origin FROM reports WHERE project=? ORDER BY rowid DESC')
 const metadata=store.prepare('SELECT kind FROM examples WHERE project=?')
 const match=store.prepare('SELECT * FROM comparisons WHERE project=?')
 const staged=new Map()
 function markSample(project,kind){
   store.prepare('INSERT OR REPLACE INTO examples VALUES (?,?)').run(project,kind==='import'?'import':'sample')
 }
 function decision(project,action,job){
   try{
     if(!decisions.includes(action))return
     const a=get.get(project)
     if(!a)return
     if(action==='review'&&job&&!recent(db.read(project),a).some(j=>j.id===job))return
     store.prepare('UPDATE sessions SET '+action+'='+action+'+1 WHERE project=? AND id=?').run(project,a.id)
   }catch{console.warn('内测操作计数未写入。')}
 }
 function kind(p){
   return metadata.get(p.id)?.kind??(p.jobs.some(j=>j.imported)?'import':p.name==='发布前复核 · 示例团队'?'sample':'project')
 }
 function insert(project,report,origin){
   const {n}=store.prepare('SELECT count(*) n FROM reports WHERE project=?').get(project)
   requireValue(n<500,'本项目已保存 500 份，请先删除不再需要的反馈。')
   requireValue(!read.get(project,report.id),'本项目已有这份记录。')
   store.prepare('INSERT INTO reports VALUES(?,?,?,?)').run(project,report.id,origin,JSON.stringify(report))
 }
 const decode=row=>({origin:row.origin,report:JSON.parse(row.payload)})
 function call(action,b={}){
   const project=b.project,p=db.read(project),a=get.get(project),pair=a&&match.get(project)
   const confirm=()=>requireValue(b.confirmed===true,'请先确认这项操作。')
   const active=id=>requireValue(a&&a.id===id,'观察已结束或发生变化，请重新打开。')
   if(action==='state'){
     requireValue(!b.focus||b.focus==='all'||scenarios.includes(b.focus))
     const rows=find.all(project).map(decode).filter(({report:r})=>!b.focus||b.focus==='all'||r.scenario===b.focus)
     const stats=a?aggregate([{report:measure(p,a,pair)}]):null
     return {kind:kind(p),active:a?{id:a.id,scenario:a.scenario,started:a.started,total:stats.total,
       comparison:pair?.vote?'voted':pairFor(p,a,pair)?'available':'none',
       modes:stats.modes,activity:stats.activity}:null,summary:aggregate(rows),
       rows:rows.map(({origin,report:r})=>({origin,id:r.id,scenario:r.scenario,rating:r.rating,issue:r.issue,
          runs:Object.values(r.modes).reduce((sum,x)=>sum+x.runs,0)}))}
   }
   if(action==='start'){
     confirm()
     requireValue(kind(p)==='project','示例或导入项目只供练习，请在自己的新项目中记录实测。')
     requireValue(!a,'此项目正在观察，请先结束或取消。')
     requireValue(scenarios.includes(b.scenario))
     const id=randomUUID()
     store.prepare('INSERT INTO sessions(project,id,scenario,started,base,boundary) VALUES(?,?,?,?,?,?)')
       .run(project,id,b.scenario,new Date().toISOString(),p.jobs.length,p.jobs[0]?.id??'')
     return {id}
   }
   if(action==='cancel'){
     confirm();active(b.id)
     stop.run(project,b.id)
     return {ok:true}
   }
   if(action==='compare'||action==='vote'){
     active(b.id)
     requireValue(!pair?.vote,'本次已投票，不能重复选择。')
     const jobs=pairFor(p,a,pair)
     requireValue(jobs,'未找到输入相同、执行方式不同的两份独立成果。')
     if(action==='compare'){
       const key=pair?.key||randomUUID()
       if(!pair){
         if(randomInt(2))jobs.reverse()
         store.prepare('INSERT INTO comparisons(project,key,lid,rid) VALUES(?,?,?,?)').run(project,key,jobs[0].id,jobs[1].id)
       }
       return {key,goal:jobs[0].goal,left:jobs[0].stages.at(-1).text,right:jobs[1].stages.at(-1).text}
     }
     requireValue(pair&&b.key===pair.key&&['left','right','tie','neither'].includes(b.pick),'请核对本次盲评与选项。')
     const [first,second]=comparable.filter(mode=>jobs.some(j=>j.mode===mode))
     const pick=b.pick==='left'?jobs[0].mode:b.pick==='right'?jobs[1].mode:b.pick
     const result={a:first,b:second,pick}
     store.prepare('UPDATE comparisons SET vote=? WHERE project=?').run(JSON.stringify(result),project)
     return {pair:result}
   }
   if(action==='preview'){
     active(b.id)
     const report=measure(p,a,pair)
     return {report:validate({...report,rating:b.rating??'skip',issue:b.issue??'skip'})}
   }
   if(action==='save'){
     confirm()
     const report=validate(b.report)
     active(report.id)
     const fresh={...measure(p,a,pair),rating:report.rating,issue:report.issue}
     requireValue(equal(report,fresh),'预览后任务或操作有变更，请重新预览。')
     store.exec('BEGIN IMMEDIATE')
     try{
       insert(project,fresh,'local')
       stop.run(project,a.id)
       store.exec('COMMIT')
     }catch(e){store.exec('ROLLBACK');throw e}
     return {report:fresh}
   }
   if(action==='read'||action==='remove'){
     const row=read.get(project,b.id)
     requireValue(row,'未找到此项目的反馈。')
     if(action==='read')return decode(row)
     confirm()
     store.prepare('DELETE FROM reports WHERE project=? AND id=?').run(project,b.id)
     return {ok:true}
   }
   if(action==='check'){
     const report=validate(b.report)
     requireValue(report.id!==a?.id,'请先结束当前观察。')
     const found=read.get(project,report.id)
     if(found){
       requireValue(equal(report,decode(found).report),'编号冲突，已有同编号的其他内容。')
       return {duplicate:true}
     }
     for(const [key,item] of staged)if(item.until<Date.now())staged.delete(key)
     if(staged.size>=64)staged.delete(staged.keys().next().value)
     const stage=randomUUID()
     staged.set(stage,{project,report:structuredClone(report),until:Date.now()+300000})
     return {stage,report}
   }
   if(action==='import'){
     confirm()
     const item=staged.get(b.stage)
     requireValue(item?.project===project&&item.until>Date.now(),'预览已失效，请重新选择文件。')
     insert(project,item.report,'import')
     staged.delete(b.stage)
     return {ok:true}
   }
   throw Error('未知内测操作。')
 }
 return {call,decision,markSample,close(){staged.clear();store.close()}}
}
