import {test} from 'node:test'
import {mkdtemp,mkdir,rm,copyFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
test('portable host uses the bundled AIN binary without a Python install',{skip:process.platform!=='win32'},async t=>{
 const root=await mkdtemp(join(tmpdir(),'tandem-ain-portable-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 for(const name of ['ain-link.mjs','ain-local.mjs'])await copyFile(new URL('../'+name,import.meta.url),join(root,name))
 const bin=join(root,'runtime','ain-host','ain-host.exe')
 await mkdir(join(root,'runtime','ain-host'),{recursive:true});await writeFile(bin,'')
 const {localNetwork}=await import(pathToFileURL(join(root,'ain-local.mjs')))
 const {ainLink}=await import(pathToFileURL(join(root,'ain-link.mjs')))
 let invoked
 const net=localNetwork(root,ainLink(root,{}),(file,args)=>{invoked={file,args};throw Error('probe')})
 await assert.rejects(net.call('startLocal'),/probe/)
 assert.equal(invoked.file,bin)
 assert.deepEqual(invoked.args,['--home',join(root,'local-ain'),'--port','0'])
})
