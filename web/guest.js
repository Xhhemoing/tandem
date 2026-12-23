const el=id=>document.getElementById(id)
const key='tandem.review.'+location.pathname
let invite=location.hash.slice(1),token='',checking=false,busy=false,active=false
if(location.hash)history.replaceState(null,'',location.pathname)
function store(value){
 token=value
 try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key)}catch{}
}
if(invite)store('')
else try{token=sessionStorage.getItem(key)||''}catch{}
const labels={ok:'可以采用',revise:'建议修改',unclear:'还需确认'}
async function request(action,data={},secret=token){
 const result=await fetch('./'+action,{method:'POST',redirect:'error',credentials:'omit',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},
   body:JSON.stringify(data),signal:AbortSignal.timeout(10000)})
 const body=await result.json()
 if(!result.ok)throw Object.assign(Error(body.error),{status:result.status})
 return body
}
function clear(){
 active=false
 el('desk').hidden=true
 for(const id of ['content','title','byline','answer','answerText','deadline'])el(id).textContent=''
}
function problem(e){
 const denied=e.status===403
 if(denied){store('');invite='';el('start').hidden=true;el('review').reset()}
 if(denied||token){clear();el('retry').hidden=!token}
 el('error').textContent=e.status?e.message:token?'连接中断。若刚提交过，请先重新核对回执。':'暂时无法连接。若链接已使用，请向发起人申请新邀请。'
}
async function load(){
 const item=await request('read')
 el('start').hidden=true
 el('title').textContent=item.title
 el('content').textContent=item.text
 el('byline').textContent='评审署名 · '+item.display
 el('deadline').textContent='访问截止 '+new Date(item.expires).toLocaleString('zh-CN')
 el('status').textContent=item.mode==='read'?'仅供阅读':'外部评审稿'
 el('review').hidden=item.mode==='read'||!!item.note
 el('receipt').hidden=!item.note
 if(item.note){
   el('answer').textContent='反馈已送达 · '+labels[item.decision]
   el('answerText').textContent=item.note
   el('review').reset()
 }
 el('error').textContent=''
 el('retry').hidden=true
 el('desk').hidden=false
 active=true
}
async function perform(fn){
 if(busy)return
 busy=true
 el('error').textContent=''
 for(const b of document.querySelectorAll('button'))b.disabled=true
 try{await fn()}catch(e){problem(e)}
 finally{busy=false;for(const b of document.querySelectorAll('button'))b.disabled=false}
}
el('join').onsubmit=e=>{
 e.preventDefault()
 void perform(async()=>{
   const r=await request('claim',{display:el('display').value},invite)
   store(r.token);invite='';el('start').hidden=true
   await load()
 })
}
el('review').onsubmit=e=>{
 e.preventDefault()
 void perform(async()=>{
   await request('reply',{decision:new FormData(el('review')).get('decision'),note:el('note').value})
   await load()
   el('receipt').scrollIntoView({block:'nearest'})
 })
}
el('retry').onclick=()=>perform(load)
async function check(){
 if(document.hidden||checking||busy||!active)return
 checking=true
 try{
   const r=await request('read',{seen:true})
   if(!busy&&active&&r.answered&&el('receipt').hidden)await perform(load)
 }catch(e){if(!busy)problem(e)}
 finally{checking=false}
}
window.addEventListener('pagehide',clear)
window.addEventListener('pageshow',e=>{if(e.persisted&&token)void perform(load)})
document.addEventListener('visibilitychange',check)
setInterval(check,4000)
if(token){el('start').hidden=true;void perform(load)}
else if(!/^[a-f0-9]{48}$/.test(invite)){el('start').hidden=true;el('error').textContent='请使用发起人给你的完整评审链接。'}
