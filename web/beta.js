import {tr as uiText,english} from './locale.js'
const scenarios={writing:uiText("撰写与校对"),research:uiText("调研与核对"),code:uiText("代码与排错"),coordination:uiText("团队协作"),other:uiText("其他")}
const ratings={skip:uiText("暂不评价"),easy:uiText("能独立完成"),help:uiText("需要帮助"),blocked:uiText("未能完成")}
const issues={skip:uiText("暂不选择"),none:uiText("没有困难"),start:uiText("初次上手"),routing:uiText("执行与分工"),review:uiText("评审与回写"),learning:uiText("经验复用"),app:uiText("使用应用"),sharing:uiText("多人同步"),reliability:uiText("稳定性")}
const modes={solo:uiText("直接执行"),team:uiText("双路复核"),crew:uiText("自主组队"),desk:uiText("本机整理"),framework:uiText("本机工具")}
const votes={...modes,tie:uiText("两份相当"),neither:uiText("都不采纳")}
const durations=[uiText("不足 1 分"),uiText("1 至 5 分"),uiText("5 至 15 分"),uiText("15 分以上"),uiText("缺少时长")]
function node(tag,cl,...children){
 const el=document.createElement(tag)
 el.className=cl
 el.append(...children)
 return el
}
const bar=(...nodes)=>node('div','bar',...nodes)
const hint=text=>node('p','hint',text)
const section=(...nodes)=>node('div','betaSection',...nodes)
const title=text=>node('h3','',text)
const timeText=iso=>new Date(iso).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const ratio=(x,y)=>y?x+' / '+y:uiText("暂无")
const group=(obj,labels)=>Object.entries(obj).filter(([,n])=>n).sort((a,b)=>b[1]-a[1]).map(([key,n])=>labels[key]+' '+n+(' '+uiText("份"))).join(' · ')||uiText("暂无")
function select(name,labels,initial){
 const el=node('select','')
 el.setAttribute('aria-label',name)
 for(const [key,label] of Object.entries(labels))el.append(new Option(label,key,false,key===initial))
 return node('label','field',name,el)
}
function optIn(label,submit){
 const box=node('input','')
 box.type='checkbox'
 submit.disabled=true
 box.onchange=()=>{submit.disabled=!box.checked}
 return node('label','betaOpt',box,label)
}
function rowsOf(report){
 const total={runs:0,done:0,open:0,stopped:0,errors:0,steps:0,retries:0,repairs:0,followups:0,reviewed:0,adopted:0,elapsed:[0,0,0,0,0]}
 for(const row of Object.values(report.modes)){
   for(const key of Object.keys(total))if(key!=='elapsed')total[key]+=row[key]
   row.elapsed.forEach((n,i)=>total.elapsed[i]+=n)
 }
 return {...report,total}
}
function metrics(data){
 const t=data.total,a=data.activity
 const metric=(label,n)=>node('div','',node('span','',label),node('strong','',n))
 const list=node('div','betaFigures',metric(uiText("新增任务"),t.runs),metric('完成 / 全部',ratio(t.done,t.runs)),metric('采纳 / 已评',ratio(t.adopted,t.reviewed)))
 const events=hint((uiText("保存个人决定")+' ')+a.review+(' '+uiText("次 · 团队采纳")+' ')+a.accept+(' '+uiText("次 · 团队退回")+' ')+a.reject+(' '+uiText("次")))
 const info=hint((uiText("执行")+' ')+t.steps+(' '+uiText("步 · 额外重试")+' ')+t.retries+(' '+uiText("次 · 组队返修")+' ')+t.repairs+(' '+uiText("次 · 接续")+' ')+t.followups+(' '+uiText("轮")))
 const waiting=hint((uiText("未完成")+' ')+t.open+(' '+uiText("项 · 停止")+' ')+t.stopped+(' '+uiText("项 · 出错")+' ')+t.errors+(' '+uiText("项")))
 const details=node('details','betaDetails',node('summary','',uiText("查看执行方式和耗时")))
 if(t.runs){
   const table=node('table','betaTable')
   const cells=(tag,items)=>node('tr','',...items.map(text=>node(tag,'',text)))
   table.append(node('thead','',cells('th',[uiText("执行方式"),'完成 / 总计','采纳 / 已评',uiText("重试")])))
   const body=node('tbody','')
   for(const [k,r] of Object.entries(data.modes)){
     const tr=cells('td',[modes[k],ratio(r.done,r.runs),ratio(r.adopted,r.reviewed),r.retries])
     body.append(tr)
   }
   table.append(body);details.append(table)
   details.append(hint(uiText("完成用时包含等待外部回复。已完成任务按用时分组，单位为项。")))
   const dist=node('div','betaTime')
   for(const [i,n] of t.elapsed.entries()){
     if(!n&&i===4)continue
     const meter=node('progress','')
     meter.max=t.done||1;meter.value=n;meter.setAttribute('aria-label',durations[i])
     dist.append(node('span','',durations[i]),meter,node('span','',n))
   }
   details.append(dist)
 }else details.append(hint(uiText("目前仅有团队操作或尚未创建任务。")))
 details.append(hint(uiText("个人采纳按已保存决定的任务计算。团队操作另计。重试指同一步重新执行，接续不一定是返工。")))
 return section(list,info,waiting,events,details)
}
function payload(report){
 return node('details','betaDetails',node('summary','',uiText("查看文件全部内容")),node('pre','betaJson',JSON.stringify(report,null,2)))
}
function download(report){
 const link=node('a','')
 const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
 link.href=url;link.download='tandem-feedback-'+report.scenario+'.json'
 document.body.append(link);link.click();link.remove()
 setTimeout(()=>URL.revokeObjectURL(url),15000)
}
export function openBeta({call,openSample}){
 const dialog=node('dialog','betaPanel'),close=node('button','quiet',uiText("关闭"))
 const view=node('div','stack betaView'),status=node('p','betaStatus hint'),nav=node('div','bar betaTabs')
 dialog.setAttribute('aria-label',uiText("内测反馈"))
 dialog.onclose=()=>dialog.remove()
 dialog.onkeydown=e=>e.stopPropagation()
 close.onclick=()=>dialog.close()
 status.setAttribute('role','status')
 dialog.append(node('div','modalhead',node('b','',uiText("内测反馈")),close),nav,status,view)
 document.body.append(dialog);dialog.showModal()
 let busy=false,focus='all',tab='trial',draft={}
 function message(text,error=false){
   status.classList.toggle('red',error)
   status.textContent=text;dialog.scrollTop=0
 }
 async function run(fn){
   if(!dialog.open||busy)return
   busy=true;dialog.setAttribute('aria-busy','true');nav.inert=true;view.inert=true
   status.textContent=''
   try{await fn()}catch(e){message(e.message||uiText("操作未完成，请重试。"),true)}
   finally{nav.inert=false;view.inert=false;busy=false;dialog.removeAttribute('aria-busy')}
 }
 function button(name,fn,cls='line'){
   const el=node('button',cls,name)
   el.type='button';el.onclick=()=>run(fn)
   return el
 }
 const main=(label,fn)=>button(label,fn,'main')
 const back=()=>button(uiText("返回"),()=>refresh(),'quiet')
 function show(...items){
   if(!dialog.open)return
   const tabs=[['trial',uiText("试用记录")],['summary',uiText("汇总反馈")]].map(([k,label])=>{
     const b=button(label,()=>refresh(k),'quiet')
     b.setAttribute('aria-pressed',String(tab===k))
     return b
   })
   nav.replaceChildren(...tabs)
   view.replaceChildren(...items)
   dialog.scrollTop=0
 }
 async function refresh(to=tab){
   const state=await call('state',{focus})
   tab=to
   if(tab==='summary')return summary(state)
   if(state.active)return observe(state.active)
   const guide=section(title(uiText("先花一分钟，核对访谈排期")),node('p','',uiText("在示例团队看一份提案，把 6 场访谈和每场 30 分钟对上，再决定是否采纳。")),
     hint(uiText("单独创建练习项目，无需模型账号。示例不计入反馈。")))
   guide.append(bar(button(uiText("打开示例团队"),async()=>{await openSample();dialog.close()}),
     button(english?'Inspect model trials':'查看模型实测',()=>window.open('/lab.html#'+(english?'en':'zh'),'_blank','noopener'))))
   if(state.kind!=='project'){
     show(section(title((state.kind==='sample'?uiText("示例"):uiText("导入"))+uiText("项目仅供练习")),
       hint(uiText("切回自己的项目后即可开始记录。来自其他人的反馈可在「汇总反馈」中导入。"))),
       state.kind==='sample'?bar(main(uiText("返回工作台"),()=>dialog.close())):guide)
     return
   }
   const scenario=select(uiText("任务类型"),scenarios,'writing')
   const start=main(uiText("开始记录"),async()=>{
     await call('start',{scenario:scenario.querySelector('select').value,confirmed:true})
     await refresh()
   })
   show(guide,section(title(uiText("记录一次实际试用")),hint(uiText("选择一种任务，照常使用并肩。完成后回到这里核对结果。仅统计当前项目开始后的新任务与操作，关闭窗口后仍会继续。")),
     scenario,optIn(uiText("同意在本机记录本项目的试用统计"),start),bar(start)),
     hint(uiText("不会自动上传。反馈文件不含项目名、正文、模型名称、设备信息或精确时间，导出前可以逐项检查。")))
 }
 function compare(id,pair){
   let pick=''
   const submit=main(uiText("提交选择"),async()=>{
     await call('vote',{id,key:pair.key,pick})
     await refresh()
   })
   submit.disabled=true
   const options=node('div','betaVotes')
   for(const [value,name] of Object.entries({left:uiText("更喜欢甲稿"),right:uiText("更喜欢乙稿"),tie:votes.tie,neither:votes.neither})){
     const radio=node('input','')
     radio.type='radio';radio.name='betaVote';radio.value=value
     radio.onchange=()=>{pick=radio.value;submit.disabled=false}
     options.append(node('label','betaOpt',radio,name))
   }
   const answer=(name,text)=>{
     const body=node('div','betaAnswer',text)
     body.tabIndex=0;body.setAttribute('aria-label',name+uiText("正文"))
     return section(title(name),body)
   }
   show(section(title(uiText("同题盲评")),node('div','betaGoal',pair.goal),
      hint(uiText("按事实准确、满足要求、可直接使用这三点比较。两稿顺序随机，隐藏了执行方式，正文原样保留。"))),
     node('div','betaPair',answer(uiText("甲稿"),pair.left),answer(uiText("乙稿"),pair.right)),
     options,hint(uiText("每次记录只能选一次。题目和正文留在本机，仅结果进入反馈。")),bar(submit,back()))
 }
 function observe(a){
   if(a.id!==draft.id)draft={id:a.id,rating:'skip',issue:'skip'}
   const rating=select(uiText("试用体验"),ratings,draft.rating),issue=select(uiText("最不顺手的环节"),issues,draft.issue)
   rating.querySelector('select').onchange=e=>draft.rating=e.target.value
   issue.querySelector('select').onchange=e=>draft.issue=e.target.value
   const comparison=a.comparison==='voted'?hint(uiText("本轮已完成盲评，预览时可见执行方式。")):
     a.comparison==='available'?bar(button(uiText("开始同题盲评"),async()=>compare(a.id,await call('compare',{id:a.id}))),
       hint(uiText("已有两份输入相同的成果。此项可跳过。"))):
     node('details','betaDetails',node('summary','',uiText("怎样做同题盲评？")),hint(uiText("分别开两次新对话，用相同的目标、材料和记忆设置，选择不同执行方式。直接执行、双路复核和自主组队都可以。完成后刷新统计。团队资料、接续任务和导入内容不参与。")))
   const preview=main(uiText("预览反馈"),async()=>{
     const {report}=await call('preview',{id:a.id,rating:rating.querySelector('select').value,issue:issue.querySelector('select').value})
     review(report,'preview')
   })
   const cancel=button(uiText("取消记录"),()=>{
     show(title(uiText("丢弃本次试用统计？")),hint(uiText("将停止这次记录，不影响项目中的任何成果。")),bar(back(),
       button(uiText("确认丢弃"),async()=>{await call('cancel',{id:a.id,confirmed:true});await refresh();message(uiText("已停止并丢弃本次记录。"))},'line red')))
   },'quiet red')
   show(section(bar(title(uiText("本项目正在记录")),node('span','betaChip',scenarios[a.scenario])),hint((uiText("始于")+' ')+timeText(a.started)+uiText("。回到工作台执行任务，然后重新打开这里。")),
     bar(button(uiText("返回工作台"),()=>dialog.close()),button(uiText("刷新统计"),()=>refresh(),'quiet'))),
     metrics(a),comparison,node('div','betaPair',rating,issue),bar(preview,cancel),
     hint(uiText("保存会结束本次记录。仍在进行的任务将按当前状态计入。")))
 }
 function review(report,origin,stage){
   const items=[section(title(({preview:uiText("核对本次反馈"),incoming:uiText("核对待导入反馈"),local:uiText("本机记录"),import:uiText("已导入的反馈")})[origin]),
     hint(scenarios[report.scenario]+' · '+ratings[report.rating]+' · '+issues[report.issue])),
     metrics(rowsOf(report))]
   if(report.pair){
     const {a,b,pick}=report.pair
     items.push(section(title(uiText("同题盲评")),hint(modes[a]+(' '+uiText("与")+' ')+modes[b]+' · '+(pick===a||pick===b?uiText("偏好"):'')+votes[pick])))
   }
   items.push(payload(report))
   if(origin==='preview'){
     items.push(hint(uiText("仅保存在本项目。之后仍可选择导出或删除。")),bar(main(uiText("结束记录并保存"),async()=>{
       const saved=await call('save',{report,confirmed:true})
       review(saved.report,'local')
       message(uiText("本次记录已结束，反馈仅保存在本机。"))
     }),back()))
   }else if(origin==='incoming'){
     items.push(hint(uiText("文件内容由提供者自报。编号只用于去重，无法确认身份和统计真实性。")),bar(main(uiText("确认导入"),async()=>{
       await call('import',{stage,confirmed:true})
       focus='all'
       await refresh('summary');message(uiText("已导入 1 份。"))
     }),back()))
   }else{
     if(origin==='local'){
       const save=main(uiText("导出 JSON"),()=>{
         download(report)
         message(uiText("已请求下载。请在下载目录中核对文件，自行选择是否分享。"))
       })
       items.push(hint(uiText("导出的文件含一次性随机反馈编号。即使没有姓名，小样本和任务类型仍可能透露身份。")),
         optIn(uiText("已核对内容，同意保存为本机文件"),save),bar(save))
     }
     items.push(bar(button(uiText("查看汇总"),()=>{focus='all';return refresh('summary')}),
       button(uiText("删除反馈"),()=>{
         show(title(uiText("删除这份反馈？")),hint(uiText("仅删除本机汇总中的这份记录，已经下载的副本会保留。")),bar(back(),
           button(uiText("确认删除"),async()=>{await call('remove',{id:report.id,confirmed:true});await refresh('summary');message(uiText("已删除。"))},'line red')))
       },'quiet red')))
   }
   show(...items)
 }
 function summary(state){
   const input=node('input','')
   input.type='file';input.accept='.json,application/json';input.hidden=true
   input.onchange=()=>run(async()=>{
     const file=input.files?.[0]
     input.value=''
     if(!file)return
     if(file.size>8192)throw Error(uiText("反馈文件不能超过 8 KiB。"))
     let report
     try{report=JSON.parse(await file.text())}
     catch{throw Error(uiText("无法读取反馈文件，请选择未修改的 JSON。"))}
     const result=await call('check',{report})
     if(result.duplicate){message(uiText("这份反馈已导入过或已在本机保存，未重复计入。"));return}
     review(result.report,'incoming',result.stage)
   })
   const filter=select(uiText("任务类型"),{all:uiText("全部类型"),...scenarios},focus)
   filter.querySelector('select').onchange=e=>run(async()=>{focus=e.target.value;await refresh()})
   const s=state.summary
   const items=[section(bar(title((uiText("共")+' ')+s.samples+(' '+uiText("份 · 导入")+' ')+s.imported+(' '+uiText("份"))),node('span','push'),button(uiText("导入反馈"),()=>input.click()),input),filter,
     hint(uiText("只汇总本项目已保存和导入的反馈。按随机编号去重，份数不代表独立用户数。")))]
   if(s.samples){
     items.push(metrics(s))
     if(Object.keys(s.comparisons).length){
       const comparison=section(title(uiText("同题盲评")))
       for(const group of Object.values(s.comparisons)){
         const line=Object.entries(group).map(([k,n])=>votes[k]+' '+n+(' '+uiText("票")))
         comparison.append(node('p','',line.join(' · ')))
       }
       comparison.append(hint(uiText("每份反馈最多一票，按执行方式分组。偏好受题目和模型等因素影响。")))
       items.push(comparison)
     }
     items.push(section(title(uiText("试用体验")),hint(group(s.ratings,ratings)),title(uiText("最不顺手的环节")),hint(group(s.issues,issues))))
     const list=section(title(uiText("逐份核对")))
     for(const [i,row] of state.rows.entries()){
       const b=button('',async()=>{
         const saved=await call('read',{id:row.id})
         review(saved.report,saved.origin)
       },'betaRow')
       b.append(node('span','',scenarios[row.scenario]+' · '+row.runs+(' '+uiText("项任务")),node('small','',(row.origin==='local'?uiText("本机"):uiText("导入"))+' · '+ratings[row.rating]+' · '+issues[row.issue])),
          node('span','push'),node('span','betaDetailLink',uiText("查看")))
       b.setAttribute('aria-label',(uiText("查看第")+' ')+(i+1)+(' '+uiText("份反馈")))
       list.append(b)
     }
     items.push(list)
   }else items.push(hint(uiText("当前范围暂无反馈。可以先完成一次试用记录，或导入体验者自愿分享的 JSON 文件。")))
   show(...items)
 }
 run(()=>refresh())
 return dialog
}
