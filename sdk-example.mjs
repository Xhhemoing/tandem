// The scaffold is text. The SDK interpreter is the only program evaluator.
export const starter=`// tandem-sdk-1 {"id":"release-desk","title":"Release Desk","version":1,"description":"Track release checks. Share only the open items and a progress count.","permissions":["draft","material","transfer"]}
function init(){
  return {next:4,items:[
    {id:1,name:"Verify the installer",passed:false},
    {id:2,name:"Confirm rollback steps",passed:false},
    {id:3,name:"Review release notes",passed:false}
  ]};
}
function count(s){
  let passed=0;
  for(const item of s.items){if(item.passed){passed=passed+1;}}
  return passed;
}
function card(item){
  return box(row(badge(item.passed?"Passed":"Open"),text(item.name)),
    row(button("pass",item.passed?"Reopen":"Pass",item.id),button("remove","Remove",item.id)));
}
function view(s){
  let cards=[];
  for(const item of s.items){cards=append(cards,card(item));}
  return stack(meter("Release checks",count(s),s.items.length||1),
    row(entry("check","New check"),button("add","Add check")),cards,
    text("Up to 12 checks. The report contains the count and open items only."));
}
function update(s,e){
  if(e.id==="add"||e.id==="receive"){
    let name=trim(e.id==="receive"?e.value:e.fields.check);
    if(!name||s.items.length>=12){return s;}
    return {next:s.next+1,items:append(s.items,{id:s.next,name:name,passed:false})};
  }
  let items=[];
  for(const item of s.items){
    if(item.id!==e.value){items=append(items,item);}
    if(item.id===e.value&&e.id==="pass"){items=append(items,{id:item.id,name:item.name,passed:!item.passed});}
  }
  return {next:s.next,items:items};
}
function report(s){
  let summary="Release checks: "+count(s)+"/"+s.items.length+" passed.";
  for(const item of s.items){if(!item.passed){summary=summary+"\\n- "+item.name;}}
  return summary;
}`
export const examples=[
 {name:'Only open checks go into the handoff',steps:[{action:'pass',value:1,fields:{check:''}}],
  report:'Release checks: 1/3 passed.\n- Confirm rollback steps\n- Review release notes'},
 {name:'Add, remove and reopen by stable ID',steps:[{action:'add',fields:{check:'Inspect mobile layout'}},
   {action:'pass',value:2,fields:{check:''}},{action:'remove',value:3,fields:{check:''}},{action:'pass',value:2,fields:{check:''}}],
  report:'Release checks: 0/3 passed.\n- Verify the installer\n- Confirm rollback steps\n- Inspect mobile layout'},
 {name:'Receive text as one pending check',steps:[{receive:'Confirm the on-call contact'}],
  report:'Release checks: 0/4 passed.\n- Verify the installer\n- Confirm rollback steps\n- Review release notes\n- Confirm the on-call contact'}
]
