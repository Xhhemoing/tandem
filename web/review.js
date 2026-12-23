// This module also runs under Node for standalone exports. No project object is serialized.
const escape = value => value.replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[ch])
const normalize = value => value.replace(/\r\n?/g, '\n')
const validText = (s,max) => typeof s === 'string' && !!s.trim() && !s.includes('\0') && s.length <= max

function inspect(job) {
  const answer = job?.stages?.at(-1)?.text
  if (job?.state !== 'done' || !validText(job.id,128) || !validText(job.goal,5000) ||
      !validText(answer,180000) || !Array.isArray(job.checks) || job.checks.length > 60 ||
      !job.checks.every(c => validText(c?.label,500))) {
    throw Error('请选择一项已经完成的任务。')
  }
  return answer
}

// Feedback is untrusted material. Rebuild labels and the goal from the local job.
export function readFeedback(obj, job) {
  inspect(job)
  if (obj?.format !== 'tandem-feedback-1' || obj.job !== job.id ||
      obj.goal !== normalize(job.goal) || !Array.isArray(obj.checks) ||
      obj.checks.length !== job.checks.length || !job.checks.every((c,i) =>
        obj.checks[i]?.label === normalize(c.label) && typeof obj.checks[i].done === 'boolean')) {
    throw Error('评审文件与本次任务不符，请在原项目中导入对应文件。')
  }
  if (typeof obj.note !== 'string' || obj.note.length > 8000 || obj.note.includes('\0') ||
      (!obj.note.trim() && !obj.checks.some(c => c.done))) {
    throw Error('请检查反馈内容，填写修改意见或勾选已核对的项目后重新导出。')
  }
  const lines = ['# 外部评审意见', '仅供参考，尚未由项目负责人采纳。', '', '## 原任务', job.goal]
  if (job.checks.length) lines.push('', '## 评审人核对记录',
    ...job.checks.map((c,i) => '- ' + (obj.checks[i].done ? '已核对' : '未勾选') + ' · ' + c.label))
  if (obj.note.trim()) lines.push('', '## 反馈与修改要求', obj.note.trim())
  return {title:'评审反馈 · ' + job.goal.slice(0,65), text:lines.join('\n')}
}

// Links stay as plain text. No embedded images, external fonts, or active output.
function article(answer,checks) {
  const out = []
  let code = null, seen = 0
  function finish() {
    out.push('<pre><code>' + escape(code.join('\n')) + '</code></pre>')
    code = null
  }
  for (const line of normalize(answer).split('\n')) {
    if (/^\s*\x60{3}/.test(line)) {
      if (code) finish()
      else code = []
      continue
    }
    if (code) { code.push(line); continue }
    if (!line.trim()) continue
    const check = line.match(/^\s*[-*]\s+\[[ xX]\]\s+(.+)/)
    if (check && check[1].trim() === checks[seen]?.label) { seen++; continue }
    if (checks.length && /^#{1,6}\s*(?:验收项|验收清单|核对清单|验收标准)\s*$/.test(line)) continue
    const heading = line.match(/^(#{1,6})\s+(.+)/)
    const tag = heading ? heading[1].length === 1 ? 'h2' : 'h3' : 'p'
    const text = escape(heading ? heading[2] : line.replace(/^\s*[-*]\s+/, '• '))
      .replace(/\*\*([^*]{1,250})\*\*/g,'<strong>$1</strong>')
      .replace(/\x60([^\x60]{1,250})\x60/g, '<code>$1</code>')
    out.push('<' + tag + '>' + text + '</' + tag + '>')
  }
  if (code) finish()
  return out.join('') || '<p>请逐项核对右侧或下方的清单。</p>'
}

// Keep this function self-contained. The file embeds its static source, never model code.
function offline() {
  'use strict'
  const $ = id => document.getElementById(id)
  const checks = [...document.querySelectorAll('input[type=checkbox]')]
  const state = () => ({
    format:'tandem-feedback-1', job:document.body.dataset.job, goal:$('goal').textContent,
    checks:checks.map(c => ({label:c.nextElementSibling.textContent,done:c.checked})),
    note:$('note').value.trim()
  })
  const report = message => { $('status').textContent = message }
  function update() {
    $('count').textContent = checks.length ? checks.filter(c=>c.checked).length + ' / ' + checks.length : ''
    $('manual').hidden = true
    report('')
  }
  document.addEventListener('input',update)
  window.addEventListener('pageshow',update)
  update()
  function read() {
    const f = state()
    if (f.note || f.checks.some(c=>c.done)) return f
    report('请勾选核对项或写下反馈。')
    $('note').focus()
  }
  $('save').onclick = () => {
    const f = read()
    if (!f) return
    const a = document.createElement('a')
    const url = URL.createObjectURL(new Blob([JSON.stringify(f,null,2)], {type:'application/json'}))
    a.download = 'tandem-feedback.json'
    a.href = url
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
    report('请把下载的 JSON 文件交给发起人，在原项目中导入。')
  }
  $('copy').onclick = async () => {
    const f = read()
    if (!f) return
    const text = ['并肩 · 评审反馈',f.goal,'',
      ...f.checks.map(c => (c.done?'已核对':'未勾选') + ' · ' + c.label),'',f.note].join('\n').trim()
    try {
      await navigator.clipboard.writeText(text)
      report('反馈已复制，可粘贴给发起人。')
    } catch {
      $('manual').value = text
      $('manual').hidden = false
      $('manual').select()
      report('浏览器无法自动复制，请复制已选中的文字。')
    }
  }
}

export function reviewPage(job) {
  const answer = inspect(job)
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2,'0')).join('')
  const choices = job.checks.map(c =>
    '<label class="item"><input type="checkbox"><span>' + escape(c.label) + '</span></label>').join('')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content">
<meta name="referrer" content="no-referrer">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<title>成果评审 · 并肩</title>
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:#fff;--fg:#19251f;--mid:#425047;--muted:#58695e;--line:#d9e4de;--accent:#0b6250;--fill:#135d4d;--paper:#f4f8f5;font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
@media(prefers-color-scheme:dark){:root{--bg:#191b1a;--fg:#eef3ee;--mid:#c7d2ca;--muted:#a3b2a9;--line:#3d4a42;--accent:#79dcb6;--paper:#222a25}}
*{box-sizing:border-box}body,h1,h2,h3,p{margin:0}body{background:var(--bg);color:var(--fg);overflow-wrap:anywhere}
header,main{width:min(1100px,90%);margin:auto}
header{display:flex;align-items:center;gap:10px;min-height:72px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg);z-index:1}
header strong{font-size:19px}header small{font:600 11px system-ui;letter-spacing:.15em;margin-right:auto;color:var(--muted)}
header a{display:flex;align-items:center;color:var(--accent);font-size:14px;font-weight:600;text-decoration:none;min-height:44px}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,34%);gap:6%;padding:48px 0 76px;align-items:start}
article{min-width:0}.eyebrow,output{color:var(--accent);font-size:14px;font-weight:600}
h1{font-size:clamp(23px,2.2vw,31px);font-weight:650;line-height:1.48;letter-spacing:-.025em;margin:10px 0 28px;white-space:pre-wrap}
h2{font-size:21px;line-height:1.48}h3{font-size:18px}
.result{border-top:1px solid var(--line);padding-top:14px;color:var(--mid);line-height:1.85}
.result h2,.result h3{margin:22px 0 9px;color:var(--fg)}.result p{margin:12px 0;white-space:pre-wrap}
code{font:14px/1.65 ui-monospace,Consolas,monospace;background:var(--paper);padding:2px 5px;border-radius:4px}
pre{max-height:480px;overflow:auto;white-space:pre-wrap;background:var(--paper);border-radius:10px;padding:15px}pre code{padding:0}
aside{scroll-margin-top:92px;border-left:1px solid var(--line);padding-left:28px;min-width:0}
input,textarea,button{scroll-margin-top:88px}
aside h2{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
output{font-variant-numeric:tabular-nums}
.item{display:flex;align-items:flex-start;min-height:46px;padding:13px 0;border-bottom:1px solid var(--line);gap:11px;cursor:pointer;font-size:15px;line-height:1.65}
input{flex-shrink:0;width:19px;height:19px;margin:3px 0 0;accent-color:var(--accent)}
input:checked+span{color:var(--accent)}
.question{font-weight:600;display:block;margin:21px 0 9px}
textarea,button{font:inherit;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:9px}
textarea{display:block;width:100%;padding:12px;font-size:16px;line-height:1.6;resize:vertical}textarea[hidden]{display:none}
textarea::placeholder{color:var(--muted)}:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
button{min-height:46px;cursor:pointer;font-size:15px;padding:8px 14px;font-weight:600}
#save{flex:1;background:var(--fill);color:white;border-color:var(--fill)}
@media(hover:hover){button:hover{background:var(--paper)}#save:hover{background:#0c483a}}
.actions{display:flex;gap:9px;margin-top:15px}
.hint,#status{margin:10px 0;font-size:14px;color:var(--muted);line-height:1.7}#status{font-weight:600;color:var(--accent)}
@media(max-width:820px){main{display:block;padding:26px 0 52px}header{min-height:59px}aside{padding:24px 0 0;margin-top:32px;border:0;border-top:1px solid var(--line)}h1{margin-bottom:18px}.item{font-size:16px}}
@media print{header a,.actions,#status,.hint{display:none}main{display:block}aside{border:0;padding:20px 0}pre{max-height:none}}
</style>
</head>
<body data-job="${escape(job.id)}">
<header><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#135d4d" rx="5"/><path d="M6 16V8l4 4V8m4 8V8l4 4V8" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><strong>并肩</strong><small>TANDEM</small><a href="#review">写反馈 ↓</a></header>
<main>
<article><div class="eyebrow">成果评审　/　任务目标</div><h1 id="goal">${escape(job.goal)}</h1>
<section class="result" aria-label="交付成果">${article(answer,job.checks)}</section></article>
<aside id="review" tabindex="-1">
<h2>我的评审 <output id="count" aria-label="已核对项"></output></h2>
${choices ? '<p class="hint">勾选你已核对的项目。</p>' + choices : ''}
<label for="note" class="question">你的建议或修改要求</label>
<textarea rows="5" maxlength="8000" id="note" placeholder="哪一处需要调整？怎样才算完成？"></textarea>
<p class="hint">本页离线使用。关闭前请导出反馈，把 JSON 文件交给发起人，导入后意见才会回到原项目。</p>
<div class="actions"><button id="save">导出反馈</button><button id="copy">复制文字</button></div>
<p id="status" role="status"></p><textarea id="manual" readonly rows="5" aria-label="手动复制" hidden></textarea>
<noscript>请用允许 JavaScript 的浏览器打开本文件，以便导出反馈。</noscript>
</aside>
</main>
<script nonce="${nonce}">(${offline.toString()})()</script>
</body></html>`
}
