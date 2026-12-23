"""Self-contained browser checks against a temporary personal workspace, no hosted models."""
import json
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from ain_ui import app

def click(p, name):
    p.locator('dialog.extensions').get_by_role('button', name=name, exact=True).first.click()

def screen(p,name):
    dialog=p.locator('dialog.extensions')
    assert dialog.evaluate("el=>el.clientWidth >= el.scrollWidth")
    if os.getenv('TANDEM_QA_SHOTS'):
        p.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))

def launch(p):
    p.locator('[data-act=extensions]').first.click()
    expect(p.locator('dialog.extensions')).to_be_visible()

with TemporaryDirectory(prefix='extensions-ui-') as tmp, sync_playwright() as pw, app(Path(tmp)/'test') as base:
    browser=pw.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,executable_path=os.getenv('TANDEM_CHROME') or None)
    errors=[]
    def workspace():
        p=browser.new_page(viewport={'width':1280,'height':800})
        p.on('pageerror',lambda error:errors.append(str(error)))
        p.set_default_timeout(7000)
        p.goto(base)
        p.locator('#goal').wait_for()
        launch(p)
        return p
    a=workspace()
    click(a,'预览访谈排期')
    expect(a.locator('.ex-summary')).to_contain_text('180 分钟')
    screen(a,'plugin-setup')
    a.get_by_label('带入对话材料',exact=True).check()
    click(a,'安装到此项目')
    expect(a.locator('.ex-status')).to_contain_text('已安装')
    a.get_by_label('参与人数',exact=True).fill('9')
    a.get_by_label('访谈形式',exact=True).select_option('线下')
    a.get_by_label('会场',exact=True).fill('项目讨论室')
    expect(a.locator('.ex-summary')).to_contain_text('270 分钟')
    expect(a.locator('.ex-hints')).to_contain_text('安排休息')
    click(a,'保存输入')
    expect(a.locator('.ex-status')).to_contain_text('已保存')
    b=workspace()
    click(b,'打开')
    expect(b.get_by_label('会场',exact=True)).to_have_value('项目讨论室')
    b.get_by_label('参与人数',exact=True).fill('7')
    a.get_by_label('参与人数',exact=True).fill('8')
    click(a,'保存输入')
    expect(a.locator('.ex-status')).to_contain_text('已保存')
    click(b,'保存输入')
    expect(b.locator('.ex-error')).to_contain_text('已更改')
    expect(b.get_by_label('参与人数',exact=True)).to_have_value('7')
    b.close()
    a.emulate_media(color_scheme='dark')
    a.set_viewport_size({'width':390,'height':844})
    screen(a,'plugin-mobile')
    expect(a.get_by_role('button',name='填入本机草稿')).to_have_count(0)
    click(a,'带入对话材料')
    expect(a.locator('.ex-preview')).to_contain_text('240 分钟')
    click(a,'确认带入')
    expect(a.locator('dialog.extensions')).to_have_count(0)
    expect(a.locator('#chips')).to_contain_text('插件')
    expect(a.locator('#history button')).to_have_count(0)
    a.set_viewport_size({'width':1280,'height':800})
    launch(a)
    click(a,'打开')
    click(a,'管理插件')
    with a.expect_download() as info:
        click(a,'导出声明')
    manifest=json.loads(info.value.path().read_text(encoding='utf-8'))
    assert '项目讨论室' not in json.dumps(manifest,ensure_ascii=False)
    click(a,'停用')
    click(a,'启用')
    click(a,'返回插件列表')
    click(a,'导入插件')
    payload={**manifest,'version':2,'title':'审查 <img src="/bad" onerror="alert(1)">'}
    a.get_by_label('插件 JSON',exact=True).fill('```tandem-extension\n'+json.dumps(payload)+'\n```')
    click(a,'预览插件')
    expect(a.locator('dialog.extensions img')).to_have_count(0)
    expect(a.get_by_label('带入对话材料',exact=True)).not_to_be_checked()
    click(a,'确认更新')
    expect(a.locator('.ex-status')).to_contain_text('已更新')
    expect(a.get_by_label('参与人数',exact=True)).to_have_value('8')
    expect(a.get_by_role('button',name='带入对话材料')).to_have_count(0)
    click(a,'管理插件')
    click(a,'移除插件')
    click(a,'确认移除')
    expect(a.locator('dialog.extensions')).to_contain_text('尚未安装插件')
    click(a,'让 Agent 制作')
    a.get_by_label('工具需求',exact=True).fill('按地点计算邮费')
    click(a,'生成对话草稿')
    expect(a.locator('#goal')).to_have_value(re.compile('按地点计算邮费'))
    # Drive the actual external-worker path with a fixture reply, without invoking a model.
    a.evaluate("""async text=>{
      const project=document.querySelector('#project').value
      const post=async(route,body={})=>{
        const res=await fetch('/api/'+route,{method:'POST',headers:{
          'x-tandem':document.querySelector('meta[name=tandem-key]').content,
          'content-type':'application/json'},body:JSON.stringify({project,...body})})
        const reply=await res.json()
        if(!res.ok)throw Error(reply.error)
        return reply
      }
      const {id}=await post('run',{mode:'solo',engine:'external',memory:false,docs:[],goal:'插件测试'})
      const task=(await post('inbox')).tasks.find(t=>t.job===id)
      if(!task)throw Error('missing external step')
      await post('submit',{...task,actor:'测试回执',text})
    }""", '试用这个工具\n```tandem-extension\n'+json.dumps(manifest)+'\n```')
    a.locator('#history button').first.click()
    a.locator('[data-act=tryPlugin]').click()
    expect(a.locator('.ex-summary')).to_contain_text('180 分钟')
    click(a,'关闭')
    launch(a)
    expect(a.locator('dialog.extensions')).to_contain_text('尚未安装插件')
    assert not errors,errors
    browser.close()
    print('PASS plugin permissions, conditional state, two tabs, stale save, mobile, material, export, upgrade, removal, Agent prompt and preview from a fixture reply')
