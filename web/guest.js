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
// Only the page's own labels are localized. User text and control values
// never become translation keys, and switching languages does not reload.
const languageKey='tandem.guest.language'
let english=false,metadata=null,warning=null
try{english=sessionStorage.getItem(languageKey)==='en'}catch{}
const ui=Array.from(document.querySelectorAll('[data-en]'),n=>({n,zh:n.textContent}))
const prompts=Array.from(document.querySelectorAll('[data-placeholder]'),n=>({n,zh:n.placeholder}))
const decisions=new Map(Array.from(document.querySelectorAll('input[name=decision]'),n=>[n.value,n.nextElementSibling]))
const text=(zh,en)=>english?en:zh
function notify(zh='',en=''){
 warning=zh?[zh,en]:null
 el('error').textContent=text(zh,en)
}
function details(){
 if(!metadata)return
 const {display,expires,mode,decision}=metadata
 el('byline').textContent=text('评审署名','Reviewer')+' · '+display
 el('deadline').textContent=text('访问截止 ','Access ends ')+new Date(expires).toLocaleString(english?'en':'zh-CN')
 el('status').textContent=mode==='read'?text('仅供阅读','Read only'):text('外部评审稿','Draft for review')
 el('answer').textContent=decision?text('反馈已送达','Feedback received')+' · '+decisions.get(decision).textContent:''
}
function translate(){
 document.documentElement.lang=english?'en':'zh-CN'
 el('language').lang=english?'zh-CN':'en'
 el('language').textContent=english?'中文':'English'
 for(const {n,zh} of ui)n.textContent=text(zh,n.dataset.en)
 for(const {n,zh} of prompts)n.placeholder=text(zh,n.dataset.placeholder)
 if(warning)el('error').textContent=text(...warning)
 details()
}
el('language').onclick=()=>{
 english=!english
 try{sessionStorage.setItem(languageKey,english?'en':'zh-CN')}catch{}
 translate()
}
translate()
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
 metadata=null
 el('desk').hidden=true
 for(const id of ['content','title','byline','answer','answerText','deadline','status'])el(id).textContent=''
}
function problem(e){
 const denied=e.status===403
 if(denied){store('');invite='';el('start').hidden=true;el('review').reset();el('join').reset()}
 if(denied||token){clear();el('retry').hidden=!token}
 if(e.status){
   const messages={
     400:'Check your name and feedback. Use up to 40 characters for the name and 2,000 for feedback.',
     403:'This link was used, revoked or expired, or the draft changed. Ask the sender for a new invitation.',
     409:'Your feedback was already received. Refresh to see your receipt.',
     413:'Your feedback is too long.'
   }
   notify(e.message,messages[e.status]||'Review unavailable. Try again later.')
 }else if(token)notify('连接中断。若刚提交过，请先重新核对回执。','Connection lost. If you just submitted, check your receipt before trying again.')
 else notify('暂时无法连接。若链接已使用，请向发起人申请新邀请。','Unable to connect. If the link was used, ask the sender for a new invitation.')
}
async function load(){
 const item=await request('read')
 el('start').hidden=true
 el('title').textContent=item.title
 el('content').textContent=item.text
 metadata={display:item.display,expires:item.expires,mode:item.mode,decision:item.decision}
 details()
 el('review').hidden=item.mode==='read'||!!item.note
 el('receipt').hidden=!item.note
 if(item.note){
   el('answerText').textContent=item.note
   el('review').reset()
 }
 notify()
 el('retry').hidden=true
 el('desk').hidden=false
 active=true
}
async function perform(fn){
 if(busy)return
 busy=true
 notify()
 const actions=document.querySelectorAll('main button')
 for(const b of actions)b.disabled=true
 try{await fn()}catch(e){problem(e)}
 finally{busy=false;for(const b of actions)b.disabled=false}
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
else if(!/^[a-f0-9]{48}$/.test(invite)){el('start').hidden=true;notify('请使用发起人给你的完整评审链接。','Open the full review link from the sender.')}
