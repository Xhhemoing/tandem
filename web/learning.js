import {tr as uiText} from './locale.js'
import {openAIN} from './ain-link.js'
const labels={problem:uiText("问题"),method:uiText("方法"),evidence:uiText("证据"),limit:uiText("适用范围")}
const sourceTypes={decision:uiText("人工决定"),accepted:uiText("提案采纳"),comment:uiText("批注"),revision:uiText("文稿修订"),ain:uiText("信息网")}
const statusName={pending:uiText("待审核"),trial:uiText("仅本机试用"),approved:uiText("已保留"),paused:uiText("暂停召回"),dismissed:uiText("已忽略"),stale:uiText("已失效")}
const modeName={line:uiText("整行匹配"),contains:uiText("必须包含"),excludes:uiText("不能包含")}
const outcomes={fixed:uiText("修正"),broken:uiText("退步"),held:uiText("保留"),missed:uiText("未解决")}
const levels={untried:uiText("尚未实测"),reviewed:uiText("仅人工审核"),text:uiText("仅文本对照"),paired:uiText("一批通过"),reproduced:uiText("两批以上复现"),warning:uiText("有退步记录"),mixed:uiText("有未解决样本"),inconclusive:uiText("缺少有效对照"),split:uiText("需同来源复验")}
const evidenceName=row=>levels[row.proof.level]
const linked={crew:uiText("自主组队"),dialog:uiText("带入对话"),duty:uiText("自动接单")}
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

const sourceName=g=>g.source==='manual'?uiText("手动录入"):[g.label,g.model].filter(Boolean).join(' · ')
const netChange=n=>(n>0?'+':'')+n
function impact(g){
 const line=(label,n)=>node('div','learn-impact-line',node('span','hint',label),node('strong','',n+' / '+g.samples))
 return node('div','learn-impact',
    node('div','learn-impact-line',node('strong','',sourceName(g)),node('small','hint',g.batches+' 批')),
    line(uiText("不带方法答对"),g.before),line(uiText("带方法答对"),g.after),
    node('div','learn-impact-line',node('span','',uiText("答对数变化")),node('strong',g.net<0?'red':g.net?'learn-ok':'',netChange(g.net))))
}

export function openLearning({call,ainCall,startLocal,onResult,onChange,query='',id,discoverOnOpen=false}){
 const dialog=node('dialog','learning')
 dialog.setAttribute('aria-label',uiText("项目经验库"))
 const close=node('button','quiet',uiText("关闭"))
 close.onclick=()=>dialog.close()
 dialog.onkeydown=e=>e.stopPropagation()
 dialog.onclose=()=>dialog.remove()
 const message=node('p','learn-feedback hint')
 message.setAttribute('role','status')
 const view=node('div','learn-view stack')
 dialog.append(node('div','modalhead',node('b','',uiText("项目经验库")),close),message,view)
 document.body.append(dialog)
 dialog.showModal()
 let busy=false,tab='all',phrase='',snapshot
 function tell(text,bad=false){
   message.className='learn-feedback '+(bad?'red':'hint')
   message.textContent=text
 }
 async function run(cb){
   if(busy||!dialog.open)return
   busy=true;view.inert=true;tell(uiText("正在读取…"))
   try{await cb()}
   catch(e){tell(e.message||uiText("无法完成操作，请重试。"),true);dialog.scrollTop=0}
   finally{
     if(message.textContent===uiText("正在读取…"))tell('')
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
   if(s.before)panel.append(hint(uiText("修改前节选")),node('div','learn-before',s.before))
   if(s.after)panel.append(hint(uiText("修改后节选")),node('div','learn-after',s.after))
   if(s.kind==='ain')panel.append(hint(uiText("引入前将重新核对中心。更新或撤回后旧版不可继续使用。")))
   if(s.before||s.after)panel.append(hint(uiText("自动提取的片段仅供本机审核，不会随分享草稿发出。")))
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
 const home=()=>button(uiText("返回经验库"),()=>refresh(),'quiet')
 function linkAIN(opts={},after){
   if(!ainCall)throw Error(uiText("信息网不可用。"))
   const child=openAIN({call:ainCall,startLocal,...opts})
   child.addEventListener('close',()=>{if(dialog.open){
     if(after)run(after)
     else tell(uiText("如需引入信息网最新版本，请返回经验库，点击「同步已签收」。"))
   }})
 }
 async function sync(){
   const data=await call('sync')
   if(!data.connected){linkAIN();return}
   tab='all';phrase='';await refresh();onChange?.()
   tell('新增待审核 '+data.imported+' 条，停用旧版 '+data.stale+' 条。'+(data.skipped?'尚有 '+data.skipped+' 条未引入。请检查容量或再次同步。':''))
 }
 async function discover(text){
   if(ainCall&&!(await ainCall('status',{})).connected){
     show(bar(home(),node('strong','',uiText("同伴方法"))),
       hint(uiText("连接信息网后，可以按当前目标在本机筛选方法。不会向中心发送目标或项目材料。")),
       main(uiText("连接信息网"),()=>linkAIN({},()=>discover(text))),
       hint(uiText("首次启用的本机中心还没有同伴方法。请连接团队已有的中心，或等其他成员分享。")))
     return
   }
   const result=await call('networkDiscover',{query:text})
   const search=node('input')
   search.type='search';search.value=text;search.maxLength=5000
   search.placeholder=uiText("输入关键词，留空查找全部方法")
   search.setAttribute('aria-label',uiText("在本机匹配同伴方法"))
   const filter=button(uiText("查找"),()=>discover(search.value.trim()))
   search.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)filter.click()}
   const cards=result.items.map(item=>{
     const c=item.community,exists=item.method&&item.status!=='stale'
     const intro=node('summary','',item.lesson.problem)
     const info=node('details','learn-source learn-peer',intro,
       hint([item.author,item.fingerprint,item.published&&when(item.published)].filter(Boolean).join(' · ')),
       labelText(item))
     if(item.hits.length)info.append(hint('匹配词 · '+item.hits.join('、')))
     if(c?.receivers)info.append(node('p',c.regressions||c.counts.missed?'red':'hint',
       c.receivers+' 个账号的反馈 · '+counts(c.counts)))
     else info.append(hint(uiText("还没有收到复验反馈。")))
     if(item.local)info.append(hint('本机最近使用的来源 · '+sourceName(item.local)+' · '+
       item.local.samples+' 个输入 · 答对数变化 '+netChange(item.local.net)))
     async function receive(trial){
       const {row}=await call('networkReceive',{selection:item.selection,trial,confirmed:true})
       await refresh(row.id);onChange?.()
       tell(trial?uiText("已开始本机试用。尚未调用模型，也不会自动带入任务。"):uiText("已引入本项目。核对原文后再决定是否保留。"))
     }
     const actions=bar()
     if(!exists||item.status==='pending'){
       info.append(hint(uiText("试用只在本机保存候选。可手动实测，调用模型前需要另行确认。")))
       actions.append(main(item.received?uiText("本机试用"):uiText("签收并本机试用"),()=>receive(true)))
     }
     if(exists)actions.append(button('查看项目记录 · '+statusName[item.status],()=>refresh(item.method)))
     else actions.append(button(item.received?uiText("加入项目候选"):uiText("签收并加入候选"),()=>receive(false),'quiet'))
     info.append(actions)
     return info
   })
   if(cards.length)cards[0].open=true
   show(bar(home(),node('strong','',uiText("同伴方法")),node('span','push'),button(uiText("打开信息网"),()=>linkAIN(),'quiet')),
     hint(result.account+' · '+result.hub+'。在本机按目标匹配，搜索词不会发给中心。'),
     node('div','learn-peer-query',search,filter,button(uiText("查看全部"),()=>discover(''),'quiet')),
     hint(uiText("签收会在中心留下账号记录。反馈由各账号自报，保留前请核对证据和适用范围。")),
     ...(cards.length?[hint('找到 '+result.total+(' '+uiText("条"))+(result.total>30?'，仅显示前 30 条。':'')),...cards]:
       [hint(uiText("没有匹配的同伴方法。试试更短的关键词，或查看全部。"))]))
 }
 async function inspect(row){
   const r=await call('networkInspect',ref(row))
   const back=button(uiText("返回方法"),()=>refresh(row.id),'quiet')
   const head=bar(back,node('strong','',uiText("信息网来源")))
   if(!r.fingerprint){show(head,node('p','red',r.reason),button(uiText("同步已签收"),sync));return}
   let index=0
   const cards=r.reports.map(rep=>{
     const title=rep.own?uiText("当前账号"):(uiText("其他账号")+' ')+(++index)
     const outcome=!rep.recent?uiText("超出 30 天"):rep.passed?uiText("通过"):uiText("未通过")
     return node('div','learn-history',
       bar(node('strong','',title),node('small',rep.passed?'learn-ok':'hint',outcome),node('span','push'),hint(when(rep.at))),
       node('p','',counts(rep.counts)),hint((rep.mode==='replay'?uiText("同题对照"):uiText("实践记录"))+' · 证据摘要 '+rep.evidence))
   })
   show(head,stack(node('strong','',r.lesson.problem),hint(r.author+' · '+r.hub),
     hint((r.updated?uiText("修订发布"):uiText("首次发布"))+'于 '+when(r.published)+' · 内容指纹 '+r.fingerprint+' · 本机第 '+r.version+(' '+uiText("版")))),
     node('section','learn-proof',node('strong',r.eligible?'learn-ok':'','本次核对 · '+(r.eligible?uiText("可选入组队"):uiText("暂不可选入组队"))),
       hint('近 30 天有 '+r.others+' 个其他账号报告通过。'+(r.basis==='local'?'本机也已完成两批同来源复验。':'')),
       hint(r.eligible?'可在「自主组队」中查找并选用，有效至 '+when(r.expires)+'，每一步会再次核对。':r.reason)),
     hint(uiText("按账号列出最新有效记录。核对了签收、内容指纹和中心事件链，无法确认账号是否由不同的人使用，也无法核实原始样本。")),
     ...(cards.length?cards:[hint(uiText("还没有账号提交复验结果。"))]),bar(button(uiText("重新核对"),()=>inspect(row)),home()))
 }
 function list(){
   const search=node('input')
   search.type='search';search.placeholder=uiText("搜索这份项目的经验");search.value=phrase
   search.setAttribute('aria-label',uiText("搜索项目经验"))
   const navigation=node('div','bar learn-tabs'),results=node('div')
   const matches=new Map(snapshot.matches.map(x=>[x.id,x.hits]))
   const tabs={all:uiText("全部"),pending:(uiText("待审核")+' ')+snapshot.pending,active:uiText("已保留"),verified:uiText("已复现"),archived:uiText("已停用")}
   function draw(){
     results.replaceChildren()
     const filtered=snapshot.rows.filter(r=>tab==='all'?!['stale','dismissed'].includes(r.status):
       tab==='pending'?['pending','paused','trial'].includes(r.status):tab==='active'?r.status==='approved':
       tab==='verified'?r.status==='approved'&&r.proof.level==='reproduced':['stale','dismissed'].includes(r.status))
     const q=phrase.trim().toLowerCase()
     filtered.sort((a,b)=>Number(matches.has(b.id))-Number(matches.has(a.id)))
     for(const row of filtered){
       if(q&&!Object.values(row.lesson).join(' ').toLowerCase().includes(q))continue
       const n=button('',()=>detail(row),'learn-item')
       const status=node('span',row.status==='paused'?'red':'hint',statusName[row.status]+' · '+sources(row))
       const reason=matches.get(row.id)
       n.append(status,node('strong','',row.lesson.problem),hint(row.lesson.method))
       if(['approved','paused','trial'].includes(row.status)){
         n.append(node('small',row.proof.level==='reproduced'?'learn-ok':'hint',
           '第 '+row.version+' 版 · '+evidenceName(row)+(row.lock?' · 有未完成的复验':row.auto?.state==='running'?' · 自动对照中':'')))
         const g=row.proof.groups?.[0]
         if(g)n.append(node('small','hint',' · '+sourceName(g)+' · 答对 '+g.before+' → '+g.after+' / '+g.samples))
       }
       if(row.community?.regressions)n.append(node('small','red',' · 中心有退步反馈'))
       if(reason)n.append(node('small','learn-match','与当前目标相关 · '+reason.join('、')))
       results.append(n)
     }
     if(!results.childElementCount)results.append(node('p','learn-empty hint',q?uiText("没有匹配的项目经验。"):
       tab==='all'?uiText("在文稿里批注、保存修改或采纳提案，新的经验候选会出现在这里。"):uiText("这里还没有记录。")))
   }
   search.oninput=()=>{phrase=search.value;draw()}
   for(const [key,name] of Object.entries(tabs)){
     const n=button(name,()=>{tab=key;list()},'quiet')
     n.setAttribute('aria-pressed',String(tab===key));navigation.append(n)
   }
   draw()
   const tools=bar(button(uiText("发现同伴方法"),()=>discover(phrase||query)),button(uiText("同步已签收"),sync),button(uiText("打开信息网"),()=>linkAIN(),'quiet'))
   show(hint(uiText("自动摘录本项目的采纳、批注和改稿。审核后可召回，也可打开方法，用「自动对照」检查是否有效。")),
     search,tools,navigation,results,hint(uiText("同步会从当前信息网读取你的发布和签收记录，更新失效状态。不会上传项目内容。")))
   if(snapshot.rows.length>=snapshot.capacity)tell(uiText("经验库容量已满，请先停用不再需要的记录。"),true)
 }
 const ref=row=>({id:row.id,rev:row.rev})
 function checkEditor(row){
   const box=node('div','learn-controls')
   function add(a={}){
     if(box.childElementCount>=24)throw Error('检查最多 24 条。')
     const mode=node('select')
     mode.setAttribute('aria-label',uiText("检查方式"))
     for(const [key,name] of Object.entries(modeName))mode.add(new Option(name,key))
     mode.value=a.mode||'contains'
     const text=node('input')
     text.value=a.text||'';text.maxLength=250;text.placeholder=uiText("填入预期出现或排除的文字")
     text.setAttribute('aria-label',uiText("预期文字"))
     const group=node('div','learn-assertion',mode,text,button(uiText("移除"),()=>group.remove(),'quiet red'))
     box.append(group)
   }
   row.assertions.forEach(add)
   return {render:stack(bar(node('h3','',uiText("复验检查项")),button(uiText("新增检查"),()=>add(),'link')),
     hint(uiText("从两版推测的检查项需人工核准。保留至少两项，其中一项在旧稿就应成立。可全部移除，仅保留方法。")),box),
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
   const approve=main(uiText("审核并保留"),async()=>{
     const lesson=Object.fromEntries(Object.keys(inputs).map(k=>[k,inputs[k].value.trim()]))
     await save(row,'approve',{lesson,assertions:checks.values(),confirmed:true})
     tell(uiText("已保留在本机项目中。没有向信息网发布。"))
   })
   const skip=button(row.status==='pending'?uiText("忽略"):uiText("取消"),async()=>{
     if(row.status==='pending')await save(row,'dismiss')
     else detail(row)
   },'quiet')
   show(bar(home(),node('small','',statusName[row.status])),source(row),
     hint(row.origin==='ain'?uiText("保留信息网原文，可设置独立的本机检查项。"):uiText("核对并改写自动提取的草稿。不要保留敏感信息。")),
     fields,checks.render,hint(uiText("保留后可在本项目中推荐。修改方法或检查项将创建新版，旧样本的结果不计入新版。")),
     node('div','bar learn-actionbar',skip,approve))
 }
 function detail(row){
   if(row.status==='pending')return edit(row)
   if(row.auto?.state==='running')return watch(row.id,row.auto.id)
   const parts=[bar(home(),node('strong',row.status==='paused'?'red':'learn-ok',statusName[row.status]),
      node('small','','第 '+row.version+(' '+uiText("版")))),source(row),labelText(row)]
   const match=snapshot.matches.find(m=>m.id===row.id)
   if(match)parts.push(hint('与当前目标匹配的词 · '+match.hits.join('、')))
   if(row.status==='paused')parts.push(node('p','red',row.trial?uiText("试用出现退步，本版不能采用。可反馈这批结果，或退出试用。"):
     uiText("最近有原本正确的检查退步，已暂停召回。请重新检查证据后再审核。")))
   const controls=bar()
   if(row.status==='dismissed')controls.append(button(row.trial?uiText("恢复试用"):uiText("恢复为候选"),()=>save(row,'restore')))
   if(row.status==='approved'&&onResult){
     controls.append(main(uiText("带入对话"),async()=>{
       const result=await call('use',ref(row))
       if(dialog.open){
         await onResult(result.text)
         try{await call('receipt',{...ref(row),operation:crypto.randomUUID()})}
         catch{tell('已带入对话，但本机回执未能记录。',true);return}
         dialog.close()
       }
     }))
   }
   if(['approved','paused','trial'].includes(row.status)){
     if(row.trial){
       const ready=!row.lock&&['paired','split','reproduced'].includes(row.proof.level)
       if(ready)controls.append(main(uiText("审核并保留"),async()=>{
         await save(row,'approve',{lesson:row.lesson,assertions:row.assertions,confirmed:true})
         tell(uiText("已保留在本机项目中。没有向信息网发布。"))
       }))
       if(row.status!=='paused')parts.push(hint(ready?uiText("本机已有一批通过。确认适用后可保留，在本项目推荐。"):
          ['warning','mixed'].includes(row.proof.level)?uiText("本版仍有退步或未解决样本，暂不能采用。"):
          uiText("先用新题测试。至少一批修正了全部旧错，且保留了原本正确的答案，才能审核并保留。")))
     }
     if(row.origin==='ain'&&row.feedback)controls.append(button(uiText("核对信息网来源"),()=>inspect(row)))
     if(!row.trial)controls.append(button(row.status==='paused'?uiText("重新审核"):uiText("编辑方法"),()=>edit(row)))
     if(row.assertions.length>=2)controls.append(button(uiText("复验两份文本"),()=>replay(row)))
     if(row.status==='approved'&&row.origin==='local')controls.append(button(uiText("预填分享草稿"),async()=>{
       await call('use',ref(row))
       if(dialog.open)linkAIN({prefill:row.lesson})
     }))
     controls.append(button(row.trial?uiText("退出试用"):uiText("停止使用"),async()=>{
       if(row.lock&&!confirm(uiText("停止后会清除这批未完成的输入。确定停止？")))return
       await save(row,'dismiss')
       if(row.trial)tell(uiText("已退出试用。已完成的本机统计仍会保留，已发送的反馈可单独撤回。"))
     },'quiet red'))
   }
   if(row.status==='stale')parts.push(hint(row.origin==='ain'?uiText("中心已修订、撤回该版本，或当前账号已变化。请先在信息网签收最新方法。"):'原决定已更新或撤回，此方法停止使用。'))
   parts.push(controls)
   if(['approved','paused','trial'].includes(row.status)){
     const panel=node('section','learn-proof')
     const proof=row.proof
     const actions=bar(node('strong',proof.level==='warning'?'red':'','本机复验 · '+evidenceName(row)),node('span','push'))
     if(row.lock)actions.append(button(uiText("继续复验"),async()=>measure(row,(await call('locked',ref(row))).plan)))
     else actions.append(button(uiText("新样本复验"),()=>register(row)),button(uiText("自动对照"),()=>automatic(row)))
     panel.append(actions)
     for(const group of proof.groups||[])panel.append(impact(group))
     panel.append(hint(proof.samples?proof.batches+' 批 · '+proof.samples+' 个输入 · '+counts(proof.counts):
       uiText("用新输入检查方法是否有效。可手动填结果，也可授权同一执行者分别作答，自动比较。")))
     if(proof.samples)panel.append(hint((uiText("自动采集")+' ')+proof.automatic+' 批 · 手动录入 '+(proof.batches-proof.automatic)+' 批 · 通过 '+proof.passed+' 批。预期由人提供，差异不能证明因果。'))
     if(proof.level==='split')panel.append(hint(uiText("自动与手动结果分开计算。请再用同一执行入口和本机模型名称，或同样的手动方式，换一批新题复验。")))
     if(row.autoRegression)panel.append(node('p','red',uiText("未完成的自动对照中还出现过退步，未计入完整批次统计。")))
     if(row.auto&&row.auto.state!=='complete')panel.append(node('p',row.auto.state==='stopped'?'hint':'red',
       row.auto.label+' · 上次完成 '+row.auto.done+' / '+row.auto.size+' 对，未计入批次。'+row.auto.reason))
     if(row.lock)panel.append(hint('有 '+row.lock.size+' 个已锁定的输入等待完成。'))
     if(row.community?.receivers){
       panel.append(node('strong','','中心反馈 · '+row.community.receivers+' 个账号'),
         node('p',row.community.regressions?'red':'hint',counts(row.community.counts)),
         hint(uiText("上次同步的各账号最新反馈，未独立核实。不计入本机复现。")))
     }
     parts.push(panel)
   }
   if(row.batches.length){
     const records=node('section','learn-batches',node('h3','',uiText("新样本记录")))
     row.batches.forEach((b,index)=>{
       const action=bar(node('strong','','第 '+(row.batches.length-index)+' 批'),hint(when(b.at)),node('span','push'))
       if(row.auto?.id===b.id)action.append(button(uiText("查看本批明细"),async()=>{
         const r=await call('autoStatus',{id:row.id,run:b.id})
         if(r.details)measured(b,r.details)
         else tell(uiText("本批明细已从服务内存中清除，仅保留统计。"))
       },'link'))
       if(b.retracted)action.append(hint('反馈已撤回 · '+when(b.retracted)))
       else if(b.reported)action.append(hint('已反馈 · '+when(b.reported)),button(uiText("撤回反馈"),()=>withdrawReport(row,b),'quiet red'))
       else if(b.canReport&&row.feedback&&['approved','paused','trial'].includes(row.status))
         action.append(button(uiText("反馈给作者"),()=>previewReport(row,b),'link'))
       const source=b.source==='automatic'?'自动采集 · '+b.label+(b.model?' · '+b.model:''):uiText("手动录入")
       records.append(node('div','learn-history',action,hint(source+(b.balanced===false?' · 缺少原先正确或错误的对照，不能算通过':'')),
         node('p',b.counts.broken?'red':'',counts(b.counts))))
     })
     parts.push(records)
   }
   if(row.previous.length||row.receipts.length){
     const audit=node('details','learn-source',node('summary','',uiText("引用回执与历史版本")))
     for(const event of row.receipts)audit.append(hint(when(event.created)+' · '+linked[event.kind]+(' '+uiText("· 第")+' ')+row.version+(' '+uiText("版"))))
     for(const prior of row.previous)audit.append(hint('第 '+prior.version+' 版 · '+prior.proof.samples+' 个输入 · '+counts(prior.proof.counts)))
     parts.push(audit)
   }
   if(row.assertions.length){
     const group=node('details','learn-source',node('summary','','本机检查项 · '+row.assertions.length))
     for(const a of row.assertions)group.append(node('p','',modeName[a.mode]+' · '+a.text))
     parts.push(group)
   }
   if(row.history.length){
     const group=node('div','',node('h3','',uiText("复验记录")))
     for(const run of row.history)group.append(node('div','learn-history',hint(when(run.at)+' · '+(run.auto?uiText("相关改稿自动对照"):uiText("手动输入的两份文本"))),node('p','',counts(run.counts))))
     parts.push(group)
   }
   if(row.origin==='ain')parts.push(hint(uiText("带入对话时会再次连接信息网检查版本。")))
   show(...parts)
 }
 const back=row=>button(uiText("返回方法"),()=>detail(row),'quiet')
 async function withdrawReport(row,batch){
   const c=await ainCall('status',{})
   if(!c.connected)throw Error(uiText("请先连接原信息网。"))
   show(bar(back(row),node('strong','',uiText("撤回反馈"))),node('strong','',row.lesson.problem),
     hint(c.name+' · '+c.url),hint(when(batch.at)+' · '+counts(batch.counts)),
     hint(uiText("撤回会让这批反馈退出中心统计。若有上一份有效反馈，中心会重新计入。本机统计和中心历史记录仍保留，已发出的内容无法收回。")),
     bar(button(uiText("确认撤回反馈"),async()=>{
       await save(row,'retract',{batch:batch.id,confirmed:true,connection:c.connection})
       tell(uiText("反馈已撤回。同步已签收可查看更新后的统计。"))
     },'line red')))
 }
 async function previewReport(row,batch){
   const c=await ainCall('status',{})
   if(!c.connected)throw Error(uiText("请先连接原信息网。"))
   show(bar(back(row),node('strong','',uiText("反馈给作者"))),node('p','',row.lesson.problem),
     hint((uiText("当前账号")+' ')+c.name+' · '+c.url+' · 原作者 '+row.source.author),
     node('strong','','第 '+(row.batches.length-row.batches.indexOf(batch))+' 批 · 锁定于 '+when(batch.locked)+' · '+batch.size+' 个输入'),
     node('p','',(batch.source==='automatic'?'本机自动采集':'本机手动录入')+' · '+counts(batch.counts)),
     hint(uiText("只发送这批统计、签收和版本标识、复验类型及证据摘要，不会发送样本、预期或实际结果。作者可看到你的账号。中心按账号统计最近一份反馈。")),
     bar(main(uiText("确认反馈"),async()=>{
       const result=await call('report',{...ref(row),batch:batch.id,confirmed:true,connection:c.connection})
       await refresh(result.row.id)
       tell(result.fresh?uiText("已反馈给作者。"):uiText("这份结果此前已反馈。"))
     })))
 }
 function shortInput(name,placeholder){
   const el=node('input')
   el.type='text';el.autocomplete='off';el.maxLength=1000;el.placeholder=placeholder
   return field(name,el)
 }
 function measured(batch,details){
   const panel=node('section','learn-measured',node('strong','','自动对照结果 · '+batch.label))
   const passed=batch.counts.fixed+batch.counts.held
   panel.append(node('p','', '答对 '+(batch.counts.held+batch.counts.broken)+' / '+batch.size+' → '+passed+' / '+batch.size),
     hint(counts(batch.counts)+(batch.balanced?'':'。基线全对或全错，本批不能算通过。')))
   for(const item of details){
     const state=item.before===item.expected?item.after===item.expected?'held':'broken':item.after===item.expected?'fixed':'missed'
     const data=node('dl','learn-pair')
     for(const [k,label] of [['expected',uiText("预期")],['before',uiText("不带方法")],['after',uiText("带方法")]]){
       data.append(node('dt','',label),node('dd',item[k]===item.expected?'learn-ok':'',item[k]))
     }
     panel.append(node('div','learn-case-result',node('strong',state==='broken'?'red':'',outcomes[state]+' · '+item.sample),data))
   }
   panel.append(hint(uiText("本机服务仅在完成后 5 分钟内提供明细。关闭页面后，长期保留的是统计和输入摘要。")))
   view.querySelector('.learn-measured')?.remove()
   view.querySelector('.learn-proof')?.after(panel)
   panel.scrollIntoView({block:'nearest'})
 }
 function watch(id,runId){
   const payload={id,run:runId}
   const progress=node('progress','learn-progress'),current=hint(uiText("正在核对进度…"))
   progress.setAttribute('aria-label',uiText("已完成对照的请求数"))
   current.setAttribute('role','status')
   const title=node('strong','',uiText("自动对照中"))
   const stop=button(uiText("停止对照"),async()=>{
     await call('autoStop',payload)
     stop.disabled=true;title.textContent=uiText("正在停止")
   },'line red')
   const refreshStatus=button(uiText("刷新进度"),()=>poll(),'quiet')
   refreshStatus.hidden=true
   show(bar(home(),title),progress,current,
     hint(uiText("关闭窗口后仍会继续。停止后不会再发起下一次请求，已经提交的请求可能仍然计费。")),
     bar(stop,refreshStatus))
   const here=()=>dialog.open&&progress.isConnected
   async function poll(){
     if(!here())return
     if(busy){setTimeout(poll,200);return}
     try{
       const {row,details}=await call('autoStatus',payload)
       if(!here())return
       refreshStatus.hidden=true
       const a=row.auto
       if(a.state==='running'){
         progress.max=a.size*2;progress.value=a.done*2
         current.textContent=a.label+' · 已发起 '+a.calls+' / '+progress.max+' 次 · 已完成 '+a.done+' / '+a.size+' 对'
         if(row.status==='paused')current.textContent+=' · 已暂停召回'
         setTimeout(poll,650)
       }else{
         const s=await call('state',{query})
         if(!here())return
         snapshot=s
         const actual=s.rows.find(x=>x.id===id)
         if(!actual){list();return}
         detail(actual);onChange?.()
         const batch=actual.batches.find(x=>x.id===runId)
         if(details&&batch)measured(batch,details)
         if(a.state!=='complete')tell(a.reason,a.state!=='stopped')
         else tell(uiText("已保存自动对照统计。没有向信息网发送结果。"))
       }
     }catch{
       if(!here())return
       current.textContent=uiText("暂时无法核对进度，请刷新或重新打开方法。请勿重复启动。")
       refreshStatus.hidden=false
     }
   }
   setTimeout(poll,0)
 }
 async function automatic(row){
   const options=await call('autoOptions',ref(row))
   const title=bar(back(row),node('strong','','自动对照 · 第 '+row.version+(' '+uiText("版"))))
   if(!options.engines.length){
     show(title,hint(uiText("未找到执行者。请先启动本机 Ollama 并准备对话模型，或配置工作台支持的模型命令行。")),
       bar(button(uiText("重新检测"),()=>automatic(row)),button(uiText("手动填写结果"),()=>register(row))))
     return
   }
   const select=node('select')
   select.add(new Option(uiText("选择同一执行者"),''))
   for(const item of options.engines)select.add(new Option(item.label+(item.model?' · '+item.model:' · 可能外发并计费'),item.id))
   const cases=node('div','learn-cases'),estimate=hint('')
   const sketch=main(uiText("预览请求"),async()=>{
     const samples=Array.from(cases.children,line=>{
       const [sample,expected]=Array.from(line.querySelectorAll('input'),n=>n.value)
       return {sample,expected}
     })
     const p=await call('autoPreview',{...ref(row),engine:select.value,samples})
     const check=node('input')
     check.type='checkbox'
     const confirmRun=main(uiText("开始自动对照"),async()=>{
       const r=await call('autoStart',{...ref(row),ticket:p.ticket,confirmed:check.checked})
       watch(row.id,r.run)
     })
     confirmRun.disabled=true
     check.onchange=()=>{confirmRun.disabled=!check.checked}
     const requests=node('div','learn-requests')
     p.requests.forEach((r,i)=>{
       const arm=r.arm==='before'?uiText("不带方法"):uiText("带方法")
       const body=node('details','learn-request',node('summary','',(i+1)+' · 输入 '+(r.index+1)+' · '+arm),
         node('div','learn-prompt',r.prompt))
       body.open=i===0
       requests.append(body)
     })
     show(bar(button(uiText("返回修改"),form,'quiet'),node('strong','','核对 '+p.requests.length+' 次模型任务')),
       node('strong','',p.engine.label+(p.engine.model?' · '+p.engine.model:'')),
       hint(p.engine.id==='ollama'?uiText("将请求发到本机 Ollama。请确认本机服务可信。"):
         uiText("题目、方法和适用范围将提交给所选命令行，可能传给服务商并产生费用。实际模型可能随账号配置变化。")),
       hint(uiText("每个输入分别作答两次，轮换先后顺序。预期值留在本机。点击展开各次请求，预览在 5 分钟后失效。")),
       requests,hint(uiText("完成后自动保存统计。检测到原本答对的题变错，会暂停推荐。中途停止不计为通过。")),
       ...(row.origin==='ain'?[hint(uiText("开始前会向原信息网核对版本和签收，不会发送样本。"))]:[]),
       node('label','choices',check,uiText("预期已独立核对。我同意按上述范围调用执行者并保存统计。")),bar(confirmRun))
   })
   function update(){
     const n=cases.childElementCount
     estimate.textContent=n+' 个输入 · '+(n*2)+' 次模型任务'
     sketch.disabled=!select.value||n<2||Array.from(cases.querySelectorAll('input')).some(el=>!el.value.trim())
   }
   select.onchange=update;cases.oninput=update
   function add(values=[]){
     if(cases.childElementCount>=8)throw Error('每批最多 8 个输入。')
     const line=node('div','learn-auto-sample',shortInput(uiText("样本输入"),uiText("例如，六场各 30 分钟，共几分钟？只答数字")),
       shortInput(uiText("预期值"),uiText("例如，180")),button(uiText("移除"),()=>{line.remove();update()},'quiet red'))
     const inputs=line.querySelectorAll('input')
     values.forEach((v,i)=>{inputs[i].value=v})
     cases.append(line);update()
   }
   add();add()
   const bulk=area('',4,16500)
   bulk.setAttribute('aria-label',uiText("两列样本"))
   bulk.placeholder=uiText("从表格复制输入、预期两列，每行一个样本，不含表头。")
   const paste=node('details','learn-source',node('summary','',uiText("从表格粘贴两列")),bulk,button(uiText("填入样本"),()=>{
     const lines=bulk.value.trim().split(/\r?\n/).map(line=>line.split('\t'))
     if(lines.length<2||lines.length>8||lines.some(line=>line.length!==2||line.some(v=>!v.trim()||v.length>1000)))
       throw Error('需要 2 至 8 行，每行两列用制表符分开，每格 1 至 1000 字。')
     if([...cases.querySelectorAll('input')].some(i=>i.value)&&!confirm(uiText("用表格替换已填入的输入和预期？")))return
     cases.replaceChildren();lines.forEach(add);bulk.value='';paste.open=false
   }))
   function form(){
     show(title,node('strong','',row.lesson.problem),
       hint(uiText("选 2 至 8 道答案明确的新题，兼顾简单题和容易出错的题。结果仅忽略首尾空白。请勿填入敏感信息。")),
       field(uiText("执行者"),select),paste,cases,bar(button(uiText("增加输入"),()=>add(),'link')),
       hint(uiText("不附带对话、证据或批注。点击预览不会启动模型。")),bar(estimate,node('span','push'),sketch))
   }
   form()
 }
 function register(row){
   const cases=node('div','learn-cases'),consent=node('input')
   consent.type='checkbox'
   const lock=main(uiText("锁定输入"),async()=>{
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
       shortInput(uiText("样本输入"),uiText("填写独立的实际输入")),shortInput(uiText("预期值"),uiText("正确答案")),shortInput(uiText("使用前"),uiText("原始结果")),
       button(uiText("移除"),()=>{line.remove();invalidate()},'quiet red'))
     const inputs=line.querySelectorAll('input')
     values.forEach((v,i)=>{inputs[i].value=v})
     cases.append(line);invalidate()
   }
   add();add()
   const bulk=area('',4,390000)
   bulk.setAttribute('aria-label',uiText("粘贴样本表格"))
   bulk.placeholder=uiText("输入、预期、使用前，每行三列，用制表符分隔。")
   const paste=node('details','learn-source',node('summary','',uiText("从表格粘贴多行")),bulk,
     button(uiText("填入样本"),()=>{
       const rows=bulk.value.trim().split(/\r?\n/).map(row=>row.split('\t'))
       if(rows.length>128||rows.some(arr=>arr.length!==3||arr.some(v=>v.length>1000||!v.trim())))throw Error('每行必须有三列，最多 128 行，每格最多 1000 字。')
       if([...cases.querySelectorAll('input')].some(i=>i.value)&&!confirm(uiText("用表格替换已填入的样本？")))return
       cases.replaceChildren()
       rows.forEach(add);bulk.value='';paste.open=false
     }))
   show(bar(back(row),node('strong','','新样本复验 · 1 / 2')),node('p','',row.lesson.problem),
     hint(uiText("选择未见过的输入，例如两笔不同的订单。至少有一笔原本算对、一笔原本算错。预期值按独立依据填写，比较时仅忽略首尾空白。")),
     paste,cases,bar(button(uiText("增加样本"),()=>add(),'link')),
     hint(uiText("锁定的输入和基线暂存于本机，可稍后继续。完成或取消后将从记录中移除原始值。")),
     node('label','choices',consent,uiText("这批输入未用于提炼方法，预期值已独立核对。")),bar(lock))
 }
 function measure(row,plan){
   const cases=node('div','learn-cases'),preview=stack()
   const inputs=plan.samples.map(s=>{
     const after=shortInput(uiText("使用后"),uiText("填写实测值"))
     cases.append(node('div','learn-measure',node('div','',node('strong','',s.sample),hint('原结果 · '+s.before)),after))
     return after.querySelector('input')
   })
   cases.oninput=()=>preview.replaceChildren()
   const base={...ref(row),batch:plan.id}
   const check=main(uiText("核对结果"),async()=>{
     const results=inputs.map((el,i)=>({key:plan.samples[i].key,after:el.value}))
     const r=await call('evaluate',{...base,results})
     preview.replaceChildren(node('strong','','核对 '+r.size+' 个输入 · 保存后显示预期与差异'))
     results.forEach((s,i)=>preview.append(hint(plan.samples[i].sample+' · '+plan.samples[i].before+' → '+s.after)))
     preview.append(hint(uiText("保存后不能更改本轮实测值。如果出现退步，系统将暂停召回这条方法。")))
     preview.append(bar(main(uiText("保存这批结果"),async()=>{
       const saved=await save(row,'complete',{batch:plan.id,confirmed:true,results})
       const report=node('details','learn-source learn-just-saved',node('summary','','本批 · '+counts(saved.counts)))
       report.append(hint(uiText("本次对照明细仅在当前页面展示。")))
       saved.outcomes.forEach((state,i)=>{
         report.append(node('div','learn-audit',node('strong',state==='broken'?'red':'',outcomes[state]),
           node('span','',plan.samples[i].sample+' · 预期 '+saved.expected[i]+' · 实测 '+results[i].after)))
       })
       report.open=results.length<=5
       view.querySelector('.learn-proof')?.after(report)
       tell(uiText("已保留本机统计。样本原文没有发给信息网。"))
     })))
     preview.scrollIntoView({block:'nearest'})
   })
   show(bar(back(row),node('strong','','已锁定 · 2 / 2')),node('p','',row.lesson.problem),
     hint(uiText("按锁定的输入测试。为避免照抄预期，保存结果后才会显示答案。未保存的实测值只保留到关闭此页。")),
     cases,bar(check,button(uiText("取消这批复验"),()=>{
       if(confirm(uiText("确认删除这批锁定的输入及未提交结果？")))return save(row,'cancelPlan',{batch:base.batch,confirmed:true})
     },'quiet red')),preview)
 }
 function replay(row){
   const before=area('',5,350000),after=area('',5,350000),result=stack()
   const invalidate=()=>result.replaceChildren()
   before.oninput=after.oninput=invalidate
   const check=main(uiText("对照检查"),async()=>{
     const values={before:before.value,after:after.value}
     const {trial}=await call('preview',{...values,assertions:row.assertions})
     result.replaceChildren(node('strong','',counts(trial.counts)))
     for(const item of trial.results){
       result.append(node('div','learn-audit',node('strong',item.outcome==='broken'?'red':'',outcomes[item.outcome]),node('span','',modeName[item.mode]+' · '+item.text)))
     }
     if(trial.counts.broken)result.append(hint(uiText("保存后将暂停召回这条方法，直到重新审核。")))
     result.append(bar(main(uiText("保存复验"),()=>save(row,'replay',values))))
     result.scrollIntoView({block:'nearest'})
   })
   show(bar(button(uiText("返回方法"),()=>detail(row),'quiet'),node('strong','',uiText("复验两份文本"))),
     hint(uiText("使用同一输入、同一套独立确认的检查项。差异描述不代表因果。文本只在本机比较，保存结果不上传。")),
     field(uiText("使用前"),before),field(uiText("使用后"),after),bar(check),result)
 }
 run(async()=>{
   await refresh(id)
   if(discoverOnOpen&&dialog.open)await discover(query)
 })
 return dialog
}
