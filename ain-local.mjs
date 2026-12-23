import {spawn} from 'node:child_process'
import {existsSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {ainLink} from './ain-link.mjs'

const script=fileURLToPath(new URL('./local-ain/start.py',import.meta.url))
const binary=fileURLToPath(new URL('./runtime/ain-host/ain-host.exe',import.meta.url))
const setup='本机信息网需要 Python 3.10 以上版本，请在并肩目录运行 python -m pip install -r local-ain/requirements.txt 后重试。'
const failed='本机信息网未能启动，请检查数据目录和本机令牌。'
function handshake(child,abort){
  return new Promise((resolve,reject)=>{
    const reader=createInterface({input:child.stdout})
    const lines=[]
    const timer=setTimeout(()=>end(Error('启动本机信息网超时，请重试。')),18000)
    let missing=false
    function end(error){
      clearTimeout(timer)
      reader.close()
      if(error)reject(error)
      else resolve(lines)
    }
    child.stderr.setEncoding('utf8').on('data',s=>{if(s.includes('Missing local AIN dependencies'))missing=true})
    child.once('error',()=>{abort();end(Error(setup))})
    child.once('exit',code=>{abort();end(Error(missing||code===9009?setup:failed))})
    reader.on('line',s=>{
      if(s.length>8192)return end(Error(failed))
      lines.push(s)
      if(lines.length===2)end()
    })
  })
}

// Only a marker persists. Never dial a port saved by a previous Python process.
export function localNetwork(dir,ain,spawnProcess=spawn){
  const home=resolve(dir,'local-ain')
  const flag=join(dir,'ain-local.enabled')
  let active=null,closed=false,pending=Promise.resolve()
  function stop(){
    if(!active)return
    const {controller,child}=active
    active=null
    controller.abort()
    child.stdin.end()
    if(child.exitCode==null&&!child.killed)child.kill()
  }
  async function start(){
    if(active)return active.call('status')
    const controller=new AbortController()
    const bundled=process.platform==='win32'&&existsSync(binary)
    const args=bundled?[]:['-B','-E',script]
    const child=spawnProcess(bundled?binary:'python',[...args,'--home',home,'--port','0'],{
      windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,TANDEM_AIN_PARENT_STDIN:'1'}
    })
    const call=ainLink(dir,{},controller.signal)
    active={controller,call,child}
    try{
      const [url,path]=await handshake(child,()=>{
        controller.abort()
        if(active?.child===child)active=null
      })
      if(!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url)||!URL.canParse(url)
        ||resolve(path)!==join(realpathSync(home),'localagent.token'))throw Error(failed)
      const token=readFileSync(path,'ascii').trim()
      if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error(failed)
      const c=await call('connect',{url,token})
      if(c.name!=='localagent'||closed||controller.signal.aborted)throw Error(failed)
      if(!existsSync(flag))writeFileSync(flag,'enabled\n',{mode:0o600,flag:'wx'})
      return c
    }catch(e){
      stop()
      throw e.code?Error(failed):e
    }
  }
  async function dispatch(action,b){
    if(closed)throw Error('本机信息网已关闭。')
    if(action==='startLocal'){
      if((await ain('status')).connected)throw Error('请先断开已连接的中心。')
      return start()
    }
    if(active){
      if(action==='connect')throw Error('请先断开本机信息网。')
      const result=await active.call(action,b)
      if(action==='disconnect'){
        stop()
        rmSync(flag,{force:true})
      }
      return result
    }
    if(action==='status'&&existsSync(flag)){
      const saved=await ain('status')
      if(!saved.connected){
        try{return await start()}
        catch(e){return {...saved,localError:e.message}}
      }
      return saved
    }
    const result=await ain(action,b)
    if(action==='connect')rmSync(flag,{force:true})
    return result
  }
  return {
    call(action,b={}){
      const reply=pending.then(()=>dispatch(action,b))
      pending=reply.catch(()=>{})
      return reply
    },
    close(){closed=true;stop()}
  }
}
