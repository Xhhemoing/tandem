import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {required,entry} from './store.mjs'
import {documentAction} from './documents.mjs'
import {openHub,serveHub} from './team-hub.mjs'
import {localGuest} from './guest.mjs'

// Nothing in links.sqlite is in a portable project or available to pickup keys.
// The embedded hub and each remote hub see only the explicit fields below.
const settings=['audience','reviewers','writers','automation','capability']
const versioned=['task','base','epoch']
const fields = {
 guestcard:[...versioned,'title','text','confirmed','hours','mode','proposal','portable'],guestimport:['task','receipt'],
 guestinvite:[...versioned,'title','text','confirmed','hours','mode','proposal'],guestlist:['task'],guestclose:['task','id'],
 create:['name','display'],join:['code','display'],state:[],invite:['role'],revoke:['member'],
 task:['title','body','assignee',...settings],claim:versioned,assign:[...versioned,'assignee'],
 propose:[...versioned,'text','note'],accept:[...versioned,'proposal'],reject:[...versioned,'proposal','reason'],
 profile:['capabilities'],access:[...versioned,...settings],live:['task','seen','editing'],leave:['task'],
 app:['task','seen'],appinstall:[...versioned,'seq','text','confirmed'],
 appsave:[...versioned,'row','rev','version','values','changes'],appaction:[...versioned,'row','rev','version','step'],
 apparchive:[...versioned,'row','rev','version','archived'],
 draft:[...versioned,'version','text'],comment:[...versioned,'version','note'],resolve:[...versioned,'comment','resolved']
}
function endpoint(s){
 let u
 try{u=new URL(s)}catch{}
 if(!u || u.username || u.password || u.search || u.hash ||
   !(u.protocol==='https:' || u.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(u.hostname)))
   throw Error('请输入 HTTPS 中心地址，只有本机允许 HTTP。')
 return u.href.replace(/\/+$/,'')
}
async function remote(url,action,body,token){
 let r
 try{
  r=await fetch(url+'/v1/'+action,{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
   body:JSON.stringify(body)
  })
 }catch{throw Error('无法连接协作中心。请检查地址和托管设备的运行状态。')}
 const bytes=[]
 let size=0
 for await(const piece of r.body){
   if((size+=piece.length)>32*1024*1024)throw Error('团队项目过大，请拆分任务。')
   bytes.push(piece)
 }
 let result
 try{result=JSON.parse(Buffer.concat(bytes).toString())}catch{throw Error('无法读取中心响应，请核对地址。')}
 if(!r.ok){
   if(action==='guarded'&&r.status===404)throw Error('操作不可用，请确认任务权限和中心版本。受限请求不会降级到旧版。')
   throw Error(typeof result?.error==='string'?result.error.slice(0,140):'中心拒绝操作，请检查权限和版本。')
 }
 return result
}

export function collaboration(dir,db,address){
 const hub=openHub(join(dir,'team-hub'),{ephemeralGuests:true})
 const guest=localGuest(hub)
 const store=new DatabaseSync(join(dir,'links.sqlite'))
 store.exec(`CREATE TABLE IF NOT EXISTS links(project TEXT PRIMARY KEY, url TEXT, token TEXT, room TEXT, name TEXT, member TEXT);
 CREATE TABLE IF NOT EXISTS origins(project TEXT, room TEXT, task TEXT, job TEXT, rev INTEGER, PRIMARY KEY(project, room, task));`)
 const get=k=>store.prepare('SELECT * FROM links WHERE project=?').get(k)
 const origins=(k,room)=>store.prepare('SELECT task,job,rev FROM origins WHERE project=? AND room=?').all(k,room)
 const pending=new Set()
 // Seed only on an explicit request, through the same permission and revision checks.
 function sample(en){
   const name=en?'Launch review · Sample team':'发布前复核 · 示例团队'
   const project=db.add(name)
   const owner=hub.dispatch('create',{name,display:en?'Me':'我'})
   const {code}=hub.dispatch('invite',{role:'editor'},owner.token)
   const other=hub.dispatch('join',{display:en?'Lin (sample)':'林舟（示例）',code})
   const post=(title,body,assignee='')=>hub.dispatch('task',{title,body,assignee},owner.token).id
   let task
   if(en){
    post('Check the Windows setup','Open the portable build on a clean computer. Record each step and anything that blocks you.')
    post('Write a beta invitation','Invite six people with different agents. Explain how to join, what to bring and how to submit a reviewable revision in under 150 words.',owner.member.id)
    task=post('Check the interview schedule','Six interviews, 30 minutes each.\n120 minutes for interviews and 30 minutes for notes.\nFinish at 16:30.',other.member.id)
    hub.dispatch('propose',{task,base:1,text:'Six interviews, 30 minutes each.\n180 minutes for interviews and 30 minutes for notes.\nStart at 14:00 and finish at 17:30.',
      note:'The first schedule missed two interviews. The revision includes all six and gives the start time.'},other.token)
   }else{
   post('复查 Windows 安装步骤','在一台没有开发环境的电脑上打开便携包。记录从解压到第一份成果之间需要的步骤，标出卡住的地方。')
   post('起草内测邀请','邀请 6 位使用不同 Agent 的同伴参加内测。\n\n请说明怎样加入、需要带什么材料，以及怎样提交一份可复核的修改。请控制在 150 字以内。',owner.member.id)
   task=post('核对首轮访谈排期','首轮共 6 人，每场 30 分钟。\n访谈共 120 分钟，预留半小时整理。\n预计 16:30 完成。',other.member.id)
   hub.dispatch('propose',{task,base:1,text:'首轮共 6 人，每场 30 分钟。\n访谈共 180 分钟，预留半小时整理。\n14:00 开始，预计 17:30 完成。',
     note:'示例提案。原排期漏算了两位参与者，补齐时长并标明开始时间。'},other.token)
   }
   store.prepare('INSERT INTO links VALUES(?,?,?,?,?,?)').run(project,'',owner.token,owner.room.id,name,owner.member.id)
   return {project,task}
 }
 async function api(action,b){
  const k=b.project
  db.read(k)
  if(action==='sample')return sample(b.language==='en')
  const link=get(k)
  const connect=async(url,method,input,key)=>{
    const body={}
    for(const field of fields[method])if(input[field]!==undefined)body[field]=input[field]
    // The old /task route would silently ignore a restricted audience. Do
    // not fall back to it, even if the center was downgraded mid-session.
    if(url&&(method==='task'&&settings.some(k=>Object.hasOwn(body,k))||
      ['claim','propose','assign','accept','reject'].includes(method)&&(body.epoch!==undefined||body.reason!==undefined))){
      return remote(url,'guarded',{op:method,...body},key)
    }
    return url?remote(url,method,body,key):hub.dispatch(method,body,key)
  }
  if(action==='info')return {connected:!!link,room:link?.name,local:link?!link.url:undefined}
  if(action==='summary'&&!link)return {connected:false}
  if(action==='create'||action==='join'){
    if(link||pending.has(k))throw Error('这个项目已连接团队或正在连接，请新建项目。')
    const url=action==='create'&&!b.url?'':endpoint(b.url)
    pending.add(k)
    try{
      const target=url===address()?'':url
      const result=await connect(target,action,b,action==='create'&&target?required(b.admin,1024):'')
      const key=required(result?.token,4096),room=result.room,member=result.member
      store.prepare('INSERT INTO links VALUES(?,?,?,?,?,?)').run(k,target,key,required(room.id,128),required(room.name,128),required(member.id,128))
      return {room:{id:room.id,name:room.name},member:{id:member.id,display:member.display,role:member.role}}
    }finally{pending.delete(k)}
  }
  if(!link)throw Error('请先连接团队项目。')
  if(action==='forget'){
    if(b.confirm!==link.room)throw Error('请确认要断开的团队。')
    store.prepare('DELETE FROM links WHERE project=?').run(k)
    return {ok:true}
  }
  const send=async(method,input=b)=>{
    const result=await connect(link.url,method,input,link.token)
    if(get(k)?.token!==link.token)throw Error('团队身份发生变化，请刷新后重试。')
    return result
  }
  if(action==='guestcard'){
    const {fragment,expires,id}=await send(action)
    if(typeof fragment!=='string'||!/^[A-Za-z0-9_-]{20,1800}$/.test(fragment))throw Error('请升级团队中心后重试。')
    return {url:'https://xhhemoing.github.io/tandem/review.html#'+fragment,expires,id}
  }
  if(action==='guestinvite'){
    const url=link.url||await guest.start()
    const {code,expires,id}=await send(action)
    if(typeof code!=='string'||!/^[a-f0-9]{48}$/.test(code))throw Error('请升级团队中心后重试。')
    return {url:url+'/guest/#'+code,expires,id}
  }
  if(action==='invite'){
    const {code,expires}=await send(action)
    return {code,expires,url:link.url||address()}
  }
  if(action==='state'||action==='apply'||action==='attach'||action==='summary'){
    const state=await send('state')
    if(state.room?.id!==link.room||state.me?.id!==link.member||get(k)?.token!==link.token)throw Error('团队身份发生变化，请刷新后重试。')
    if(action==='summary'){
      const todo=state.tasks.filter(t=>t.status==='review'?(t.permissions?.review??(state.me.role==='owner'||t.creator===state.me.id)):
        t.status==='claimed'&&t.assignee===state.me.id)
      const next=todo.find(t=>t.status==='review')||todo[0]||state.tasks[0]
      return {connected:true,name:state.room.name,todo:todo.length,
        next:next?{id:next.id,title:next.title,status:next.status}:null}
    }
    const source=origins(k,link.room).filter(x=>state.tasks.some(t=>t.id===x.task))
    if(action==='state')return {...state,local:!link.url,url:link.url||address(),origins:source}
    const task=state.tasks.find(t=>t.id===b.task)
    if(!task||task.rev!==b.base||b.epoch!==undefined&&b.epoch!==task.epoch)throw Error('任务有更新，请刷新团队后重试。')
    if(action==='apply'){
      const origin=source.find(t=>t.task===task.id)
      if(!origin||task.status!=='accepted')throw Error('请先采纳与本机文稿关联的提案。')
      const args={project:k,job:origin.job}
      const doc=documentAction(db,args).document
      if(doc.versions.at(-1).text!==task.body){
        const {document}=documentAction(db,{...args,action:'save',rev:origin.rev,text:task.body},
          {room:link.room,task:task.id,base:task.rev,epoch:task.epoch,restricted:Array.isArray(task.audience)})
        store.prepare('UPDATE origins SET rev=? WHERE project=? AND room=? AND task=?').run(document.rev,k,link.room,task.id)
      }
      return {job:origin.job}
    }
    return db.edit(k,p=>{
      p.teamRefs??={}
      const match=p.entries.find(e=>{
        const ref=p.teamRefs[e.id]
        return ref?.room===link.room && ref.task===task.id && ref.base===task.rev && ref.epoch===task.epoch &&
          ref.restricted===Array.isArray(task.audience) && e.text===task.body
      })
      if(match)return {id:match.id}
      const row=entry({title:('团队 · '+task.title).slice(0,160),text:task.body,origin:'团队任务 · 第 '+task.rev+' 版'})
      p.entries.unshift(row)
      p.teamRefs[row.id]={room:link.room,task:task.id,base:task.rev,epoch:task.epoch,restricted:Array.isArray(task.audience)}
      return {id:row.id}
    })
  }
  if(!Object.hasOwn(fields,action))throw Error('未知的团队操作。')
  if(action==='task' && b.source){
    const doc=documentAction(db,{project:k,job:b.source.job}).document
    if(doc.rev!==b.source.rev)throw Error('原文有更新，请重新选择要分享的版本。')
    const {id}=await send('task')
    store.prepare('INSERT INTO origins VALUES(?,?,?,?,?)').run(k,link.room,id,b.source.job,doc.rev)
    return {id}
  }
  return send(action)
 }
 return {api,serve:(req,res)=>serveHub(hub,req,res),close:()=>{guest.close();hub.close();store.close()}}
}
