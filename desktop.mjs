import {fork, spawn} from 'node:child_process'
import {readFile, stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {isAbsolute, join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'

const self = fileURLToPath(import.meta.url)
const root = fileURLToPath(new URL('.', import.meta.url))
const home = resolve(process.env.TANDEM_HOME || join(homedir(), '.tandem'))
const port = Number(process.env.TANDEM_PORT || 43968)
const windows = process.platform === 'win32'
const file = name => stat(name).then(s => s.isFile(), () => false)
const loopback = value => typeof value === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value)

async function browsers() {
  if (!windows) return []
  const bases = new Set([process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432, process.env.LOCALAPPDATA].filter(x => x && isAbsolute(x)))
  const found = []
  for (const [name, subdir] of [
    ['Edge', 'Microsoft/Edge/Application/msedge.exe'],
    ['Chrome', 'Google/Chrome/Application/chrome.exe']
  ]) {
    for (const base of bases) {
      const exe = join(base, subdir)
      if (await file(exe)) { found.push({name,exe}); break }
    }
  }
  return found
}

async function running() {
  try {
    const info = JSON.parse(await readFile(join(home, 'local.json'), 'utf8'))
    if (!Number.isSafeInteger(info.pid) || info.pid <= 0 || !loopback(info.address)) return
    process.kill(info.pid, 0)
    const response = await fetch(info.address + '/', {redirect:'error',signal:AbortSignal.timeout(1800)})
    if (response.ok && (await response.text()).includes('name="tandem-key"')) return info.address
  } catch { /* No endpoint yet, or a stale record from a previous run. */ }
}

async function validate() {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('请安装 Node.js 24 或解压完整的 Windows 便携包。')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('TANDEM_PORT 需要是 0 至 65535 之间的整数。')
  for (const name of ['server.mjs','team-hub.mjs','collaboration.mjs','ain-local.mjs','ain-link.mjs','t3-link.mjs',
    'duty.mjs','bridge.mjs','learning.mjs','extensions.mjs','web/manifest.js','web/live.js','web/live.css',
    'crew.mjs','web/crew.js','web/crew.css','worker.mjs','runtime.mjs','learning-run.mjs','beta.mjs','web/beta.js','web/beta.css',
    'guest.mjs','web/guest.html','web/guest.js','web/guest.css','web/guest-panel.js','web/qrcode.js',
    'runtime-journal.mjs','runtime-watch.mjs','learning-network.mjs','web/sdk.js','web/sdk-ui.js','web/sdk-demo.js',
    'web/arithmetic.js','web/locale.js','web/i18n-core.js','web/i18n-more.js','web/i18n-learning.js','web/i18n-sdk.js',
    'evaluate.mjs','sdk.mjs','sdk-example.mjs','site/lab.html','site/lab.js','site/lab.css','site/model-run.json','site/arithmetic-run.json',
    'shared-app.mjs','web/app-schema.js','web/shared-app.js','web/shared-app.css',
    'web/duty.js','web/duty.css','web/learning.js','web/learning.css','web/extensions.js','web/extensions.css',
    'web/index.html','web/ui.js','web/style.css','web/teams.js','web/teams.css','web/ain-link.js','web/ain-link.css','web/t3-link.js']) {
    if (!await file(join(root, name))) throw Error('缺少 ' + name + '，请先解压完整应用。')
  }
}

// The server is detached after it confirms that both SQLite and the listener
// are ready. No hidden service or browser is launched by --check.
function start() {
  return new Promise((ok, fail) => {
    const child = fork(self, ['--host'], {
      detached:true, windowsHide:true, execArgv:['--no-warnings'],
      stdio:['ignore','ignore','ignore','ipc']
    })
    const timeout = setTimeout(() => {
      child.kill()
      fail(Error('启动本机服务超时。请用 Start.cmd 查看启动信息。'))
    }, 15000)
    function settle(err, address) {
      clearTimeout(timeout)
      child.unref()
      if (err) fail(err)
      else ok(address)
    }
    child.once('error', () => settle(Error('无法启动 Node.js，请检查本地运行权限。')))
    child.once('exit', () => settle(Error('本机服务提前退出，请用 Start.cmd 查看启动信息。')))
    child.once('message', data => {
      if (loopback(data?.address)) settle(null, data.address)
      else settle(Error(data?.error || '未能启动本机服务。'))
    })
  })
}

async function host() {
  try {
    const {createApp} = await import('./server.mjs')
    const app = await createApp({port})
    for (const name of ['SIGTERM','SIGINT']) process.once(name, () => { app.close(); process.exit(0) })
    process.send({address:app.address})
  } catch (e) {
    const error = e.code === 'EADDRINUSE' ? '端口已被占用，请更换 TANDEM_PORT 或关闭占用端口的程序。'
      : e.code === 'EACCES' || e.code === 'EPERM' ? '无法访问本机数据目录，请检查读写权限。'
      : '并肩启动失败。请核对解压文件及数据目录，运行 Start.cmd 查看详情。'
    process.send({error})
    process.exitCode = 1
  } finally {
    if (process.connected) process.disconnect()
  }
}

export async function ensureServer() {
  await validate()
  const current = await running()
  if (current) return current
  try { return await start() }
  catch (e) {
    // Two simultaneous launches can race to bind the same port.
    await delay(150)
    const concurrent = await running()
    if (concurrent) return concurrent
    throw e
  }
}

function launch(exe, args) {
  return new Promise(resolveLaunch => {
    const proc = spawn(exe, args, {stdio:'ignore', detached:true, shell:false})
    const timer = setTimeout(() => done(true), 500)
    function done(ok) {
      clearTimeout(timer)
      proc.unref()
      resolveLaunch(ok)
    }
    proc.once('error', () => done(false))
    proc.once('exit', code => done(code === 0))
  })
}

async function desktop() {
  await validate()
  const apps = await browsers()
  if (process.argv.includes('--check')) {
    console.log(JSON.stringify({node:process.versions.node, port, running:await running() || null,
      browsers:apps.map(x=>x.name), mode:apps.length ? 'app' : 'default-browser'}))
    return
  }
  const address = await ensureServer()
  for (const app of apps) if (await launch(app.exe, ['--app=' + address + '/'])) return
  const fallback = windows
    ? [join(process.env.SystemRoot || 'C:\\Windows','System32','rundll32.exe'), ['url.dll,FileProtocolHandler',address]]
    : [process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [address]]
  if (!await launch(...fallback)) throw Error('无法打开浏览器。请手动访问 ' + address)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv[2] === '--host') {
    if (process.connected) await host()
    else { console.error('请通过 Desktop.cmd 启动并肩。'); process.exitCode = 1 }
  }
  else try { await desktop() }
  catch (e) { console.error(e.message); process.exitCode = 1 }
}
