// A private project hub. This database has no access to local jobs, CLI tools or AIN.
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {createServer} from 'node:http'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {appMutations,sharedApps} from './shared-app.mjs'
import {guestActions,reviews,serveGuest} from './guest.mjs'

const id=randomUUID
const fingerprint=s=>createHash('sha256').update(s).digest('hex')
const timestamp=()=>new Date().toISOString()
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})}
const denied=()=>fail(403,'没有执行此操作的项目权限。')
const missing=()=>fail(404,'当前项目没有这条记录。')
const stale=()=>fail(409,'任务已变更，请刷新后再操作。')
const unauthorized=()=>fail(401,'项目身份无效或已被移除，请重新加入。')
const invitationError=()=>fail(403,'邀请码无效、已使用或已过期。')
const capacity=()=>fail(409,'项目容量已满，请另建项目。')
const legacyChanges=new Set(['task','claim','propose','assign','accept','reject'])
const liveChanges=new Set(['draft','comment','resolve'])
const actions=new Set(['create','join','state','invite','revoke','profile','access','live','leave','app',...appMutations,...liveChanges,...legacyChanges])
const capabilities=['general','research','writing','code','audit']
for(const key of guestActions)actions.add(key)
const bad=()=>fail(400,'任务权限、协作能力或输入格式不正确。')

function text(value,max,keep=false){
  if(typeof value!=='string'||!value.trim()||value.length>max||!value.isWellFormed()||value.includes('\0'))
    fail(400,'内容为空、格式错误或超过 '+max+' 字符。')
  if(keep)return value
  if(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value))fail(400,'名称或标题中包含控制字符。')
  return value.trim()
}

function member(s,who){
  const found=s.members.find(m=>m.id===who)
  if(!found)missing()
  return found
}
function assignee(s,task,who){
  if(who==='')return ''
  const found=member(s,who)
  if(!rights(task,found).edit)denied()
  return found.id
}

function rights(task,m){
  const manage=m.role==='owner'||task.creator===m.id
  const read=manage||task.audience===null||task.audience.includes(m.id)
  const edit=read&&m.role!=='viewer'&&(manage||task.writers===null||task.writers.includes(m.id))
  const review=manage||read&&task.reviewers.includes(m.id)&&m.id!==task.assignee
  const comment=read&&(m.role!=='viewer'||task.reviewers.includes(m.id))
  return {read,manage,review,edit,comment,propose:edit&&task.status==='claimed'&&m.id===task.assignee,
    claim:edit&&task.status==='open'&&!task.assignee}
}
function defaults(t){
  return {epoch:1,audience:null,writers:null,reviewers:[],capability:'general',automation:false,...t}
}
function scope(s,item,b){
  function list(key){
    const values=b[key]===undefined?item[key]:b[key]
    if(values===null&&key!=='reviewers')return null
    if(!Array.isArray(values)||values.length>50)bad()
    for(const value of values){
      const m=member(s,value)
      if(key!=='audience'&&!rights(item,m).read)denied()
      if(key==='writers'&&m.role==='viewer')denied()
    }
    return [...new Set(values)]
  }
  item.audience=list('audience')
  item.reviewers=list('reviewers')
  item.writers=list('writers')
  if(b.capability!==undefined){
    if(!capabilities.includes(b.capability))bad()
    item.capability=b.capability
  }
  if(b.automation!==undefined){
    if(typeof b.automation!=='boolean')bad()
    item.automation=b.automation
  }
}
function visibleTask(s,me,key){
  const item=s.tasks.find(t=>t.id===key)
  if(!item||!rights(item,me).read)missing()
  return item
}

// A proposal may later appear twice more, in versions and as current body.
// Reserve that space on admission, so approval/removal always remain possible.
function reserve(s,...values){
  s.used+=Buffer.byteLength(JSON.stringify(values),'utf8')
  if(s.used>2500000)capacity()
}

function reassign(task,to){
  for(const p of task.proposals)if(p.status==='pending')p.status='stale'
  task.assignee=to
  task.status=to?'claimed':'open'
  task.updated=timestamp()
}

function changeTask(s,actor,action,b){
  if(action==='task'){
    if(actor.role==='viewer')denied()
    if(s.tasks.length>=200)capacity()
    const title=text(b.title,160),body=text(b.body,140000,true)
    reserve(s,title,body)
    const item=defaults({id:id(),title,body,creator:actor.id,rev:1,proposals:[],
      versions:[{rev:1,text:body,author:actor.id}]})
    scope(s,item,b)
    reassign(item,assignee(s,item,b.assignee??''))
    s.tasks.unshift(item)
    return {id:item.id}
  }
  const task=visibleTask(s,actor,b.task)
  const pos=s.tasks.indexOf(task)
  const perm=rights(task,actor)
  if(actor.role==='viewer'&&!(perm.review&&['accept','reject'].includes(action)))denied()
  if(b.epoch!==undefined&&task.epoch!==b.epoch)stale()
  if(action==='access'){
    if(!perm.manage)denied()
    if(task.rev!==b.base||task.epoch!==b.epoch)stale()
    scope(s,task,b)
    if(task.assignee&&!rights(task,member(s,task.assignee)).edit){
      if(task.status==='accepted')task.assignee=''
      else reassign(task,'')
    }
  }else if(action==='claim'){
    if(!perm.edit)denied()
    if(b.base!==undefined&&b.base!==task.rev)stale()
    if(task.status!=='open'||task.assignee)stale()
    reassign(task,actor.id)
  }else{
    if(task.rev!==b.base)stale()
    if(action==='propose'){
      if(task.assignee!==actor.id||!perm.edit)denied()
      if(task.status!=='claimed')stale()
      if(task.proposals.length>=100||s.proposalCount>=2000)capacity()
      const draft=text(b.text,140000,true)
      const note=b.note==null||b.note===''?'':text(b.note,4000,true)
      reserve(s,draft,note)
      s.proposalCount++
      task.proposals.push({id:id(),author:actor.id,base:task.rev,text:draft,note,status:'pending'})
      task.status='review'
    }else{
      if(action==='assign'){
        if(!perm.manage)denied()
        reassign(task,assignee(s,task,b.assignee))
      }else{
        if(!perm.review)denied()
        const p=task.proposals.find(x=>x.id===b.proposal)
        if(task.status!=='review'||!p||p.status!=='pending'||p.base!==task.rev||p.author!==task.assignee)stale()
        if(action==='accept'){
          task.rev++
          task.body=p.text
          task.versions.push({rev:task.rev,text:p.text,author:p.author})
          p.status='accepted'
          task.status='accepted'
        }else if(action==='reject'){
          if(b.reason!=null&&b.reason!==''){
            p.reason=text(b.reason,4000,true)
            reserve(s,p.reason)
          }
          p.status='rejected'
          task.status='claimed'
        }else missing()
      }
    }
  }
  if(action!=='propose')task.epoch++
  task.updated=timestamp()
  s.tasks.splice(pos,1)
  s.tasks.unshift(task)
  return action==='propose'?{id:task.proposals.at(-1).id}:{rev:task.rev}
}

export function openHub(dir,{ephemeralGuests=false}={}){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const db=new DatabaseSync(join(dir,'team-hub.sqlite'))
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials(
      digest TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id),
      member TEXT NOT NULL, UNIQUE(room,member));
    CREATE TABLE IF NOT EXISTS invites(
      digest TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id),
      role TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS invite_expiry ON invites(expires);
    CREATE INDEX IF NOT EXISTS invite_room ON invites(room);
    CREATE TABLE IF NOT EXISTS drafts(
      task TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), data TEXT NOT NULL);
  `)
  const shared=sharedApps(db)
  const load=key=>{
    const s=JSON.parse(db.prepare('SELECT data FROM rooms WHERE id=?').get(key).data)
    s.room.protocol=2
    s.room.apps=true
    s.room.guest=true
    s.tasks=s.tasks.map(defaults)
    for(const m of s.members)m.capabilities??=[]
    return s
  }
  const guests=reviews(db,{load,text,rights})
  // The embedded guest listener gets a fresh loopback origin each launch.
  // Standalone HTTPS hubs keep their links across restarts.
  if(ephemeralGuests)guests.endLocalSession()
  const readDraft=db.prepare('SELECT data FROM drafts WHERE room=? AND task=?')
  const writeDraft=db.prepare('INSERT OR REPLACE INTO drafts (room,task,data) VALUES (?,?,?)')
  const presence=new Map()
  function peers(s,task,me,b){
    const now=Date.now()
    for(const [key,p] of presence)if(p.until<=now)presence.delete(key)
    const key=task.id+':'+me.id
    presence.set(key,{task:task.id,id:me.id,until:now+12000,editing:b.editing===true&&rights(task,me).edit})
    return [...presence.values()].filter(p=>p.task===task.id&&s.members.some(m=>m.id===p.id&&rights(task,m).read))
      .map(({id,editing})=>({id,editing}))
  }
  function promote(s,task,previous){
    const row=readDraft.get(s.room.id,task.id)
    if(!row)return
    const draft=JSON.parse(row.data)
    // Preserve divergent work. Only a clean working copy follows the accepted revision.
    if(draft.text===task.body||(draft.base===task.rev-1&&draft.text===previous)){
      draft.text=task.body
      draft.base=task.rev
      draft.version++;draft.seq++
      draft.author=task.versions.at(-1).author;draft.updated=timestamp()
      writeDraft.run(s.room.id,task.id,JSON.stringify(draft))
    }
  }
  function live(s,me,action,b){
    const task=visibleTask(s,me,b.task)
    const perm=rights(task,me)
    if(action==='leave'){
      presence.delete(task.id+':'+me.id)
      return {}
    }
    const row=readDraft.get(s.room.id,task.id)
    const draft=row?JSON.parse(row.data):{
      base:task.rev,version:0,text:task.body,seq:0,comments:[],author:task.versions.at(-1).author,updated:task.updated}
    if(action==='live'){
      const people=peers(s,task,me,b)
      return {rev:task.rev,epoch:task.epoch,permissions:perm,people,
        ...(b.seen===draft.seq?{seq:draft.seq,version:draft.version,base:draft.base}:draft)}
    }
    if(action==='draft'?!perm.edit:!perm.comment)denied()
    if(b.base!==task.rev||b.epoch!==task.epoch)stale()
    const at=timestamp()
    let result={}
    if(action==='draft'){
      if(b.version!==draft.version)stale()
      if(typeof b.text!=='string'||b.text.length>140000||!b.text.isWellFormed()||b.text.includes('\0'))bad()
      draft.version++;draft.author=me.id;draft.updated=at
      draft.text=b.text;draft.base=task.rev
    }else if(action==='comment'){
      if(b.version!==draft.version)stale()
      if(draft.comments.length>=100)fail(409,'共稿留言已满，请另建任务。')
      const note=text(b.note,2000,true)
      const c={id:id(),author:me.id,note,at,version:draft.version,resolved:false}
      draft.comments.push(c)
      result.id=c.id
    }else{
      const c=draft.comments.find(x=>x.id===b.comment)
      if(!c)missing()
      if(c.author!==me.id&&!perm.manage&&task.assignee!==me.id)denied()
      if(typeof b.resolved!=='boolean')bad()
      c.resolved=b.resolved
    }
    draft.seq++
    writeDraft.run(s.room.id,task.id,JSON.stringify(draft))
    return {...result,version:draft.version,seq:draft.seq}
  }
  function add(s,display,role){
    if(s.members.length>=50)capacity()
    const name=text(display,40)
    const comparable=v=>v.normalize('NFKC').toLowerCase()
    if(s.members.some(x=>comparable(x.display)===comparable(name)))fail(409,'项目中已有同名成员，请换个名字。')
    const member={id:id(),display:name,role,capabilities:[]}
    const token=randomBytes(32).toString('hex')
    s.members.push(member)
    db.prepare('INSERT INTO credentials VALUES (?,?,?)').run(fingerprint(token),s.room.id,member.id)
    return {token,member,room:s.room}
  }
  function invite(s,role){
    if(!['editor','viewer'].includes(role))fail(400,'请选择编辑或只读身份。')
    db.prepare('DELETE FROM invites WHERE expires<=?').run(Date.now())
    if(db.prepare('SELECT count(*) AS n FROM invites WHERE room=?').get(s.room.id).n>=100)
      fail(409,'可用邀请过多，请等待已发邀请过期。')
    const code=randomBytes(24).toString('hex'),expires=Date.now()+86400000
    db.prepare('INSERT INTO invites VALUES (?,?,?,?)').run(fingerprint(code),s.room.id,role,expires)
    return {code,expires:new Date(expires).toISOString()}
  }
  function revoke(s,who){
    const member=s.members.find(m=>m.id===who)
    if(!member)missing()
    if(member.role==='owner')denied()
    db.prepare('DELETE FROM credentials WHERE room=? AND member=?').run(s.room.id,who)
    guests.revoke(s.room.id,who)
    s.members.splice(s.members.indexOf(member),1)
    for(const t of s.tasks){
      let changed=false
      for(const field of ['audience','reviewers','writers']){
        if(t[field]?.includes(who)){t[field]=t[field].filter(x=>x!==who);changed=true}
      }
      if(t.assignee===who){
        if(t.status==='accepted')t.assignee=''
        else reassign(t,'')
        changed=true
      }
      if(changed){t.epoch++;t.updated=timestamp();guests.stale(s.room.id,t)}
      presence.delete(t.id+':'+who)
    }
    return {}
  }
  function apply(action,b,token){
    if(['guestclaim','guestread','guestreply'].includes(action))return guests.visit(action,b,token)
    let s,me,result
    if(action==='create'){
      // This branch is for the trusted embedding host. HTTP create is separately guarded below.
      if(token)denied()
      s={room:{id:id(),name:text(b.name,64),protocol:2,apps:true,guest:true},members:[],tasks:[],events:[],used:0,proposalCount:0}
      db.prepare('INSERT INTO rooms VALUES (?,?)').run(s.room.id,JSON.stringify(s))
      result=add(s,b.display,'owner')
      me=result.member
    }else if(action==='join'){
      if(typeof b.code!=='string'||!/^[a-f0-9]{48}$/.test(b.code))invitationError()
      const key=fingerprint(b.code)
      const entry=db.prepare('SELECT * FROM invites WHERE digest=?').get(key)
      if(!entry||entry.expires<=Date.now())invitationError()
      s=load(entry.room)
      result=add(s,b.display,entry.role)
      me=result.member
      db.prepare('DELETE FROM invites WHERE digest=?').run(key)
    }else{
      if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))unauthorized()
      const entry=db.prepare('SELECT room,member FROM credentials WHERE digest=?').get(fingerprint(token))
      if(!entry)unauthorized()
      s=load(entry.room)
      me=s.members.find(m=>m.id===entry.member)
      if(!me)unauthorized()
      if(action==='state'){
        const {room,members}=s
        const tasks=s.tasks.filter(t=>rights(t,me).read).map(t=>({...t,permissions:rights(t,me),
          ...(rights(t,me).manage?{guestReplies:guests.count(room.id,t.id)}:{})}))
        const ids=new Set(tasks.map(t=>t.id))
        const events=s.events.filter(e=>!e.task||ids.has(e.task))
        return {room,me,members,tasks,events}
      }
      if(guestActions.includes(action))return guests.manage(action,b,s,me,visibleTask(s,me,b.task))
      if(action==='live'||action==='leave')return live(s,me,action,b)
      if(action==='app'||appMutations.includes(action)){
        const task=visibleTask(s,me,b.task)
        result=shared(action,b,s.room.id,task,me.id,rights(task,me))
        if(action==='app')return result
        if(action==='appinstall')task.hasApp=true
      }else if(action==='invite'||action==='revoke'){
        if(me.role!=='owner')denied()
        result=action==='invite'?invite(s,b.role):revoke(s,b.member)
      }else if(action==='profile'){
        if(me.role==='viewer')denied()
        if(!Array.isArray(b.capabilities)||b.capabilities.length>10||b.capabilities.some(c=>!capabilities.includes(c)))bad()
        me.capabilities=[...new Set(b.capabilities)]
        result={capabilities:me.capabilities}
      }else if(liveChanges.has(action)){
        result=live(s,me,action,b)
        if(action==='draft'&&s.events[0]?.action==='draft'&&s.events[0].actor===me.id&&s.events[0].task===b.task)return result
      }else{
        const previous=action==='accept'?visibleTask(s,me,b.task).body:null
        result=changeTask(s,me,action,b)
        if(action!=='task')guests.stale(s.room.id,s.tasks.find(t=>t.id===b.task))
        if(action==='accept')promote(s,visibleTask(s,me,b.task),previous)
      }
    }
    const task=action==='task'?result.id:legacyChanges.has(action)||action==='access'||liveChanges.has(action)||appMutations.includes(action)?b.task:''
    s.events.unshift({actor:me.id,action,task,at:timestamp()})
    s.events.splice(100)
    db.prepare('UPDATE rooms SET data=? WHERE id=?').run(JSON.stringify(s),s.room.id)
    return result
  }
  function dispatch(action,b={},token){
    if(!actions.has(action))missing()
    if(!b||typeof b!=='object'||Array.isArray(b))fail(400,'请求应为 JSON 对象。')
    // Check membership, consume invites and change state in one transaction across all processes.
    db.exec(['state','live','leave','app','guestread'].includes(action)?'BEGIN':'BEGIN IMMEDIATE')
    try{
      const result=apply(action,b,token)
      db.exec('COMMIT')
      return result
    }catch(e){
      db.exec('ROLLBACK')
      throw e
    }
  }
  return {dispatch,close(){
    try{if(ephemeralGuests)guests.endLocalSession()}finally{db.close()}
  }}
}

export async function serveHub(hub,req,res,admin=''){
  function reply(status,data){
    if(!req.complete)req.resume()
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"})
    res.end(JSON.stringify(data))
  }
  try{
    if(req.headers.origin!==undefined)fail(403,'项目中心仅接受客户端请求。')
    const action=/^\/v1\/([a-z]+)$/.exec(req.url)?.[1]
    if(['guestclaim','guestread','guestreply'].includes(action))missing()
    if(req.method!=='POST'||!actions.has(action)&&action!=='guarded')missing()
    const token=/^Bearer ([^\s]+)$/i.exec(req.headers.authorization||'')?.[1]
    if(action==='create'){
      if(!admin||!token||!timingSafeEqual(Buffer.from(fingerprint(token)),Buffer.from(fingerprint(admin))))denied()
    }
    if(!/^application\/json\s*(?:;|$)/i.test(req.headers['content-type']||''))fail(415,'请使用 JSON 请求。')
    const max=1024*1024
    if(Number(req.headers['content-length'])>max)fail(413,'请求内容过大。')
    let size=0
    const chunks=[]
    for await(const chunk of req.iterator({destroyOnReturn:false})){
      if((size+=chunk.length)>max)fail(413,'请求内容过大。')
      chunks.push(chunk)
    }
    let b
    try{b=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}
    catch{fail(400,'请求应为 UTF-8 JSON。')}
    // An older center must reject the entire request instead of ignoring a
    // confidentiality setting or task generation it cannot enforce.
    if(action==='guarded'&&!legacyChanges.has(b?.op))bad()
    reply(200,hub.dispatch(action==='guarded'?b.op:action,b,action==='create'?undefined:token))
  }catch(e){
    if(!res.destroyed)reply(e.status||500,{error:e.status?e.message:'项目中心暂时不可用。'})
  }
}

export function createHubServer({dir,admin}){
  const hub=openHub(dir)
  const server=createServer({requestTimeout:15000,headersTimeout:10000},
    (req,res)=>req.url.startsWith('/guest/')?serveGuest(hub,req,res):serveHub(hub,req,res,admin))
  server.once('close',()=>hub.close())
  return server
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const dir=resolve(process.env.TANDEM_HUB_HOME||join(homedir(),'.tandem-hub'))
  const port=Number(process.env.TANDEM_HUB_PORT||43969)
  const admin=process.env.TANDEM_HUB_ADMIN||''
  const server=createHubServer({dir,admin})
  server.on('error',()=>{console.error('无法启动项目中心，请检查端口和数据目录。');process.exitCode=1})
  server.listen(port,'127.0.0.1',()=>{
    console.log('并肩项目中心 http://127.0.0.1:'+server.address().port)
    if(!admin)console.log('未配置 TANDEM_HUB_ADMIN，已停用远程创建项目。')
  })
  for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>server.close())
}
