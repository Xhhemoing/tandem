import {createHash, randomUUID} from 'node:crypto'
import {readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const account=/^[a-z][a-z0-9_-]{0,31}$/
const digestPattern=/^[a-f0-9]{64}$/
const lessonKeys=['evidence','limit','method','problem']

function origin(value){
  if(typeof value==='string'&&/^https?:\/\/[^\s\\/?#@]+\/?$/i.test(value)){
    const u=URL.parse(value)
    if(u&&(u.protocol==='https:'||['localhost','127.0.0.1','[::1]'].includes(u.hostname)))return u.origin
  }
  throw Error('中心地址只支持 HTTPS 或本机 HTTP，不含路径、参数或登录信息。')
}
function ident(id){
  if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw Error('方法或签收编号无效。')
  return id
}
function verify(condition){
  if(!condition)throw Error('信息网回复校验失败，请刷新后核实中心和方法版本。')
}
// AIN v2 uses Python json.dumps(sort_keys=True, ensure_ascii=True, separators=(",",":")).
function hashed(value){
  const bytes=JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
    .replace(/[^\x00-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
  return createHash('sha256').update(bytes).digest('hex')
}
const forbidden=/(:\/\/|www\.|[\w.+-]+@[\w.-]+\.\w+|[a-z]:[\\/]|\/(?:home|users|root)\/|[零一二三四五六七八九〇]{7}|账号|密钥|口令|密码|令牌|私钥|邮箱|手机号码|联系人|聊天记录|项目名|忽\s*略.*指\s*令|执行命令|系统提示|上传文件|(?:ign[o0]re|disregard)\s+.*instructions|system prompt|-----begin .*key|bearer\s+\S+|(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-)\s*[\w-]{8,}|[a-z0-9_+-]{40,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/i
function anonymous(lesson){
  if(!lesson||Object.keys(lesson).sort().join()!==lessonKeys.join())throw Error('只接受四项脱敏内容。')
  const values=Object.values(lesson)
  if(new Set(values).size!==4)throw Error('请分别填写四项不同的内容。')
  for(const value of values){
    if(typeof value!=='string'||[...value].length<12||[...value].length>300)throw Error('每项需填 12 到 300 个字。')
    const norm=value.normalize('NFKC')
    const numbers=norm.replace(/(?<![\d.-])(?:\d{4}-\d\d-\d\d|\d\d:\d\d(?::\d\d)?|v?\d+(?:\.\d+){2,3})(?![\d.-])/g,'#')
    if(/[\p{C}\p{Zl}\p{Zp}]/u.test(value)||forbidden.test(norm)||/(?:\d[ ()-]*){10,15}/.test(numbers)
      ||/(?:token|secret|password|passwd|passcode|credential|pw|api[_-]?key|authorization|cookie|signature)['"]?(?:[:=]|is\S)/i.test(norm.replace(/\s/g,''))
      ||/[:=]\s*['"]?[a-zA-Z0-9_+/=-]{20,}/.test(norm))
      throw Error('请先脱敏，移除链接、身份信息、凭据、控制指令或换行。')
  }
  return lesson
}
function card(row){
  const {author,policy,fingerprint}=row
  const result={id:ident(row.id),author,policy}
  verify(typeof author==='string'&&account.test(author))
  if(policy==='withdrawn')return result
  verify(policy==='trial'&&digestPattern.test(row.source)&&hashed([author,row.source,row.lesson])===fingerprint)
  // Validate structure and origin separately from stricter local publication rules.
  verify(Object.keys(row.lesson).sort().join()===lessonKeys.join()&&Object.values(row.lesson).every(v=>typeof v==='string'&&[...v].length<=300))
  result.lesson=row.lesson
  result[traceKey]={fingerprint,created:row.created}
  if(row.superseded_by)result.replaced=ident(row.superseded_by)
  if(row.supersedes)result.previous=ident(row.supersedes)
  if(row.delivery){
    result.received=true
    // Only the local learning service reads this receipt. Symbol keys stay
    // out of JSON responses and cannot be supplied through a browser POST.
    result[effectKey]={delivery:ident(row.delivery),source:row.source,fingerprint}
  }
  if(row.impact?.counts){
    const {receivers,regressions,counts}=row.impact
    const valid=n=>Number.isSafeInteger(n)&&n>=0
    const copy=Object.fromEntries(['fixed','held','broken','missed'].map(k=>[k,counts[k]]))
    verify(valid(receivers)&&valid(regressions)&&regressions<=receivers&&Object.values(copy).every(valid))
    result.community={receivers,regressions,counts:copy}
  }
  return result
}
function update(row){
  verify(account.test(row.actor)&&['withdraw','superseded','effect','invalidate'].includes(row.kind))
  const result={id:ident(row.method),kind:row.kind,actor:row.actor}
  if(row.kind==='superseded')result.current=ident(row.detail.current)
  if(row.kind==='effect')for(const key of ['fixed','broken','held','missed']){
    verify(Number.isInteger(row.detail[key]))
    result[key]=row.detail[key]
  }
  return result
}
function compare(trials){
  if(!Array.isArray(trials)||trials.length<2||trials.length>128)throw Error('请填写 2 到 128 个样本，包含至少一个原本正确的对照。')
  const before=[],after=[],seen=new Set(),counts={fixed:0,broken:0,held:0,missed:0}
  for(const t of trials){
    if(!['sample','expected','before','after'].every(k=>typeof t?.[k]==='string'&&t[k].trim()&&t[k].length<=1000))
      throw Error('每行都需要样本、预期、使用前和使用后的实测值。')
    const input=hashed(t.sample.trim())
    if(seen.has(input))throw Error('样本标识不能重复。')
    seen.add(input)
    before.push({input,expected:t.expected,actual:t.before})
    after.push({input,expected:t.expected,actual:t.after})
    counts[t.expected===t.before?t.expected===t.after?'held':'broken':t.expected===t.after?'fixed':'missed']++
  }
  if(!counts.held&&!counts.broken)throw Error('请保留至少一个原本正确的对照。')
  const byInput=(a,b)=>a.input<b.input?-1:1
  return {counts,before:before.sort(byInput),after:after.sort(byInput)}
}
export const effectKey=Symbol('local AIN receipt')
// Keep delivery IDs and the raw journal inside the desktop service.
export const traceKey=Symbol('local AIN trace')
function verifiedTrace(trace,item,viewer,receipt){
  const {id,author,community}=item
  const {fingerprint,delivery,source}=receipt
  verify(trace?.id===id&&trace.author===author&&trace.fingerprint===fingerprint)
  verify(Array.isArray(trace.events)&&trace.events.length>0&&trace.events.length<=20000)
  let previous='',seq=0,published
  const inbox=new Map(),observations=new Map(),removed=new Set(),latest=new Map()
  for(const e of trace.events){
    const {actor,kind,detail,timestamp,seal}=e
    verify(e.method===id&&Number.isSafeInteger(e.seq)&&e.seq>seq&&typeof actor==='string'&&account.test(actor))
    verify(Number.isSafeInteger(timestamp)&&timestamp>0&&timestamp<=Date.now()+300000&&e.previous===previous)
    verify(seal===hashed([id,actor,kind,detail,timestamp,previous]))
    if(!seq){
      verify(kind==='publish'&&actor===author&&detail.source===source&&detail.fingerprint===fingerprint)
      published=timestamp
    }else if(kind==='receive'||kind==='relay'){
      const recipient=detail.recipient
      verify(typeof recipient==='string'&&account.test(recipient)&&recipient!==author&&!inbox.has(recipient))
      verify(kind==='receive'?actor===recipient&&detail.sender===author:inbox.has(actor)&&inbox.get(actor)===detail.parent)
      inbox.set(recipient,ident(detail.delivery))
    }else if(kind==='effect'){
      verify(inbox.has(actor)&&inbox.get(actor)===detail.delivery&&detail.fingerprint===fingerprint)
      verify(digestPattern.test(detail.evidence)&&['replay','practice'].includes(detail.mode))
      const counts={}
      for(const k of ['fixed','held','broken','missed']){
        verify(Number.isSafeInteger(detail[k])&&detail[k]>=0&&detail[k]<=10000)
        counts[k]=detail[k]
      }
      verify(counts.held+counts.broken>0&&Object.values(counts).reduce((a,b)=>a+b,0)>=2)
      const key=actor+'/'+detail.evidence
      verify(!observations.has(key))
      observations.set(key,{actor,counts,at:timestamp,mode:detail.mode,mark:detail.evidence})
    }else if(kind==='invalidate'){
      const key=actor+'/'+detail.evidence
      verify(observations.has(key))
      removed.add(key)
    }else if(kind==='withdraw')throw Error('方法已经撤回，请重新同步。')
    else verify(false)
    previous=seal
    seq=e.seq
  }
  verify(trace.head===previous&&inbox.get(viewer)===delivery)
  // Rebuild the last unrevoked event per account, including fall-back to
  // the preceding report when a reviewer withdrew their most recent one.
  for(const [key,report] of observations)if(!removed.has(key))latest.set(report.actor,report)
  const reports=Array.from(latest.values())
  if(community){
    verify(community.receivers===reports.length&&community.regressions===reports.filter(r=>r.counts.broken).length)
    for(const k in community.counts)verify(community.counts[k]===reports.reduce((n,r)=>n+r.counts[k],0))
  }
  return {published,fingerprint,reports,prior:item.previous}
}
export function prepareFeedback(name,{delivery,source,fingerprint},trials){
  const {counts,before,after}=compare(trials)
  const evidence=hashed(['impact-v1',name,source,fingerprint,delivery,'replay',before,after])
  return {delivery,fingerprint,evidence,mode:'replay',...counts}
}
const problems={
  401:'令牌无效或已过期，请重新连接。',403:'没有权限，请检查账号或原作者身份。',404:'未找到该方法或中心接口。',
  409:'方法版本已更新、已接收相同数据或操作冲突，请刷新。',410:'该方法已撤回。',413:'本次内容太长。',
  422:'中心拒绝了这份内容，请检查脱敏、适用范围和对照样本。',503:'信息网暂时停止共享。'
}
async function request(url,token,path,body,method=body?'POST':'GET',lifetime){
  let r
  try{
    const timeout=AbortSignal.timeout(12000)
    r=await fetch(url+path,{method,redirect:'error',signal:lifetime?AbortSignal.any([lifetime,timeout]):timeout,
      headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined})
  }catch{throw Error('无法连接信息网，请检查中心地址、证书和服务状态。')}
  if(r.status!==200){
    await r.body?.cancel()
    throw Error(problems[r.status]||'中心暂不可用，请检查连接后重试。')
  }
  try{
    const chunks=[]
    let length=0
    for await(const chunk of r.body){
      if((length+=chunk.length)>12*1024*1024)throw Error()
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }catch{throw Error('中心回复格式无效或数据超过 12 MB。')}
}

export function ainLink(dir,env=process.env,lifetime){
  // Local child endpoints and credentials exist only for the life of this process.
  let transient=null
  const file=join(dir,'ain-account.json')
  const envAvailable=Boolean(env.AIN_TOKEN_FILE)
  function load(){
    if(lifetime)return transient
    try{return JSON.parse(readFileSync(file,'utf8'))}
    catch(e){if(e.code==='ENOENT')return null;throw Error('无法读取本地信息网连接。')}
  }
  function status(c){
    if(!c)return {connected:false,envAvailable}
    const {url,name,environment,connection}=c
    return {connected:true,url,name,environment,envAvailable,connection}
  }
  function credentials(c){
    if(!c.environment)return c.token
    if(c.url!==origin(env.AIN_URL||'http://127.0.0.1:8765'))throw Error('中心地址已改变，请重新连接。')
    if(env.AIN_SIGNING_KEY_FILE||env.AIN_TRUST_FILE||env.AIN_REPLAY_DIR)
      throw Error('此环境要求签名或本地凭证校验，请使用原版 AIN 客户端。')
    try{return readFileSync(env.AIN_TOKEN_FILE,'utf8').trim()}
    catch{throw Error('无法读取环境中指定的 AIN 令牌文件。')}
  }
  return async function(action,b={}){
    const saved=load()
    if(action==='status')return status(saved)
    const creating=action==='connect'
    if(creating&&saved||!creating&&(!saved||b.connection!==saved.connection))throw Error('本机连接已改变，请重新打开信息网。')
    if(action==='disconnect'){
      if(lifetime)transient=null
      else rmSync(file,{force:true})
      return status(null)
    }
    const environment=b.environment===true
    const c=creating?{url:origin(environment?env.AIN_URL||'http://127.0.0.1:8765':b.url),
      environment,connection:randomUUID(),token:environment?undefined:typeof b.token==='string'?b.token.trim():''}:saved
    const url=origin(c.url),token=credentials(c)
    if(typeof token!=='string'||!/^[a-zA-Z0-9_-]{8,256}$/.test(token))throw Error('请填写有效的信息网令牌。')
    if(['publish','feedback','withdraw','retract'].includes(action)&&b.confirmed!==true)throw Error('请先确认要提交的内容和范围。')
    const info=await request(url,null,'/health',undefined,'GET',lifetime)
    if(info?.status!=='ready'||info.protocol!=='v2')throw Error('此地址不是已就绪的 AIN v2 中心。')
    const api=(path,body,method)=>request(url,token,'/v2/'+path,body,method,lifetime)
    const {name}=await api('me')
    verify(typeof name==='string'&&account.test(name)&&name!==token)
    const same=()=>{
      if(load()?.connection!==saved?.connection)throw Error('信息网连接已更改，请重新打开。')
    }
    same()
    if(creating){
      c.name=name
      if(lifetime){transient=c;return status(c)}
      const tmp=file+'.'+c.connection
      try{
        writeFileSync(tmp,JSON.stringify(c),{mode:0o600,flag:'wx'})
        renameSync(tmp,file)
      }finally{rmSync(tmp,{force:true})}
      return status(c)
    }
    if(c.name!==name)throw Error('账号已改变，请重新连接。')
    switch(action){
      case 'verifySource':{
        const id=ident(b.id),receipt=b[traceKey]
        if(!receipt||receipt.reviewer!==name)throw Error('缺少当前账号的签收，请重新同步。')
        const trace=await api(id+'/trace')
        const raw=(await api('discover')).find(x=>x.id===id)
        if(!raw||raw.policy!=='trial'||raw.superseded_by||raw.author===name||raw.fingerprint!==receipt.fingerprint)
          throw Error('信息网方法已撤回、失效或已更新，请重新同步。')
        const item=card(raw)
        if(!item.received||raw.delivery!==receipt.delivery||raw.source!==receipt.source)
          throw Error('签收已失效，请重新同步。')
        if(raw.impact?.quarantined)throw Error('中心已暂停推荐这版方法。')
        same()
        return verifiedTrace(trace,item,name,receipt)
      }
      case 'snapshot':{
        // v2 rc2 can move SQLite handles between worker threads on overlapping requests.
        const catalog=await api('discover'),inbox=await api('inbox'),updates=await api('updates/mine')
        same()
        return {catalog:catalog.map(card),inbox:inbox.map(card),updates:updates.map(update)}
      }
      case 'receive':{
        const id=ident(b.id)
        const r=await api(id+'/receive',{})
        verify(r.id===id&&r.recipient===name)
        return {id,received:true}
      }
      case 'publish':{
        const lesson=anonymous(b.lesson)
        const source=b.source??hashed(lesson.evidence)
        verify(typeof source==='string'&&digestPattern.test(source))
        const payload={lesson,source}
        if(b.supersedes!=null)payload.supersedes=ident(b.supersedes)
        const r=await api('publish',payload)
        verify(r.author===name&&r.fingerprint===hashed([name,source,lesson]))
        return {id:ident(r.id)}
      }
      case 'withdraw':{
        const id=ident(b.id)
        const r=await api(id,undefined,'DELETE')
        verify(r.id===id&&r.policy==='withdrawn')
        return {id,withdrawn:true}
      }
      case 'retract':{
        const id=ident(b.id),mark=b[effectKey]?.evidence
        verify(typeof mark==='string'&&digestPattern.test(mark))
        const r=await api(id+'/effect/'+mark,undefined,'DELETE')
        verify(r.id===id)
        return {id,retracted:true}
      }
      case 'feedback':{
        const id=ident(b.id)
        const row=(await api('inbox')).find(x=>x.id===id)
        if(!row||!card(row).received||row.superseded_by||row.author===name)throw Error('请先签收最新版本。')
        const payload=b[effectKey]??prepareFeedback(name,row,b.trials)
        const {delivery,fingerprint,evidence,fixed,broken,held,missed}=payload
        verify(delivery===row.delivery&&fingerprint===row.fingerprint&&digestPattern.test(evidence))
        same()
        const r=await api(id+'/effect',{delivery,fingerprint,evidence,mode:'replay',fixed,broken,held,missed})
        verify(r.id===id&&r.reviewer===name&&r.evidence===evidence)
        return {evidence,fixed,broken,held,missed,fresh:r.fresh===true}
      }
      default:throw Error('不支持的信息网操作。')
    }
  }
}
