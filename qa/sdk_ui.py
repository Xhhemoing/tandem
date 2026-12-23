"""Exercise SDK apps through the desktop service in an isolated profile."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from ain_ui import app

with TemporaryDirectory(prefix='sdk-ui-') as tmp, sync_playwright() as pw, app(Path(tmp)/'test') as url:
    browser=pw.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,executable_path=os.getenv('TANDEM_CHROME') or None)
    page=browser.new_page(viewport={'width':1280,'height':800})
    page.set_default_timeout(7500)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.on('request',lambda req:errors.append('unexpected request') if not req.url.startswith(url+'/') else None)
    page.goto(url)
    page.locator('#goal').wait_for()
    dlg=page.locator('dialog.extensions')
    def btn(s):
        return dlg.get_by_role('button',name=s,exact=True).first
    def click(s):
        btn(s).click()
    def install(name):
        click(name)
        dlg.get_by_label('允许手动交接应用摘要',exact=True).check()
        click('安装到此项目')
        expect(dlg.locator('.ex-status')).to_contain_text('已安装')
    def capture(name):
        assert dlg.evaluate('d=>d.scrollWidth<=d.clientWidth')
        if os.getenv('TANDEM_QA_SHOTS'):
            page.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))
    page.locator('#rail [data-act=extensions]').click()
    click('小应用工坊')
    install('预览交接簿')
    click('返回插件列表')
    click('小应用工坊')
    click('预览交付看板')
    click('完成')
    expect(dlg.locator('progress')).to_have_attribute('value','1')
    dlg.get_by_label('允许手动交接应用摘要',exact=True).check()
    click('安装到此项目')
    expect(dlg.locator('progress')).to_have_attribute('value','0')
    dlg.get_by_label('新增事项').fill('确认资料归档位置')
    click('添加')
    expect(dlg.locator('.sdk-view')).to_contain_text('确认资料归档位置')
    click('完成')
    expect(dlg.locator('progress')).to_have_attribute('value','1')
    capture('sdk-board')
    click('交给小应用')
    expect(dlg.locator('.ex-preview')).to_contain_text('确认资料归档位置')
    click('确认交接')
    expect(dlg.locator('.sdk-view')).to_contain_text('确认资料归档位置')
    page.emulate_media(color_scheme='dark')
    page.set_viewport_size({'width':390,'height':844})
    capture('sdk-notes-mobile')
    page.set_viewport_size({'width':1280,'height':800})
    click('返回插件列表')
    click('打开')
    click('管理插件')
    click('编辑新版本')
    code=dlg.get_by_label('插件 JSON',exact=True)
    source=code.input_value()
    assert '"version":2' in source
    code.fill(source.replace('交付看板','交付准备'))
    click('预览插件')
    expect(dlg.get_by_label('允许手动交接应用摘要',exact=True)).not_to_be_checked()
    click('确认更新')
    expect(dlg.locator('.sdk-view')).to_contain_text('确认资料归档位置')
    expect(btn('交给小应用')).to_have_count(0)
    click('管理插件')
    click('回退版本')
    click('确认回退')
    expect(dlg).to_contain_text('交付看板')
    click('使用插件')
    expect(btn('交给小应用')).to_have_count(0)
    dlg.get_by_label('新增事项').fill('<img src="/bad" onerror="alert(1)">')
    click('添加')
    expect(dlg.locator('.sdk-view')).to_contain_text('<img')
    expect(dlg.locator('.sdk-view img')).to_have_count(0)
    click('管理插件')
    click('停用')
    expect(btn('启用')).to_be_visible()
    click('返回插件列表')
    click('导入插件')
    code.fill(source.replace('function init(){','function init(){return window.top;'))
    click('预览插件')
    expect(dlg.locator('.ex-error')).to_contain_text('SDK')
    click('返回插件列表')
    click('让 Agent 制作')
    dlg.get_by_label('插件类型').select_option('sdk')
    dlg.get_by_label('工具需求').fill('把今天的书目按状态分组')
    click('生成对话草稿')
    expect(dlg).to_have_count(0)
    prompt=page.locator('#goal').input_value()
    assert 'tandem-sdk-1' in prompt and '把今天的书目按状态分组' in prompt and len(prompt)<5000
    # Simulate only the model output. Use the real external queue and workbench.
    fixture=source.replace('"id":"delivery-board"','"id":"book-list"').replace('交付看板','阅读清单')
    page.evaluate("""async reply=>{
      const project=document.querySelector('#project').value
      async function post(route,body={}){
        const response=await fetch('/api/'+route,{method:'POST',headers:{
          'x-tandem':document.querySelector('meta[name=tandem-key]').content,
          'content-type':'application/json'},body:JSON.stringify({project,...body})})
        const data=await response.json()
        if(!response.ok)throw Error(data.error)
        return data
      }
      const {id}=await post('run',{mode:'solo',engine:'external',memory:false,docs:[],goal:document.querySelector('#goal').value})
      const task=(await post('inbox')).tasks.find(r=>r.job===id)
      if(!task)throw Error('No SDK fixture work')
      await post('submit',{...task,actor:'示例回执',text:reply})
    }""",'应用示例\n```tandem-sdk\n'+fixture+'\n```')
    page.locator('#history button').first.click()
    page.locator('[data-act=tryPlugin]').click()
    expect(dlg.locator('.ex-review')).to_contain_text('阅读清单')
    expect(dlg.get_by_label('允许手动交接应用摘要',exact=True)).not_to_be_checked()
    click('安装到此项目')
    expect(dlg.locator('.ex-status')).to_contain_text('已安装')
    expect(btn('交给小应用')).to_have_count(0)
    assert not errors,errors
    browser.close()
    print('PASS SDK trial, saved board, transfer approval, mobile notebook, upgrade, rollback, script isolation, Agent recipe and install from a fixture reply')
