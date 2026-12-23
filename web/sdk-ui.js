import {tr as uiText} from './locale.js'
import {sdkView} from './sdk.js'

// A fixed host renderer. User code can only choose these components and their
// text. No HTML, CSS, URL, attribute name, symbol or callback is app-supplied.
export function sdkUI(manifest,values,{button,invoke,dirty}){
 const {tree}=sdkView(manifest,values)
 const entries=new Map()
 function el(tag,cls,...children){
   const n=document.createElement(tag)
   if(cls)n.className=cls
   n.append(...children)
   return n
 }
 function component(node){
   const [a,b,c]=node.args||[]
   switch(node.kind){
    case 'stack':
    case 'box':
    case 'row':
      return el('div','sdk-'+node.kind,...node.children.map(component))
    case 'text':return el('p','sdk-text',a)
    case 'heading':return el('h3','sdk-heading',a)
    case 'badge':return el('span','sdk-badge',a)
    case 'metric':return el('div','sdk-metric',el('small','',a),el('strong','',String(b)))
    case 'meter':{
      const bar=el('progress','')
      bar.max=c;bar.value=Math.max(0,Math.min(b,c))
      bar.setAttribute('aria-label',a)
      return el('div','ex-gauges',el('div','',el('div','bar',el('strong','',a),
        el('span','push'),el('span','',b+' / '+c)),bar))
    }
    case 'entry':{
      const field=el('input','')
      field.type='text';field.autocomplete='off';field.maxLength=1000
      field.setAttribute('aria-label',b)
      field.oninput=()=>dirty?.()
      entries.set(a,field)
      return el('label','field',b,field)
    }
    case 'button':return button(node.label,()=>invoke(node.slot,
      Object.fromEntries(Array.from(entries,([id,n])=>[id,n.value]))))
   }
 }
 const root=el('section','sdk-view',component(tree))
 root.setAttribute('aria-label',uiText("小应用操作区"))
 return root
}
