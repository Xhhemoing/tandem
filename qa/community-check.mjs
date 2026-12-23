// Local-only check for a trusted Tandem source checkout. Test suites and inputs
// are listed explicitly. No path to a project or test is accepted from the CLI.
import {spawnSync} from 'node:child_process'
import {copyFileSync,lstatSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const suites=['card','review','shared-app','extensions','sdk','learning']
const tests=suites.map(name=>'test/'+name+'.test.mjs')
const inputs=[
 'package.json','team-hub.mjs','guest.mjs','shared-app.mjs','store.mjs','extensions.mjs',
 'learning.mjs','learning-run.mjs','learning-network.mjs','ain-link.mjs','engines.mjs',
 'web/app-schema.js','web/manifest.js','web/sdk.js','web/sdk-demo.js','web/review.js',
 'web/workspace.js','web/sheet.js','docs/SDK.md','docs/APPS.md','docs/EXTENSIONS.md',...tests
]
const args=process.argv.slice(2)
const cli='node qa/community-check.mjs [--json]'
const result={ok:false,suites:suites.length,tests:0,passed:0,node:process.version}

// A fail-fast tripwire for accidental networking in this offline suite. The
// runner is not a sandbox. Never execute an untrusted checkout on your machine.
const offline=`
import {Socket,Server} from 'node:net'
function unavailable(){throw Error('Network unavailable in the community check')}
globalThis.fetch=Socket.prototype.connect=Server.prototype.listen=unavailable
`

function check(){
 if(Number(process.versions.node.split('.')[0])<24){result.error='Use Node.js 24 or newer.';return}
 const dir=mkdtempSync(join(tmpdir(),'tandem-verify-'))
 try{
  const source=join(dir,'source'),home=join(dir,'profile')
  mkdirSync(home)
  for(const folder of ['test','docs','web']){
   const stat=lstatSync(join(root,folder))
   if(!stat.isDirectory()||stat.isSymbolicLink())throw Error()
   mkdirSync(join(source,folder),{recursive:true})
  }
  for(const file of inputs){
   const src=join(root,file)
   if(!lstatSync(src).isFile())throw Error()
   copyFileSync(src,join(source,file))
  }
  writeFileSync(join(source,'offline.mjs'),offline)
  const env={HOME:home,USERPROFILE:home,TEMP:home,TMP:home,TMPDIR:home,
   APPDATA:home,LOCALAPPDATA:home,TANDEM_HOME:home,PATH:dirname(process.execPath)}
  for(const k of ['SystemRoot','LANG','LC_ALL'])if(process.env[k])env[k]=process.env[k]
  const run=spawnSync(process.execPath,[
   '--no-warnings','--permission','--allow-fs-read='+dir,'--allow-fs-write='+home,
   '--import','./offline.mjs','--test-isolation=none','--test-reporter=tap','--test',...tests
  ],{cwd:source,env,windowsHide:true,timeout:60000,killSignal:'SIGKILL',encoding:'utf8',stdio:['ignore','pipe','pipe']})
  // Share only the counts. Raw output may contain local paths and test data.
  const count=name=>Number(new RegExp('^# '+name+' (\\d+)\\s*$','m').exec(run.stdout??'')?.[1]??0)
  result.tests=count('tests')
  result.passed=count('pass')
  result.ok=run.status===0&&result.tests>=suites.length&&result.passed===result.tests&&
   ['fail','cancelled','skipped','todo'].every(k=>count(k)===0)
  if(!result.ok)result.error=run.error?.code==='ETIMEDOUT'?'Local check timed out.':'Check the Node version and run the selected tests locally to diagnose failures.'
 }finally{rmSync(dir,{recursive:true,force:true,maxRetries:5})}
}

if(args.length===1&&args[0]==='--help')console.log(cli)
else if(args.length>1||args.length&&args[0]!=='--json'){
 console.error(cli)
 process.exitCode=1
}else{
 try{check()}catch{
  result.ok=false
  result.error='Use the full source archive and a writable temporary directory.'
 }
 if(!result.ok)process.exitCode=1
 if(args[0]==='--json')console.log(JSON.stringify(result))
 else console.log((result.ok?'PASS':'FAIL')+' · '+result.passed+'/'+result.tests+' tests · '+result.suites+
   ' suites · Node '+result.node+(result.error?'\n'+result.error:''))
}
