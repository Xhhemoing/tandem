import {sheetTotal} from './sheet.js'
// Render text changes at line granularity. Keep memory bounded for large inputs.
export function diffLines(a,b){
 const left=a.split('\n'),right=b.split('\n')
 let head=0,tail=0
 while(head<Math.min(left.length,right.length)&&left[head]===right[head])head++
 while(tail<Math.min(left.length,right.length)-head&&left.at(-1-tail)===right.at(-1-tail))tail++
 const midA=left.slice(head,left.length-tail),midB=right.slice(head,right.length-tail)
 const count=midA.length,width=midB.length
 const out=left.slice(0,head).map(v=>['same',v])
 if(count*width>300000||count+width>10000){
   for(const l of midA)out.push(['del',l])
   for(const l of midB)out.push(['add',l])
 }else{
   const rows=Array.from({length:count+1},()=>new Uint16Array(width+1))
   for(let i=count-1;i>=0;i--)for(let j=width-1;j>=0;j--)rows[i][j]=midA[i]===midB[j]?rows[i+1][j+1]+1:Math.max(rows[i+1][j],rows[i][j+1])
   let i=0,j=0
   while(i<count||j<width){
    if(i<count&&j<width&&midA[i]===midB[j]){out.push(['same',midA[i++]]);j++}
    else if(j===width||i<count&&rows[i+1][j]>=rows[i][j+1])out.push(['del',midA[i++]])
    else out.push(['add',midB[j++]])
   }
 }
 for(const x of left.slice(left.length-tail))out.push(['same',x])
 return out
}
export function sheetFields(sheet,values,esc){
 const field=f=>{
   const id=esc(f.id),v=values[f.id]
   const key=`data-field-id="${id}" aria-label="${esc(f.label)}"`
   let control
   if(f.type==='toggle')control=`<input type="checkbox" ${key} ${v?'checked':''}>`
   else if(f.type==='number')control=`<span class="tune"><input type="range" aria-label="调整${esc(f.label)}" data-range="${id}" min="${f.min}" max="${f.max}" step="${f.step}" value="${v}"><input type="number" required ${key} min="${f.min}" max="${f.max}" step="${f.step}" value="${v}"></span>`
   else if(f.type==='select')control=`<select ${key}>${f.options.map(o=>`<option value="${esc(o)}" ${v===o?'selected':''}>${esc(o)}</option>`).join('')}</select>`
   else control=`<textarea rows="2" ${key} maxlength="${f.maxLength}">${esc(v)}</textarea>`
   return `<label class="sheetfield ${f.type}"><b>${esc(f.label)}</b>${control}${f.hint?`<small>${esc(f.hint)}</small>`:''}</label>`
 }
 return `<h2>${esc(sheet.title)}</h2><output id="total" aria-live="polite">${esc(sheetTotal(sheet,values))}</output><div class="sheet">${sheet.fields.map(field).join('')}</div>`
}
export function attachColumnResize(split,getWidth,store){
 split.style.touchAction='none'
 const set=value=>{
   const next=Math.max(32,Math.min(64,Math.round(value)))
   document.querySelector('main').style.setProperty('--left',next+'%')
   split.setAttribute('aria-valuenow',next)
   store(next)
 }
 set(getWidth()||48)
 split.onkeydown=e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();set(+split.getAttribute('aria-valuenow')+(e.key==='ArrowLeft'?-2:2))}
 }
 split.ondblclick=()=>set(48)
 split.onpointerdown=e=>{
   if(e.button!==0)return
   const b=split.parentElement.getBoundingClientRect(),initial=+split.getAttribute('aria-valuenow')
   split.setPointerCapture(e.pointerId)
   const move=e=>set((e.clientX-b.left)/b.width*100)
   const stop=()=>{split.onpointermove=null;split.onpointerup=null;split.onpointercancel=null;window.removeEventListener('keydown',cancel)}
   const revert=()=>{set(initial);stop()}
   const cancel=e=>{if(e.key==='Escape')revert()}
   split.onpointermove=move;split.onpointerup=stop;split.onpointercancel=revert;window.addEventListener('keydown',cancel)
 }
}
