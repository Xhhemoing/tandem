// Translate literal UI copy at its source. Project values, prompts and generated
// markup never pass through this dictionary.
import core from './i18n-core.js'
import learning from './i18n-learning.js'
import more from './i18n-more.js'
import sdk from './i18n-sdk.js'
const catalog=Object.assign(Object.create(null),more,learning,sdk,core)
const methods={
 arithmetic:['Check a calculation','Have the model write a formula. Compute it locally and keep the original reply.'],
 sheet:['Interactive worksheet','Change values in the result and carry them into the next turn.'],
 research:['Research and decisions','Check sources, disagreements and dates behind a decision.'],
 delivery:['From brief to delivery','Define acceptance criteria and deliver work with verification steps.'],
 app:['Interactive page','Build a standalone HTML page for one specific task.'],
 audit:['Review and revise','Find omissions and counterexamples, then verify the revision.']
}
export function localizedCatalog(value){
 if(!english)return value
 return {...value,skills:value.skills.map(item=>{
   const label=item.builtin&&item.id.startsWith('method/')&&methods[item.id.slice(7)]
   return Array.isArray(label)?{...item,name:label[0],description:label[1]}:item
 })}
}
function preference(){
 if(typeof window==='undefined')return 'zh'
 try{
  const hash=location.hash
  if(hash==='#en'||hash==='#zh'){
    const language=hash.slice(1)
    localStorage.setItem('tandem.language',language)
    history.replaceState(null,'',location.pathname)
    return language
  }
  return localStorage.getItem('tandem.language')==='en'?'en':'zh'
 }catch{return 'zh'}
}
export const language=preference()
export const english=language==='en'
export const tr=(text,locale=language)=>locale==='en'&&Object.hasOwn(catalog,text)?catalog[text]:text
export function initializeLanguage(beforeReload){
 const button=document.getElementById('language')
 if(!button)return
 // Keep one switch accessible when the project rail is closed on a phone.
 const phone=matchMedia('(max-width:920px)')
 const fold=button.nextElementSibling,actions=document.getElementById('headerActions')
 const place=()=>{if(fold&&actions)(phone.matches?actions:fold).before(button)}
 place()
 phone.addEventListener('change',place)
 if(english){
   document.documentElement.lang='en'
   document.title='Tandem'
   // This runs once on the static shell, before project data is loaded.
   const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
   while(walker.nextNode()){
    const n=walker.currentNode,raw=n.data.trim()
    if(raw&&raw!=='并肩')n.data=n.data.replace(raw,tr(raw))
   }
   for(const el of document.querySelectorAll('[aria-label],[title]')){
    for(const k of ['aria-label','title'])if(el.hasAttribute(k))el.setAttribute(k,tr(el.getAttribute(k)))
   }
   button.textContent='中文'
   button.title='切换到中文'
   button.setAttribute('aria-label',button.title)
 }
 button.onclick=()=>{
   if(!beforeReload())return
   const target=english?'zh':'en'
   try{localStorage.setItem('tandem.language',target)}
   catch{alert(english?'Allow site storage to change language.':'切换语言需要浏览器允许本机存储。');return}
   location.reload()
 }
}
