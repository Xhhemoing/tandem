export const board=`// tandem-sdk-1 {"id":"delivery-board","version":1,"title":"交付看板","description":"把待办逐个验收，交接时只带走尚未完成的事项。","permissions":["transfer","draft","material"]}
function init(){
  return {next:3,tasks:[
    {id:1,name:"核对访谈时长和结束时间",done:false},
    {id:2,name:"补充受访者确认方式",done:false}
  ]};
}
function completed(s){
  let count=0;
  for(const t of s.tasks){if(t.done){count=count+1;}}
  return count;
}
function card(t){
  return box(row(badge(t.done?"已完成":"待处理"),text(t.name)),
     row(button("toggle",t.done?"重新打开":"完成",t.id),button("drop","移除",t.id)));
}
function view(s){
  let list=[];
  for(const t of s.tasks){list=append(list,card(t));}
  return stack(meter("验收进度",completed(s),s.tasks.length||1),
    row(entry("task","新增事项"),button("add","添加")),list,
    text("每次处理一项，最多保留 12 项。新输入请先点添加。"));
}
function update(s,e){
  if(e.id==="add"||e.id==="receive"){
    let note=trim(e.id==="receive"?e.value:e.fields.task);
    if(!note||s.tasks.length>=12){return s;}
    return {next:s.next+1,tasks:append(s.tasks,{id:s.next,name:note,done:false})};
  }
  let tasks=[];
  for(const t of s.tasks){
    if(t.id!==e.value){tasks=append(tasks,t);}
    if(t.id===e.value&&e.id==="toggle"){tasks=append(tasks,{id:t.id,name:t.name,done:!t.done});}
  }
  return {next:s.next,tasks:tasks};
}
function report(s){
  let out="已完成 "+completed(s)+" / "+s.tasks.length+" 项。";
  for(const t of s.tasks){if(!t.done){out=out+"\\n待处理 · "+t.name;}}
  return out;
}`

export const notebook=`// tandem-sdk-1 {"id":"handover","version":1,"title":"交接簿","description":"接收看板摘要，追加自己的复核记录。最近的记录排在前面。","permissions":["transfer","material"]}
function init(){return {log:[]};}
function view(s){
  let notes=[];
  for(const note of s.log){notes=append(notes,box(row(badge(note.source),button("remove","移除",note.number)),text(note.body)));}
  return stack(metric("交接记录",s.log.length),row(entry("remark","补充说明"),button("new","记一条")),notes,
    text("从其他小应用选择交给小应用，核对后接收摘要。最多保留 12 条。"));
}
function update(s,e){
  let list=[];
  if(e.id!=="remove"){
    let message=trim(e.id==="receive"?e.value:e.fields.remark);
    if(!message||s.log.length>=12){return s;}
    list=[{number:s.log.length+1,source:e.id==="receive"?"应用摘要":"我的说明",body:message}];
  }
  let seq=0;
  for(const note of s.log){
    if(e.id!=="remove"||e.value!==note.number){
      seq=seq+1;
      list=append(list,{number:s.log.length+1-seq,source:note.source,body:note.body});
    }
  }
  return {log:list};
}
function report(s){
  for(const note of s.log){return note.body;}
  return "暂无交接记录。";
}`

export function sdkPrompt(goal){
 return [
  '请按用户目标编写并肩工作台小应用。目标如下。',goal,
  '只输出一个 tandem-sdk 代码块。首行 // tandem-sdk-1 后跟单行 JSON，id 用小写英文字母开头和小写字母数字连字符。version 为正整数。permissions 默认 []。按需申请 draft 或 material。只有能接收摘要时才声明 transfer。',
  '仅用 SDK 子集。命名函数、双引号字符串、数字、布尔、对象、数组、点取值和 .length。let 局部变量可重新赋值。每次赋值、return 后必须加分号。可用 if/else 和 for(const x of list)，均必须有花括号。只用 + - * / % === !== && || ! 比较与三元。禁止索引、方法、箭头函数、简写属性、HTML、网络或外部代码。',
  '内置函数 append(list,item) 返回新数组，trim(text)、contains(text,part)、lower(text)、clip(text,字数)、split(text,分隔符)、decimal(十进制字符串)、round(number)。界面使用 stack(...组件或数组)、row(...)、box(...)、heading(标题)、badge(标签)、text(文本)、metric(名称,值)、meter(名称,进度,正数总量)、entry(标识,标签)、button(标识,按钮名,可选文字或数字)。按钮标识小写字母开头。entry 标识只用英文字母数字下划线。',
  '必须实现 init()、view(s)、update(s,e)、report(s)。按钮触发 update，e.id、e.value 和 e.fields.输入标识 取点击前输入。transfer 手动交接时 e.id 为 receive，e.value 为摘要。状态只允许 JSON 数据对象，不得改变参数属性，须返回新对象。report 返回 4800 字以内字符串。不得请求真实数据和账号。',
  '参考以下交接簿，请按需求重写名称和逻辑。',notebook
 ].join('\n')
}
