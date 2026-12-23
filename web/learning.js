import {openAIN} from './ain-link.js'
const labels={problem:'问题',method:'方法',evidence:'证据',limit:'适用范围'}
const sourceTypes={decision:'人工决定',accepted:'提案采纳',comment:'批注',revision:'文稿修订',ain:'信息网'}
const statusName={pending:'待审核',approved:'已保留',paused:'暂停召回',dismissed:'已忽略',stale:'已失效'}
const modeName={line:'整行匹配',contains:'必须包含',excludes:'不能包含'}
const outcomes={fixed:'修正',broken:'退步',held:'保留',missed:'未解决'}
const levels={reviewed:'仅人工审核',text:'仅文本对照',paired:'一批通过',reproduced:'两批以上复现',warning:'有退步记录',mixed:'有未解决样本'}
const evidenceName=row=>levels[row.proof.level]
const linked={crew:'自主组队',dialog:'带入对话',duty:'自动接单'}
const counts=c=>Object.entries(outcomes).map(([k,label])=>label+' '+c[k]).join(' · ')
const when=date=>new Date(date).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
function node(name,cl,...children){
 const n=document.createElement(name)
 if(cl)n.className=cl
 n.append(...children)
 return n
}
const hint=text=>node('p','hint',text)
const bar=(...content)=>node('div','bar',...content)
const field=(label,input)=>{
 input.setAttribute('aria-label',label)
 return node('label','field',label,input)
}
const stack=(...content)=>node('div','stack',...content)
const area=(value='',rows=3,max=300)=>{
 const el=node('textarea')
 el.maxLength=max;el.rows=rows;el.value=value
 return el
}
const sources=row=>sourceTypes[row.source.kind]+(row.source.author?' · '+row.source.author:'')+' · '+when(row.source.at)
const labelText=row=>node('dl','learn-text',...Object.entries(labels).flatMap(([k,name])=>[node('dt','',name),node('dd','',row.lesson[k])]))

export function openLearning({call,ainCall,startLocal,onResult,onChange,query='',id}){
 const dialog=node('dialog','learning')
 dialog.setAttribute('aria-label','项目经验库')
 const close=node('button','quiet','关闭')
 close.onclick=()=>dialog.close()
 dialog.onkeydown=e=>e.stopPropagation()
 dialog.onclose=()=>dialog.remove()
 const message=node('p','learn-feedback hint')
 message.setAttribute('role','status')
 const view=node('div','learn-view stack')
 dialog.append(node('div','modalhead',node('b','','项目经验库'),close),message,view)
 document.body.append(dialog)
 dialog.showModal()
 let busy=false,tab='all',phrase='',snapshot
 function tell(text,bad=false){
   message.className='learn-feedback '+(bad?'red':'hint')
   message.textContent=text
 }
 async function run(cb){
   if(busy||!dialog.open)return
   busy=true;view.inert=true;tell('正在读取…')
   try{await cb()}
   catch(e){tell(e.message||'无法完成操作，请重试。',true);dialog.scrollTop=0}
   finally{
     if(message.textContent==='正在读取…')tell('')
     busy=false;view.inert=false
   }
 }
 function button(name,fn,cl='line'){
   const n=node('button',cl,name)
   n.type='button';n.onclick=()=>run(fn)
   return n
 }
 function show(...contents){
   if(!dialog.open)return
   view.replaceChildren(...contents);dialog.scrollTop=0
 }
 function source(row){
   const s=row.source
   const panel=node('details','learn-source',node('summary','',sources(row)))
   if(s.title)panel.append(node('p','',s.title))
   if(s.note)panel.append(hint('原意见 · '+s.note))
   if(s.before)panel.append(hint('修改前节选'),node('div','learn-before',s.before))
   if(s.after)panel.append(hint('修改后节选'),node('div','learn-after',s.after))
   if(s.kind==='ain')panel.append(hint('引入前将重新核对中心。更新或撤回后旧版不可继续使用。'))
   if(s.before||s.after)panel.append(hint('自动提取的片段仅供本机审核，不会随分享草稿发出。'))
   panel.open=row.status==='pending'
   return panel
 }
 const main=(name,fn)=>button(name,fn,'main')
 async function refresh(target){
   snapshot=await call('state',{query})
   const found=target&&snapshot.rows.find(x=>x.id===target)
   if(found)detail(found)
   else list()
 }
 const home=()=>button('返回经验库',()=>refresh(),'quiet')
 function linkAIN(opts={}){
   if(!ainCall)throw Error('信息网不可用。')
   const child=openAIN({call:ainCall,startLocal,...opts})
   child.addEventListener('close',()=>{if(dialog.open)tell('如需引入信息网最新版本，请返回经验库，点击「同步已签收」。')})
 }
 async function sync(){
   const data=await call('sync')
   if(!data.connected){linkAIN();return}
   tab='all';phrase='';await refresh();onChange?.()
   tell('新增待审核 '+data.imported+' 条，停用旧版 '+data.stale+' 条。'+(data.skipped?'尚有 '+data.skipped+' 条未引入。请检查容量或再次同步。':''))
 }
 function list(){
   const search=node('input')
   search.type='search';search.placeholder='搜索这份项目的经验';search.value=phrase
   search.setAttribute('aria-label','搜索项目经验')
   const navigation=node('div','bar learn-tabs'),results=node('div')
   const matches=new Map(snapshot.matches.map(x=>[x.id,x.hits]))
   const tabs={all:'全部',pending:'待审核 '+snapshot.pending,active:'已保留',verified:'已复现',archived:'已停用'}
   function draw(){
     results.replaceChildren()
     const filtered=snapshot.rows.filter(r=>tab==='all'?!['stale','dismissed'].includes(r.status):
       tab==='pending'?['pending','paused'].includes(r.status):tab==='active'?r.status==='approved':
       tab==='verified'?r.status==='approved'&&r.proof.level==='reproduced':['stale','dismissed'].includes(r.status))
     const q=phrase.trim().toLowerCase()
     filtered.sort((a,b)=>Number(matches.has(b.id))-Number(matches.has(a.id)))
     for(const row of filtered){
       if(q&&!Object.values(row.lesson).join(' ').toLowerCase().includes(q))continue
       const n=button('',()=>detail(row),'learn-item')
       const status=node('span',row.status==='paused'?'red':'hint',statusName[row.status]+' · '+sources(row))
       const reason=matches.get(row.id)
       n.append(status,node('strong','',row.lesson.problem),hint(row.lesson.method))
       if(['approved','paused'].includes(row.status)){
         n.append(node('small',row.proof.level==='reproduced'?'learn-ok':'hint',
           '第 '+row.version+' 版 · '+evidenceName(row)+(row.lock?' · 有未完成的复验':'')))
       }
       if(row.community?.regressions)n.append(node('small','red',' · 中心有退步反馈'))
       if(reason)n.append(node('small','learn-match','与当前目标相关 · '+reason.join('、')))
       results.append(n)
     }
     if(!results.childElementCount)results.append(node('p','learn-empty hint',q?'没有匹配的项目经验。':
       tab==='all'?'在文稿里批注、保存修改或采纳提案，新的经验候选会出现在这里。':'这里还没有记录。'))
   }
   search.oninput=()=>{phrase=search.value;draw()}
   for(const [key,name] of Object.entries(tabs)){
     const n=button(name,()=>{tab=key;list()},'quiet')
     n.setAttribute('aria-pressed',String(tab===key));navigation.append(n)
   }
   draw()
   const tools=bar(button('同步已签收',sync),button('打开信息网',()=>linkAIN(),'quiet'))
   show(hint('自动摘录本项目的采纳、批注和改稿。你审核后才可召回，关键词相近不代表方法有效。'),
     search,navigation,results,tools,hint('同步会从当前信息网读取你的发布和签收记录，更新失效状态。不会上传项目内容。'))
   if(snapshot.rows.length>=snapshot.capacity)tell('经验库容量已满，请先停用不再需要的记录。',true)
 }
 const ref=row=>({id:row.id,rev:row.rev})
 function checkEditor(row){
   const box=node('div','learn-controls')
   function add(a={}){
     if(box.childElementCount>=24)throw Error('检查最多 24 条。')
     const mode=node('select')
     mode.setAttribute('aria-label','检查方式')
     for(const [key,name] of Object.entries(modeName))mode.add(new Option(name,key))
     mode.value=a.mode||'contains'
     const text=node('input')
     text.value=a.text||'';text.maxLength=250;text.placeholder='填入预期出现或排除的文字'
     text.setAttribute('aria-label','预期文字')
     const group=node('div','learn-assertion',mode,text,button('移除',()=>group.remove(),'quiet red'))
     box.append(group)
   }
   row.assertions.forEach(add)
   return {render:stack(bar(node('h3','','复验检查项'),button('新增检查',()=>add(),'link')),
     hint('从两版推测的检查项需人工核准。保留至少两项，其中一项在旧稿就应成立。可全部移除，仅保留方法。'),box),
     values:()=>Array.from(box.children,n=>({mode:n.querySelector('select').value,text:n.querySelector('input').value}))}
 }
 async function save(row,action,extra={}){
   const r=await call(action,{...ref(row),...extra})
   await refresh(r.row.id)
   onChange?.()
   return r
 }
 function edit(row){
   const inputs={},checks=checkEditor(row)
   const fields=node('div','learn-fields',...Object.entries(labels).map(([key,label])=>{
     const n=area(row.lesson[key]);inputs[key]=n;n.readOnly=row.origin==='ain'
     return field(label,n)
   }))
   const approve=main('审核并保留',async()=>{
     const lesson=Object.fromEntries(Object.keys(inputs).map(k=>[k,inputs[k].value.trim()]))
     await save(row,'approve',{lesson,assertions:checks.values(),confirmed:true})
     tell('已保留在本机项目中。没有向信息网发布。')
   })
   const skip=button(row.status==='pending'?'忽略':'取消',async()=>{
     if(row.status==='pending')await save(row,'dismiss')
     else detail(row)
   },'quiet')
   show(bar(home(),node('small','',statusName[row.status])),source(row),
     hint(row.origin==='ain'?'保留信息网原文，可设置独立的本机检查项。':'核对并改写自动提取的草稿。不要保留敏感信息。'),
     fields,checks.render,hint('保留后可在本项目中推荐。修改方法或检查项将创建新版，旧样本的结果不计入新版。'),
     node('div','bar learn-actionbar',skip,approve))
 }
 function detail(row){
   if(row.status==='pending')return edit(row)
   const parts=[bar(home(),node('strong',row.status==='paused'?'red':'learn-ok',statusName[row.status]),
      node('small','','第 '+row.version+' 版')),source(row),labelText(row)]
   const match=snapshot.matches.find(m=>m.id===row.id)
   if(match)parts.push(hint('与当前目标匹配的词 · '+match.hits.join('、')))
   if(row.status==='paused')parts.push(node('p','red','最近有原本正确的检查退步，已暂停召回。请重新检查证据后再审核。'))
   const controls=bar()
   if(row.status==='dismissed')controls.append(button('恢复为候选',()=>save(row,'restore')))
   if(row.status==='approved'&&onResult){
     controls.append(main('带入对话',async()=>{
       const result=await call('use',ref(row))
       if(dialog.open){
         await onResult(result.text)
         try{await call('receipt',{...ref(row),operation:crypto.randomUUID()})}
         catch{tell('已带入对话，但本机回执未能记录。',true);return}
         dialog.close()
       }
     }))
   }
   if(['approved','paused'].includes(row.status)){
     controls.append(button(row.status==='paused'?'重新审核':'编辑方法',()=>edit(row)))
     if(row.assertions.length>=2)controls.append(button('复验两份文本',()=>replay(row)))
     if(row.status==='approved'&&row.origin==='local')controls.append(button('预填分享草稿',async()=>{
       await call('use',ref(row))
       if(dialog.open)linkAIN({prefill:row.lesson})
     }))
     controls.append(button('停止使用',()=>{
       if(!row.lock||confirm('停止后会清除这批未完成的输入。确定停止？'))return save(row,'dismiss')
     },'quiet red'))
   }
   if(row.status==='stale')parts.push(hint(row.origin==='ain'?'中心已修订、撤回该版本，或当前账号已变化。请先在信息网签收最新方法。':'原决定已更新或撤回，此方法停止使用。'))
   parts.push(controls)
   if(['approved','paused'].includes(row.status)){
     const panel=node('section','learn-proof')
     const proof=row.proof
     panel.append(bar(node('strong',proof.level==='warning'?'red':'','本机复验 · '+evidenceName(row)),
       node('span','push'),row.lock?button('继续复验',async()=>measure(row,(await call('locked',ref(row))).plan)):
         button('新样本复验',()=>register(row))))
     panel.append(hint(proof.samples?proof.batches+' 批 · '+proof.samples+' 个输入 · '+counts(proof.counts):
       '换两批未用过的输入，先锁定预期，再记录使用后的结果。普通改稿对照不计入复现。'))
     if(proof.samples)panel.append(hint('每批都要修正旧错、保留正确项且没有漏项。输入和结果由人提供，不能单独证明因果。'))
     if(row.lock)panel.append(hint('有 '+row.lock.size+' 个已锁定的输入等待完成。'))
     if(row.community?.receivers){
       panel.append(node('strong','','中心反馈 · '+row.community.receivers+' 个账号'),
         node('p',row.community.regressions?'red':'hint',counts(row.community.counts)),
         hint('上次同步的各账号最新反馈，未独立核实。不计入本机复现。'))
     }
     parts.push(panel)
   }
   if(row.batches.length){
     const records=node('section','learn-batches',node('h3','','新样本记录'))
     row.batches.forEach((b,index)=>{
       const action=bar(node('strong','','第 '+(row.batches.length-index)+' 批'),hint(when(b.at)),node('span','push'))
       if(b.reported)action.append(hint('已反馈 · '+when(b.reported)))
       else if(b.canReport&&row.feedback&&['approved','paused'].includes(row.status))
         action.append(button('反馈给作者',()=>previewReport(row,b),'link'))
       records.append(node('div','learn-history',action,node('p',b.counts.broken?'red':'',counts(b.counts))))
     })
     parts.push(records)
   }
   if(row.previous.length||row.receipts.length){
     const audit=node('details','learn-source',node('summary','','引用回执与历史版本'))
     for(const event of row.receipts)audit.append(hint(when(event.created)+' · '+linked[event.kind]+' · 第 '+row.version+' 版'))
     for(const prior of row.previous)audit.append(hint('第 '+prior.version+' 版 · '+prior.proof.samples+' 个输入 · '+counts(prior.proof.counts)))
     parts.push(audit)
   }
   if(row.assertions.length){
     const group=node('details','learn-source',node('summary','','本机检查项 · '+row.assertions.length))
     for(const a of row.assertions)group.append(node('p','',modeName[a.mode]+' · '+a.text))
     parts.push(group)
   }
   if(row.history.length){
     const group=node('div','',node('h3','','复验记录'))
     for(const run of row.history)group.append(node('div','learn-history',hint(when(run.at)+' · '+(run.auto?'相关改稿自动对照':'手动输入的两份文本')),node('p','',counts(run.counts))))
     parts.push(group)
   }
   if(row.origin==='ain')parts.push(hint('带入对话时会再次连接信息网检查版本。'))
   show(...parts)
 }
 const back=row=>button('返回方法',()=>detail(row),'quiet')
 async function previewReport(row,batch){
   const c=await ainCall('status',{})
   if(!c.connected)throw Error('请先连接原信息网。')
   show(bar(back(row),node('strong','','反馈给作者')),node('p','',row.lesson.problem),
     hint('当前账号 '+c.name+' · '+c.url+' · 原作者 '+row.source.author),
     node('strong','','第 '+(row.batches.length-row.batches.indexOf(batch))+' 批 · 锁定于 '+when(batch.locked)+' · '+batch.size+' 个输入'),
     node('p','',counts(batch.counts)),
     hint('只发送这批统计、签收和版本标识、复验类型及证据摘要，不会发送样本、预期或实际结果。作者可看到你的账号。中心按账号统计最近一份反馈。'),
     bar(main('确认反馈',async()=>{
       const result=await call('report',{...ref(row),batch:batch.id,confirmed:true,connection:c.connection})
       await refresh(result.row.id)
       tell(result.fresh?'已反馈给作者。':'这份结果此前已反馈。')
     })))
 }
 function shortInput(name,placeholder){
   const el=node('input')
   el.type='text';el.autocomplete='off';el.maxLength=1000;el.placeholder=placeholder
   return field(name,el)
 }
 function register(row){
   const cases=node('div','learn-cases'),consent=node('input')
   consent.type='checkbox'
   const lock=main('锁定输入',async()=>{
     const samples=Array.from(cases.children,line=>{
       const [sample,expected,before]=Array.from(line.querySelectorAll('input'),n=>n.value)
       return {sample,expected,before}
     })
     const r=await call('plan',{...ref(row),samples,confirmed:consent.checked})
     measure(r.row,r.plan)
   })
   function invalidate(){lock.disabled=true;consent.checked=false}
   cases.oninput=invalidate
   consent.onchange=()=>{lock.disabled=!consent.checked}
   function add(values=[]){
     if(cases.childElementCount>=128)throw Error('每批最多 128 个样本。')
     const line=node('div','learn-sample',
       shortInput('样本输入','填写独立的实际输入'),shortInput('预期值','正确答案'),shortInput('使用前','原始结果'),
       button('移除',()=>{line.remove();invalidate()},'quiet red'))
     const inputs=line.querySelectorAll('input')
     values.forEach((v,i)=>{inputs[i].value=v})
     cases.append(line);invalidate()
   }
   add();add()
   const bulk=area('',4,390000)
   bulk.setAttribute('aria-label','粘贴样本表格')
   bulk.placeholder='输入、预期、使用前，每行三列，用制表符分隔。'
   const paste=node('details','learn-source',node('summary','','从表格粘贴多行'),bulk,
     button('填入样本',()=>{
       const rows=bulk.value.trim().split(/\r?\n/).map(row=>row.split('\t'))
       if(rows.length>128||rows.some(arr=>arr.length!==3||arr.some(v=>v.length>1000||!v.trim())))throw Error('每行必须有三列，最多 128 行，每格最多 1000 字。')
       if([...cases.querySelectorAll('input')].some(i=>i.value)&&!confirm('用表格替换已填入的样本？'))return
       cases.replaceChildren()
       rows.forEach(add);bulk.value='';paste.open=false
     }))
   show(bar(back(row),node('strong','','新样本复验 · 1 / 2')),node('p','',row.lesson.problem),
     hint('选择未见过的输入，例如两笔不同的订单。至少有一笔原本算对、一笔原本算错。预期值按独立依据填写，比较时仅忽略首尾空白。'),
     paste,cases,bar(button('增加样本',()=>add(),'link')),
     hint('锁定的输入和基线暂存于本机，可稍后继续。完成或取消后将从记录中移除原始值。'),
     node('label','choices',consent,'这批输入未用于提炼方法，预期值已独立核对。'),bar(lock))
 }
 function measure(row,plan){
   const cases=node('div','learn-cases'),preview=stack()
   const inputs=plan.samples.map(s=>{
     const after=shortInput('使用后','填写实测值')
     cases.append(node('div','learn-measure',node('div','',node('strong','',s.sample),hint('原结果 · '+s.before)),after))
     return after.querySelector('input')
   })
   cases.oninput=()=>preview.replaceChildren()
   const base={...ref(row),batch:plan.id}
   const check=main('核对结果',async()=>{
     const results=inputs.map((el,i)=>({key:plan.samples[i].key,after:el.value}))
     const r=await call('evaluate',{...base,results})
     preview.replaceChildren(node('strong','','核对 '+r.size+' 个输入 · 保存后显示预期与差异'))
     results.forEach((s,i)=>preview.append(hint(plan.samples[i].sample+' · '+plan.samples[i].before+' → '+s.after)))
     preview.append(hint('保存后不能更改本轮实测值。如果出现退步，系统将暂停召回这条方法。'))
     preview.append(bar(main('保存这批结果',async()=>{
       const saved=await save(row,'complete',{batch:plan.id,confirmed:true,results})
       const report=node('details','learn-source learn-just-saved',node('summary','','本批 · '+counts(saved.counts)))
       report.append(hint('本次对照明细仅在当前页面展示。'))
       saved.outcomes.forEach((state,i)=>{
         report.append(node('div','learn-audit',node('strong',state==='broken'?'red':'',outcomes[state]),
           node('span','',plan.samples[i].sample+' · 预期 '+saved.expected[i]+' · 实测 '+results[i].after)))
       })
       report.open=results.length<=5
       view.querySelector('.learn-proof')?.after(report)
       tell('已保留本机统计。样本原文没有发给信息网。')
     })))
     preview.scrollIntoView({block:'nearest'})
   })
   show(bar(back(row),node('strong','','已锁定 · 2 / 2')),node('p','',row.lesson.problem),
     hint('按锁定的输入测试。为避免照抄预期，保存结果后才会显示答案。未保存的实测值只保留到关闭此页。'),
     cases,bar(check,button('取消这批复验',()=>{
       if(confirm('确认删除这批锁定的输入及未提交结果？'))return save(row,'cancelPlan',{batch:base.batch,confirmed:true})
     },'quiet red')),preview)
 }
 function replay(row){
   const before=area('',5,350000),after=area('',5,350000),result=stack()
   const invalidate=()=>result.replaceChildren()
   before.oninput=after.oninput=invalidate
   const check=main('对照检查',async()=>{
     const values={before:before.value,after:after.value}
     const {trial}=await call('preview',{...values,assertions:row.assertions})
     result.replaceChildren(node('strong','',counts(trial.counts)))
     for(const item of trial.results){
       result.append(node('div','learn-audit',node('strong',item.outcome==='broken'?'red':'',outcomes[item.outcome]),node('span','',modeName[item.mode]+' · '+item.text)))
     }
     if(trial.counts.broken)result.append(hint('保存后将暂停召回这条方法，直到重新审核。'))
     result.append(bar(main('保存复验',()=>save(row,'replay',values))))
     result.scrollIntoView({block:'nearest'})
   })
   show(bar(button('返回方法',()=>detail(row),'quiet'),node('strong','','复验两份文本')),
     hint('使用同一输入、同一套独立确认的检查项。差异描述不代表因果。文本只在本机比较，保存结果不上传。'),
     field('使用前',before),field('使用后',after),bar(check),result)
 }
 run(()=>refresh(id))
 return dialog
}
