import {sheetFor,sheetSummary,sheetValues} from './web/sheet.js'
import http from 'node:http'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {coordinator,prepare} from './work.mjs'
import {dbAt,home,required,entry,findJob,summary,publicJob,now} from './store.mjs'
import {discoverLocal,readSkill,listThreads,readThread} from './connect.mjs'
import {runEngine,discoverEngines} from './engines.mjs'
import {builtins,methodText} from './methods.mjs'
import {documentAction,documentMaterial,exportDocuments} from './documents.mjs'
import {restoreProject} from './portable.mjs'
import {discoverFramework,runFramework} from './framework.mjs'
import {collaboration} from './collaboration.mjs'
import {ainLink} from './ain-link.mjs'
import {localNetwork} from './ain-local.mjs'
import {t3Link} from './t3-link.mjs'
import {agents,duty,reviewNote} from './duty.mjs'
import {learning} from './learning.mjs'
import {extensions} from './extensions.mjs'
import {beta} from './beta.mjs'
import {crewEngines} from './crew.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
const viewable={'/':'index.html','/ui.js':'ui.js','/review.js':'review.js','/sheet.js':'sheet.js','/workspace.js':'workspace.js','/style.css':'style.css'}
const mime={'/':'text/html','/ui.js':'text/javascript','/review.js':'text/javascript','/sheet.js':'text/javascript','/workspace.js':'text/javascript','/style.css':'text/css'}
for(const file of ['lab.html','lab.js','lab.css','model-run.json','arithmetic-run.json']){
 viewable['/'+file]='../site/'+file
 mime['/'+file]={'html':'text/html','js':'text/javascript','css':'text/css','json':'application/json'}[file.split('.').pop()]
}
for(const file of ['teams.js','teams.css','ain-link.js','ain-link.css','t3-link.js','live.js','live.css',
 'shared-app.js','shared-app.css','app-schema.js','beta.js','beta.css','crew.js','crew.css','guest-panel.js','qrcode.js',
 'locale.js','i18n-core.js','i18n-sdk.js','i18n-more.js','i18n-learning.js','arithmetic.js',
 'learning.js','learning.css','extensions.js','extensions.css','manifest.js','sdk.js','sdk-ui.js','sdk-demo.js','duty.js','duty.css']){
 viewable['/'+file]=file
 mime['/'+file]=file.endsWith('.css')?'text/css':'text/javascript'
}
function openBrowser(url){
 const [cmd,args]=process.platform==='win32'?[join(process.env.SystemRoot,'System32','rundll32.exe'),['url.dll,FileProtocolHandler',url]]:
  process.platform==='darwin'?['/usr/bin/open',[url]]:['xdg-open',[url]]
 const p=spawn(cmd,args,{stdio:'ignore',detached:true,windowsHide:true})
 p.on('error',()=>console.log('在浏览器中打开 '+url)); p.unref()
}
export async function createApp({dir=home,cwd=process.env.TANDEM_PROJECT||root,port=0,worker=runEngine,localRunner=runFramework,engineCatalog=discoverEngines}={}){
 let prior
 try{prior=JSON.parse(readFileSync(join(dir,'local.json'),'utf8'))}catch{}
 if(Number.isSafeInteger(prior?.pid)&&prior.pid>0&&/^http:\/\/127\.0\.0\.1:\d+$/.test(prior.address)){
   let active=false
   try{
     process.kill(prior.pid,0)
     const r=await fetch(prior.address+'/',{redirect:'error',signal:AbortSignal.timeout(1200)})
     active=(await r.text()).includes('name="tandem-key"')
   }catch{}
   if(active)throw Object.assign(Error('此数据目录正在被另一个并肩实例使用。'),{code:'EADDRINUSE'})
 }
 const db=dbAt(dir)
 const streams=new Map()
 async function streamWorker(args){
   const {stageId,signal,project,jobId}=args
   const j=findJob(db.read(project),jobId)
   await guardJob(project,j)
   if(signal.aborted)throw Error('已停止。')
   const current={text:''}
   streams.set(stageId,current)
   try{
     const answer=await worker({...args,onPartial:text=>{
       if(!signal.aborted&&streams.get(stageId)===current)current.text=String(text).slice(-24000)
     }})
     if(j.crew?.methods?.some(m=>m.network))await guardJob(project,findJob(db.read(project),jobId))
     return answer
   }finally{if(streams.get(stageId)===current)streams.delete(stageId)}
 }
 const queue=coordinator(db,{runEngine:streamWorker,runFramework:localRunner,cwd,onStop:(project,id)=>grants.release(project,id)})
 const key=randomBytes(24).toString('hex'), pickup=randomBytes(24).toString('hex')
 let address='',authority='',catalog
 const team=collaboration(dir,db,()=>address),ain=localNetwork(dir,ainLink(dir)),t3=t3Link(dir)
 const lessons=learning(dir,db,ain,{worker,engineCatalog}),plugins=extensions(dir,db),grants=agents(db)
 const trial=beta(dir,db)
 function sample(project,kind){
   trial.markSample(project,kind)
   return {project}
 }
 const service=duty({db,team,queue,learning:lessons,available:async()=>[
    'external',...(await caps()).engines.filter(e=>e.available).map(e=>e.id)]})
 async function guardJob(project,j){
   if(j.duty||j.teamRef||j.teamRefs)await service.guard(project,j)
   await lessons.guardMethods(project,j.crew?.methods||[])
 }
 // Recording local experience may fail without undoing a completed user action.
 function capture(k,event){
   try{lessons.capture(k,event)}catch{console.warn('本地经验未保存，请检查项目存储。')}
 }
 const caps=async()=>{
  if(!catalog)catalog=Promise.all([discoverLocal(),engineCatalog(),discoverFramework()]).then(([local,engines,fw])=>({...local,skills:[...builtins,...local.skills],engines,features:fw.features}))
  return catalog
 }
 const status=pid=>{
   const projects=db.list()
   const p=db.read(projects.some(x=>x.id===pid)?pid:projects[0].id)
   return {projects,p:{...p,jobs:p.jobs.map(publicJob)}}
 }
 function waiting(p,ref,scope){
   const j=findJob(p,ref.job)
   const s=j.stages.find(x=>x.id===ref.step&&x.status==='waiting'&&x.attempt===ref.attempt)
   if(s&&grants.allowed(scope,p,j,s))return s
 }
 const external=async scope=>{
  const tasks=[]
  for(const {id} of db.list()){
    const p=db.read(id)
    for(const j of p.jobs)for(const s of j.stages)if(s.status==='waiting'&&grants.allowed(scope,p,j,s)){
      try{await guardJob(id,j)}catch{continue}
      if(!grants.allowed(scope,p,j,s))continue
      tasks.push({project:p.id,name:p.name,job:j.id,step:s.id,attempt:s.attempt,role:s.name,goal:j.goal})
    }
  }
  const latest=new Map()
  return tasks.filter(ref=>{
    if(!latest.has(ref.project))latest.set(ref.project,db.read(ref.project))
    const s=waiting(latest.get(ref.project),ref,scope)
    return s&&(!scope||!grants.held(s))
  })
 }
 async function api(route,b,scope){
  const k=b.project
  if(route==='crew/reassign'||route==='crew/resume'){
    const j=findJob(db.read(k),b.job)
    if(!j.crew||j.duty)throw Error('没有可操作的组队记录。')
    await guardJob(k,j)
    queue.crewAction(k,b.job,route.slice(5),b)
    return {ok:true}
  }
  if(route.startsWith('beta/'))return trial.call(route.slice(5),b)
  if(route==='team/sample'){
    const result=await team.api('sample',b)
    sample(result.project)
    return result
  }
  if(route==='team/reject'){
    const result=await team.api('reject',b)
    trial.decision(k,'reject')
    return result
  }
  if(route.startsWith('agent/'))return grants.call(route.slice(6),b)
  if(route.startsWith('duty/'))return service.call(route.slice(5),b)
  if(route==='learning/hints'){
    const {matches,pending}=await lessons.call('state',b)
    return {pending,matches:matches.map(({id,title})=>({id,title}))}
  }
  if(route.startsWith('learning/'))return lessons.call(route.slice(9),b)
  if(route.startsWith('extensions/'))return plugins.call(route.slice(11),b)
  if(route==='team/accept'){
    const before=await team.api('state',{project:k})
    const t=before.tasks.find(x=>x.id===b.task)
    const draft=t?.proposals.find(x=>x.id===b.proposal)
    const result=await team.api('accept',b)
    trial.decision(k,'accept')
    if(t&&draft)capture(k,{kind:'accepted',id:draft.id,title:t.title,before:t.body,after:draft.text,note:reviewNote(draft.note)})
    return result
  }
  if(route.startsWith('team/'))return team.api(route.slice(5),b)
  if(route.startsWith('ain/'))return ain.call(route.slice(4),b)
  if(route.startsWith('t3/'))return t3(route.slice(3),b)
  switch(route){
   case 'catalog':if(b.refresh)catalog=null;return caps()
   case 'state':return status(k)
   case 'changed':{
     const live={}
     if(streams.size&&b.job&&k){
       const j=db.read(k).jobs.find(t=>t.id===b.job)
       for(const s of j?.stages||[])if(s.status==='running'&&streams.get(s.id)?.text)live[s.id]=streams.get(s.id).text
     }
     return {projects:db.list(),live}
   }
   case 'quit':{
     if(lessons.busy?.()||db.list().some(row=>db.read(row.id).jobs.some(j=>j.state==='running')))throw Error('请先停止正在执行的任务。')
     setTimeout(close,180)
     break
   }
   case 'add':return {project:db.add(b.name)}
   case 'rename':db.edit(k,p=>{p.name=required(b.name,55)});break
   case 'session':db.edit(k,p=>{
     const root=findJob(p,b.job)
     if(root.previous)throw Error('请选择会话的第一轮')
     if(b.title!==undefined)root.title=required(b.title,100)
     if(typeof b.pinned==='boolean')root.pinned=b.pinned
     if(typeof b.archived==='boolean')root.archived=b.archived
   });break
   case 'sheet':return db.edit(k,p=>{
     const j=findJob(p,b.job),spec=sheetFor(j)
     if(!spec||j.state!=='done')throw Error('当前结果没有工作表')
     if((j.sheet?.rev||0)!==b.rev)throw Error('工作表已有更新，请重新打开')
     j.sheet={rev:b.rev+1,values:sheetValues(spec,b.values)}
     return j.sheet
   })
   case 'document':{
     const result=documentAction(db,b)
     const doc=result.document
     if(doc&&doc.rev!==b.rev&&['save','adopt','restore','comment'].includes(b.action)){
       const v=doc.versions.at(-1),comment=b.action==='comment'?doc.comments.at(-1):null
       capture(k,{kind:comment?'comment':'revision',id:b.job+'-'+doc.rev,title:findJob(db.read(k),b.job).goal,
         before:comment?comment.quote||'':doc.versions.at(-2)?.text||'',after:comment?'':v.text,note:comment?.note||''})
     }
     return result
   }
   case 'entry':{
    const row=entry(b.entry)
    db.edit(k,p=>{if(b.id){const n=p.entries.findIndex(e=>e.id===b.id)
      if(n<0)throw Error('内容已变更')
      p.entries[n]={...row,id:b.id}
      if(p.teamRefs&&![].concat(p.teamRefs[b.id]).some(r=>r?.restricted))delete p.teamRefs[b.id]
    }else p.entries.unshift(row)})
    return {id:b.id||row.id}
   }
   case 'remove':db.edit(k,p=>{p.entries=p.entries.filter(x=>x.id!==b.id);if(p.teamRefs)delete p.teamRefs[b.id]});break
   case 'preview':case 'run':{
    if(b.mode==='crew'&&(b.web||route==='run'&&b.approved!==true))throw Error('请先核对组队授权。组队不支持自动联网检索。')
    const c=b.mode==='desk'?{engines:[]}:await caps()
    if(b.mode==='framework'){
      const f=c.features.find(x=>x.id===b.feature)
      if(!f)throw Error('本机工具未安装')
      b.featureLabel=f.label
      b.memory=false;b.previous='';b.docs=[];b.skill=''
    }
    if(b.mode==='desk')b.skill=''
    let skill=''
    if(b.skill){
      b.skillName=c.skills.find(v=>v.id===b.skill)?.name
      if(!b.skillName)throw Error('没有找到该技能')
      skill=methodText(b.skill)||await readSkill(b.skill)
    }
    const methods=b.mode==='crew'&&b.crew?.verified===true?
      lessons.recall(k,required(b.goal,5000),{localOnly:true,verifiedOnly:true}).slice(0,2):[]
    if(b.mode==='crew'&&b.crew?.network){
      const network=await lessons.networkMethod(k,b.crew.network,required(b.goal,5000),route==='run')
      methods.splice(1)
      methods.push(network)
    }
    function build(p){
      const request={...b,document:undefined}
      const material=[]
      for(const m of methods)material.push({title:(m.origin==='ain'?'已核验的信息网方法 · 第 ':'已复现方法 · 第 ')+m.version+' 版',text:m.text})
      if(b.mode!=='framework'){
        if(b.docRef)material.push(documentMaterial(p,b.docRef.job,b.docRef.rev))
        if(b.sheetRef){
          const t=findJob(p,b.sheetRef.job),spec=sheetFor(t)
          if(!spec||!t.sheet||t.sheet.rev!==b.sheetRef.rev)throw Error('工作表有更新，请重新带入。')
          material.push({title:spec.title,text:sheetSummary(spec,t.sheet.values)})
        }
        if(b.branch){
          const t=findJob(p,b.branch.job),i=b.branch.index
          if(t.mode!=='team'||![0,1].includes(i)||t.stages[i].status!=='done')throw Error('没有这份独立意见')
          material.push({title:t.stages[i].name,text:t.stages[i].text})
        }
        if(material.length)request.document={title:'用户选中的工作区内容',text:material.map(v=>'## '+v.title+'\n'+v.text).join('\n\n')}
      }
      const j=prepare(p,request,skill)
      if(j.crew){
        if(!crewEngines(j.crew).every(x=>x==='external'||c.engines.some(e=>e.id===x&&e.available)))throw Error('组队包含未检测到的执行者。')
        j.crew.methods=methods.map(({id,version,title,network})=>({id,version,title,...(network?{network}:{})}))
      }
      const refs=new Map()
      function add(ref){
        if(Array.isArray(ref))return ref.forEach(add)
        if(ref)refs.set([ref.room,ref.task,ref.base,ref.epoch].join('/'),ref)
      }
      for(const id of j.docs||[])add(p.teamRefs?.[id])
      if(j.memory)for(const e of p.entries)if(e.kind==='memory')add(p.teamRefs?.[e.id])
      const sources=[j.previous,b.docRef?.job,b.branch?.job,b.sheetRef?.job]
      if(b.docRef){
        add(p.documentRefs?.[b.docRef.job])
        for(const version of p.documents?.find(d=>d.job===b.docRef.job)?.versions||[])sources.push(version.source)
      }
      for(const id of new Set(sources.filter(Boolean))){
        const source=findJob(p,id)
        add(source.teamRef)
        for(const ref of source.teamRefs||[])add(ref)
      }
      if(refs.size===1)j.teamRef=refs.values().next().value
      else if(refs.size)j.teamRefs=[...refs.values()]
      if(request.document&&b.docRef)j.documentOf=b.docRef.job
      return j
    }
    if(route==='preview'){
      const j=build(db.read(k))
      return {text:[j.goal,j.context].filter(Boolean).join('\n\n')}
    }
    const snapshot=db.read(k),j=build(snapshot)
    if(j.teamRef||j.teamRefs||j.crew)await guardJob(k,j)
    const jobId=db.edit(k,p=>{
      if(snapshot.revision!==p.revision)throw Error('任务材料已变化，请重新核对。')
      if(j.stages.some(t=>t.engine!=='external'&&t.engine!=='desk'&&!t.engine.startsWith('local/')&&!c.engines.some(e=>e.id===t.engine&&e.available)))throw Error('所选模型未检测到，请重新选择')
      if(j.stages.some(t=>t.engine==='desk'&&j.mode!=='desk'||t.engine.startsWith('local/')&&j.mode!=='framework'))throw Error('执行方式无效')
      p.jobs.unshift(j);return j.id
    })
    for(const m of methods)lessons.receipt(k,m,{kind:'crew',id:jobId})
    queue.pump(k,jobId)
    return {id:jobId}
   }
   case 'enqueue':
    if(findJob(db.read(k),b.job).duty)throw Error('自动接单期间不支持追加私人要求，请在新对话继续。')
    return queue.enqueue(k,b.job,b.goal)
   case 'dequeue':return queue.dequeue(k,b.job)
   case 'stop':queue.stop(k,b.job);break
   case 'retry':
    if(findJob(db.read(k),b.job).duty)throw Error('请从团队任务手动重做，避免重复提交。')
    queue.retry(k,b.job);break
   case 'check':db.edit(k,p=>{
     const j=findJob(p,b.job),item=j.checks[b.index]
     if(!Number.isInteger(b.index)||!item)throw Error('没有这个检查项')
     item.done=Boolean(b.value)
   });break
   case 'review':{
    const record=db.edit(k,p=>{
     const j=findJob(p,b.job)
     if(j.state!=='done')throw Error('请等待结果')
     j.review=typeof b.note==='string'?b.note.trim().slice(0,2500):''
     j.accepted=!!b.accepted
     j.reviewedAt=now()
     if(b.remember&&j.review){
       const row=entry({title:j.goal.slice(0,45),kind:'memory',text:j.review,origin:'任务复核'})
       if(!p.entries.some(e=>e.kind==='memory'&&e.text===row.text)){
         p.entries.unshift(row)
         if(j.teamRef||j.teamRefs)(p.teamRefs??={})[row.id]=j.teamRefs||j.teamRef
       }
     }
     const previous=p.jobs.find(x=>x.id===j.previous&&x.state==='done')
     return {kind:'decision',id:j.id,title:j.goal,before:previous?.stages.at(-1)?.text||'',after:j.stages.at(-1).text,note:j.review}
    })
    trial.decision(k,'review',b.job)
    if(b.accepted||record.note)capture(k,record)
    else capture(k,{...record,kind:'retire'})
    break
   }
   case 'context':return {text:findJob(db.read(k),b.job).context||''}
   case 'handoff':{
    const p=db.read(k),j=findJob(p,b.job)
    return {text:summary(p,j,!!b.withSource)}
   }
   case 'skill':return {text:methodText(b.id)||await readSkill(b.id)}
   case 'threads':return {list:await listThreads(b.filter||undefined)}
   case 'thread':return readThread(b.id)
   case 'backup':{
     const p=db.read(k)
     return {format:'tandem-1',name:p.name,entries:p.entries,documents:exportDocuments(p),jobs:p.jobs.map(j=>{
       const {queued,next,teamRef,teamRefs,duty,crew,...job}=publicJob(j)
       if(crew)job.stages=job.stages.map(({id,name,text,status,engine,attempt,actor,started,finished})=>
          ({id,name,text,status,engine,attempt,actor,started,finished}))
       return job
     })}
   }
   case 'restore':return sample(restoreProject(db,b.data),'import')
   case 'tour':return sample(restoreProject(db,JSON.parse(readFileSync(join(root,'docs','workshop.json'),'utf8'))))
   case 'inbox':return {tasks:await external(scope)}
   case 'take':case 'submit':{
    const p=db.read(k),j=findJob(p,b.job)
    if(!waiting(p,b,scope))throw Error('目标已处理或未授权')
    await guardJob(k,j)
    const s=waiting(db.read(k),b,scope)
    if(!s)throw Error('目标已处理或权限已变更')
    if(route==='submit'){
      grants.checkLease(scope,s,b.lease)
      queue.submit(k,b.job,b.step,b.text,scope?.name||b.actor,b.attempt)
      grants.finish(s)
      break
    }
    return {prompt:s.prompt,...grants.reserve(scope,s,b.reserve,b.continuation,b.recover)}
   }
   default:throw Error('请求不存在')
  }
  return {ok:true}
 }
 const server=http.createServer(async(req,res)=>{
  function reply(status,data,type='application/json'){
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-src 'self' blob:; object-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"})
    res.end(typeof data==='string'?data:JSON.stringify(data))
  }
  try{
   if(req.headers.host!==authority||req.headers.origin&&req.headers.origin!==address)return reply(403,{error:'拒绝跨站请求'})
   if(req.url.startsWith('/v1/'))return await team.serve(req,res)
   if(req.method==='GET'&&Object.hasOwn(viewable,req.url)){
    const file=readFileSync(join(root,'web',viewable[req.url]),'utf8')
    return reply(200,req.url==='/'?file.replace('__TOKEN__',key):file,mime[req.url])
   }
   if(req.method!=='POST'||!req.url.startsWith('/api/'))return reply(404,{error:'找不到页面'})
   const token=req.headers['x-tandem'],route=req.url.slice(5)
   const scope=token===pickup?'legacy':grants.match(token)
   if(!(token===key||scope&&['inbox','take','submit'].includes(route)))return reply(403,{error:'服务已重启或凭据无权操作'})
   const chunks=[];let bytes=0
   for await (const chunk of req){bytes+=chunk.length;if(bytes>12*1024*1024)return reply(413,{error:'请求内容太大'});chunks.push(chunk)}
   const input=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')
   if(!input||Array.isArray(input)||typeof input!=='object')throw Error('格式有误')
   reply(200,await api(route,input,scope))
  }catch(e){reply(400,{error:e.code?'本机操作未完成，请检查工具和文件。':(e.message||'未能完成操作').slice(0,500)})}
 })
 await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok))
 authority='127.0.0.1:'+server.address().port;address='http://'+authority
 if(!db.list().length)db.add('我的工作台')
 queue.recover()
 const endpoint=join(dir,'local.json')
 writeFileSync(endpoint,JSON.stringify({address,pickup,pid:process.pid}),{mode:0o600})
 let closed=false
 function close(){
   if(closed)return;closed=true
   server.close();server.closeAllConnections();service.close();grants.clear();queue.shutdown()
   trial.close();plugins.close();lessons.close();team.close();ain.close();db.close()
   try{if(JSON.parse(readFileSync(endpoint,'utf8')).pid===process.pid)unlinkSync(endpoint)}catch{}
 }
 return {address,close,db,api}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const port=Number(process.env.TANDEM_PORT||43968)
 try{
   const app=await createApp({port})
   console.log('并肩 Tandem   '+app.address+'\n关闭此窗口即可停止本地服务。')
   for(const event of ['SIGTERM','SIGINT'])process.on(event,()=>{app.close();process.exit(0)})
   if(process.argv.includes('--open'))openBrowser(app.address)
 }catch(e){
   let same=false
   if(e.code==='EADDRINUSE'){
     try{
       const prior=JSON.parse(readFileSync(join(home,'local.json'),'utf8'))
       if(prior.address==='http://127.0.0.1:'+port){
         const r=await fetch(prior.address+'/',{signal:AbortSignal.timeout(1500)})
         if((await r.text()).includes('name="tandem-key"')){same=true;console.log(prior.address);if(process.argv.includes('--open'))openBrowser(prior.address)}
       }
     }catch{}
   }
   if(!same){console.error(e.code==='EADDRINUSE'?'端口被占用，请设置 TANDEM_PORT 后重试。':e.message);process.exitCode=1}
 }
}
