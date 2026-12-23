import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs'
import {parseSDK,sdkAction,sdkReceive,sdkView} from '../web/sdk.js'
const cmd=fileURLToPath(new URL('../sdk.mjs',import.meta.url))
const artifact=new URL('../docs/release-desk.tandem.json',import.meta.url)
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'sdk package 空格-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}))
 const exec=(...args)=>spawnSync(process.execPath,[cmd,...args],{cwd:dir,encoding:'utf8',timeout:10000,windowsHide:true})
 const run=(...args)=>{const r=exec(...args);assert.equal(r.status,0,r.stderr+r.stdout);return r.stdout}
 return {exec,run,file:name=>join(dir,name)}
}
test('a clean scaffold builds the downloadable app, publishes locally and round trips',t=>{
 const {exec,run,file}=setup(t)
 run('init','app')
 assert.notEqual(exec('init','app').status,0)
 assert.match(run('check','app'),/release-desk/)
 assert.match(run('test','app'),/PASS/)
 run('pack','app')
 const expected=readFileSync(artifact,'utf8')
 const packed='app/dist/release-desk.tandem.json'
 assert.equal(readFileSync(file(packed),'utf8'),expected)
 assert.match(run('check',packed),/sha256/i)
 run('unpack',packed,'copy')
 run('pack','copy','again.json')
 assert.equal(readFileSync(file('again.json'),'utf8'),expected)
 run('publish','app','out')
 assert.equal(readFileSync(file('out/release-desk.tandem.json'),'utf8'),expected)
 assert.match(readFileSync(file('out/SHA256SUMS.txt'),'utf8'),/^[a-f0-9]{64}  release-desk\.tandem\.json/)
 assert.notEqual(exec('publish','app','out').status,0)
 assert.notEqual(exec('pack','app','again.json').status,0)
})
test('the English guide is runnable and validates downloads against the supplied digest',t=>{
 const {run,exec,file}=setup(t)
 const guide=readFileSync(new URL('../docs/SDK-EN.md',import.meta.url),'utf8').replaceAll('\r\n','\n')
 const source=guide.match(/\x60{3}tandem-sdk\n([\s\S]+?)\x60{3}/)[1]
 const tests=guide.match(/\x60{3}json\n([\s\S]+?)\x60{3}/)[1]
 run('init','demo','my-review-tool')
 assert.equal(JSON.parse(run('check','demo')).id,'my-review-tool')
 writeFileSync(file('demo/app.tandem'),source)
 writeFileSync(file('demo/tests.json'),tests)
 run('pack','demo','review.json')
 assert.match(run('test','review.json','demo/tests.json'),/PASS case 2/)
 const checked=JSON.parse(run('check','review.json'))
 assert.equal(checked.id,'review-count')
 run('check','review.json',checked.sha256)
 assert.match(exec('check','review.json','0'.repeat(64)).stderr,/SHA-256 mismatch/)
})
test('bad tests, unknown actions and host access cannot produce a package',t=>{
 const {run,exec,file}=setup(t)
 run('init','candidate')
 const bad=()=>{assert.notEqual(exec('pack','candidate','bad.json').status,0);assert.ok(!existsSync(file('bad.json')))}
 const tests=file('candidate/tests.json'),cases=JSON.parse(readFileSync(tests))
 writeFileSync(tests,JSON.stringify([]));bad()
 writeFileSync(tests,JSON.stringify([{...cases[0],report:'wrong'}]));bad()
 writeFileSync(tests,JSON.stringify([{...cases[0],steps:[{action:'unknown',fields:{}}]}]));bad()
 writeFileSync(tests,JSON.stringify(cases))
 writeFileSync(file('candidate/app.tandem'),'// tandem-sdk-1 {"id":"bad","version":1,"title":"x"}\nfunction init(){return window.top;}')
 bad()
})
test('Release Desk produces a scoped report and accepts a handoff without executing text',()=>{
 const {manifest,values}=parseSDK(readFileSync(artifact,'utf8'))
 const start=sdkView(manifest,values)
 const marked=sdkAction(manifest,values,start.buttons.findIndex(b=>b.id==='pass'),{check:''})
 assert.doesNotMatch(sdkView(manifest,marked).report,/Verify the installer/)
 const received=sdkReceive(manifest,marked,'Confirm owner')
 assert.match(sdkView(manifest,received).report,/Confirm owner/)
})
