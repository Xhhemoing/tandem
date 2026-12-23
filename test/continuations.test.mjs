import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setImmediate as settle} from 'node:timers/promises'
import {coordinator,prepare} from '../work.mjs'
import {dbAt,entry,findJob,publicJob} from '../store.mjs'

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'tandem-continue-'))
  const calls=[]
  const worker=opts=>{
    const pending=Promise.withResolvers()
    calls.push({...opts,...pending})
    return pending.promise
  }
  const db=dbAt(dir)
  const pid=db.add('工作区',[
    {title:'参考',text:'初始资料'},
    {title:'偏好',text:'不得转发的记忆',kind:'memory'}
  ])
  let queue
  const open=()=>{
    queue?.shutdown()
    queue=coordinator(db,{runEngine:worker,runFramework:worker})
    queue.recover()
  }
  open()
  t.after(()=>{queue.shutdown();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})})
  const read=()=>db.read(pid)
  const job=id=>findJob(read(),id)
  function start(opts={},skill=''){
    const id=db.edit(pid,p=>{
      const j=prepare(p,{mode:'solo',goal:'第一轮',engine:'external',...opts},skill)
      p.jobs.unshift(j)
      return j.id
    })
    queue.pump(pid,id)
    return id
  }
  function finish(id,text,index=0){
    const s=job(id).stages[index]
    queue.submit(pid,id,s.id,text,'助手',s.attempt)
  }
  return {db,pid,read,job,start,finish,open,calls,get q(){return queue}}
}

test('history follows only the selected branch, trims old turns and respects a history break', t=>{
  const f=fixture(t)
  const doc=f.read().entries[0]
  const side=f.start({goal:'其他分支'})
  f.finish(side,'另一分支答复')
  let previous=''
  for(let n=0;n<6;n++){
    previous=f.start({goal:'目标'+n,previous,docs:[doc.id],skill:'chosen',skillName:'仅本轮'},'技能正文')
    f.finish(previous,'成果'+n+'长'.repeat(n===4?8500:1))
    f.db.edit(f.pid,p=>{findJob(p,previous).review='决定'+n})
  }
  const id=f.start({goal:'继续',previous,memory:false})
  const j=f.job(id)
  const input=j.stages[0].prompt
  assert.match(input,/目标2[\s\S]+成果2[\s\S]+决定2[\s\S]+目标3[\s\S]+目标4[\s\S]+目标5[\s\S]+成果5[\s\S]+决定5/)
  assert.doesNotMatch(input,/目标0|目标1|另一分支|初始资料|技能正文|不得转发的记忆/)
  assert.ok(input.length<7000)
  assert.doesNotMatch(JSON.stringify(publicJob(j)),/成果2|成果3|成果4|成果5/)
  f.finish(id,'结果六')
  const noHistory=f.start({goal:'继续七',previous:id,history:false,memory:false})
  assert.doesNotMatch(f.job(noHistory).context,/成果5|决定5/)
  assert.match(f.job(noHistory).context,/结果六/)
  f.finish(noHistory,'单独的一轮')
  const next=f.start({previous:noHistory,memory:false})
  assert.match(f.job(next).context,/单独的一轮/)
  assert.doesNotMatch(f.job(next).context,/结果六|成果5/)
})

test('explicit document text is private to its turn and ignored by local framework features', t=>{
  const f=fixture(t)
  const document={title:'草案',text:'批注仅发给本轮'}
  const id=f.start({document})
  const j=f.job(id)
  assert.match(j.stages[0].prompt,/草案[\s\S]+批注仅发给本轮/)
  assert.doesNotMatch(JSON.stringify(publicJob(j)),/批注仅发给本轮/)
  f.finish(id,'已完成')
  const second=f.start({previous:id})
  assert.doesNotMatch(f.job(second).context,/批注仅发给本轮/)
  const local=f.start({mode:'framework',feature:'think',document,previous:id})
  assert.equal(f.job(local).context,'')
  assert.equal(f.calls[0].query,'第一轮')
  assert.throws(()=>f.start({document:{title:'空白',text:''}}))
})

test('long goals retain the latest correction; disabling memory filters matching decisions',t=>{
  const f=fixture(t)
  const first=f.start({goal:'有隐私设置'})
  f.finish(first,'前期草稿')
  const second=f.start({goal:'讨论'.repeat(110)+'只允许内部评审',previous:first})
  f.finish(second,'修订文案')
  f.db.edit(f.pid,p=>{
    for(const id of [first,second])findJob(p,id).review='不得转发的记忆'
  })
  const last=f.start({previous:second,memory:false})
  const input=f.job(last).stages[0].prompt
  assert.match(input,/前期草稿[\s\S]*只允许内部评审[\s\S]*修订文案/)
  assert.doesNotMatch(input,/不得转发的记忆/)
})

test('a chain of queued follow-ups never nests the original context or reintroduces dropped turns',t=>{
  const f=fixture(t)
  let id=f.start({goal:'初始',document:{title:'样例',text:'原稿只出现一次'}})
  f.db.edit(f.pid,p=>{findJob(p,id).documentOf='source-job'})
  for(let i=1;i<=9;i++){
    f.q.enqueue(f.pid,id,'改第'+i+'版')
    f.finish(id,'第'+i+'条回答')
    const child=f.job(f.job(id).next)
    assert.equal(child.documentOf,'source-job')
    assert.equal(child.context.split('原稿只出现一次').length,2)
    assert.ok(child.context.length<1000)
    assert.ok(child.context.includes('第'+i+'条回答'))
    if(i>4)assert.equal(child.context.includes('第'+(i-4)+'条回答'),false)
    id=child.id
  }
})

test('an optional older excerpt yields to recent work when the context limit is reached', t=>{
  const f=fixture(t)
  const first=f.start()
  f.finish(first,'历史'.repeat(400))
  const second=f.start({previous:first})
  f.finish(second,'本轮'.repeat(31800))
  const next=f.start({previous:second,memory:false})
  assert.doesNotMatch(f.job(next).context,/历史/)
  assert.equal(f.job(next).context.endsWith('本轮'.repeat(31800)),true)
})

test('external steps allow one editable instruction and consume it atomically once', t=>{
  const f=fixture(t)
  const id=f.start({mode:'team',peer:'external',judge:'external',memory:false,history:false})
  assert.throws(()=>f.q.enqueue(f.pid,id,' '))
  assert.throws(()=>f.q.enqueue(f.pid,id,'a'.repeat(5001)))
  assert.throws(()=>f.q.enqueue(f.db.add('另一个项目'),id,'误发'))
  f.q.enqueue(f.pid,id,'待编辑')
  assert.equal(publicJob(f.job(id)).queued.goal,'待编辑')
  f.q.enqueue(f.pid,id,'修订版')
  assert.equal(f.read().jobs.length,1)
  f.finish(id,'甲',0)
  f.finish(id,'乙',1)
  assert.equal(f.read().jobs.length,1)
  assert.doesNotMatch(f.job(id).stages[2].prompt,/待编辑|修订版/)
  f.finish(id,'核对后结果',2)
  const root=f.job(id)
  assert.equal(root.state,'done')
  assert.equal(root.queued,undefined)
  const child=f.job(root.next)
  assert.equal(child.previous,id)
  assert.equal(child.goal,'修订版')
  assert.equal(child.memory,false)
  assert.equal(child.history,false)
  assert.deepEqual(child.stages.map(s=>s.status),['waiting','waiting','ready'])
  assert.match(child.stages[0].prompt,/核对后结果/)
  assert.doesNotMatch(child.stages[0].prompt,/待编辑|不得转发的记忆/)
  assert.throws(()=>f.q.enqueue(f.pid,id,'已结束'))
  f.q.pump(f.pid,id)
  assert.equal(f.read().jobs.length,2)
  f.q.enqueue(f.pid,child.id,'撤销这条')
  f.q.dequeue(f.pid,child.id)
  assert.equal(f.job(child.id).queued,undefined)
  f.finish(child.id,'甲',0)
  f.finish(child.id,'乙',1)
  f.finish(child.id,'稿',2)
  assert.equal(f.read().jobs.length,2)
})

test('queued model calls preserve only explicitly selected frozen inputs and exact engine roles', async t=>{
  const f=fixture(t)
  const doc=f.read().entries[0]
  const previous=f.start()
  f.finish(previous,'旧版')
  const id=f.start({previous,mode:'team',engine:'codex',peer:'pi',judge:'claude',web:true,skill:'review',
    docs:[doc.id],skillName:'审查',document:{title:'交付物',text:'文档原文'}},'技能正文')
  f.q.enqueue(f.pid,id,'继续生成')
  f.db.edit(f.pid,p=>{
    p.entries[0].text='修改后的资料'
    p.entries.push(entry({kind:'memory',title:'新增',text:'后加的记忆'}))
    findJob(p,previous).review='后来修改的决定'
  })
  f.calls[0].resolve('a')
  f.calls[1].resolve('b')
  await settle()
  assert.equal(f.calls.length,3)
  f.calls[2].resolve('本轮结果')
  await settle()
  assert.deepEqual(f.calls.map(c=>c.engine),['codex','pi','claude','codex','pi'])
  assert.deepEqual(f.calls.map(c=>c.web),[true,false,false,true,false])
  const next=f.job(f.job(id).next)
  assert.deepEqual(next.stages.map(s=>s.engine),['codex','pi','claude'])
  assert.deepEqual(f.calls.slice(-2).map(c=>c.stageId),next.stages.slice(0,2).map(s=>s.id))
  assert.deepEqual(next.docs,[doc.id])
  assert.equal(next.skill,'review')
  for(const c of f.calls.slice(-2)){
    for(const text of ['初始资料','不得转发的记忆','技能正文','文档原文','旧版','本轮结果','继续生成']){
      assert.equal(c.prompt.split(text).length,2,text)
    }
    assert.doesNotMatch(c.prompt,/修改后的资料|后加的记忆|后来修改的决定/)
  }
  assert.doesNotMatch(JSON.stringify(publicJob(next)),/文档原文|技能正文|初始资料|不得转发的记忆|本轮结果/)
})

test('stop, error and process restart pause the extra call even after retry',async t=>{
  for (const event of ['stop','error','restart']) {
    const f=fixture(t)
    const id=f.start({engine:'codex'})
    f.q.enqueue(f.pid,id,'不能被意外执行')
    if(event==='stop')f.q.stop(f.pid,id)
    if(event==='error')f.calls[0].reject(Error('中断'))
    if(event==='restart')f.open()
    await settle()
    assert.ok(f.job(id).queued.paused,event)
    f.q.retry(f.pid,id)
    f.calls[1].resolve('补交')
    await settle()
    assert.equal(f.job(id).state,'done')
    assert.equal(f.calls.length,2)
    assert.equal(f.read().jobs.length,1)
    f.q.dequeue(f.pid,id)
    assert.equal(f.job(id).queued,undefined)
  }
})

test('waiting across a restart, excessive context and unsupported tasks never trigger new work',t=>{
  const f=fixture(t)
  const waiting=f.start()
  f.q.enqueue(f.pid,waiting,'重启不发')
  f.open()
  assert.ok(f.job(waiting).queued.paused)
  f.finish(waiting,'正常完成')
  assert.equal(f.read().jobs.length,1)
  const long=f.start()
  f.q.enqueue(f.pid,long,'上下文不足')
  f.finish(long,'长'.repeat(80000))
  assert.equal(f.job(long).state,'done')
  assert.match(f.job(long).queued.paused,/上下文/)
  assert.equal(f.read().jobs.length,2)
  for(const id of [f.start({mode:'desk'}),f.start({mode:'framework',feature:'think'})]){
    assert.throws(()=>f.q.enqueue(f.pid,id,'不要排队'))
  }
})
