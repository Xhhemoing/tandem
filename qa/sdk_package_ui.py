"""Exercise a download, import, approval, handoff and rollback in one temporary profile."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json,os
from playwright.sync_api import sync_playwright,expect
from ain_ui import app

root=Path(__file__).resolve().parents[1]
filename='release-desk.tandem.json'
sample=(root/'docs'/filename).read_bytes()
live=os.getenv('TANDEM_SDK_LIVE')=='1'
english=os.getenv('TANDEM_SDK_EN')=='1'
def name(zh,en):
    return en if english else zh
with TemporaryDirectory(prefix='sdk-package-') as tmp,sync_playwright() as pw,app(Path(tmp)/'host') as url:
    browser=pw.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,executable_path=os.getenv('TANDEM_CHROME') or None)
    page=browser.new_page(viewport={'width':1280,'height':800})
    page.set_default_timeout(7500)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    if live:
        # Only an anonymous read of the public file. Never send a local key.
        response=page.request.get('https://xhhemoing.github.io/tandem/'+filename,timeout=40000)
        assert response.ok,response.status
        package=response.body()
    else:
        asset=root/'site'/filename
        package=asset.read_bytes() if asset.exists() else sample
    assert package==sample,'Published package differs from the tested example'
    page.goto(url+('/#en' if english else '/#zh'))
    page.locator('#goal').wait_for()
    # Use the downloaded bytes exactly, including their source line endings.
    with page.expect_download() as receipt:
        page.evaluate("""([bytes,name])=>{
          const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/json'}))
          const a=document.createElement('a');a.href=url;a.download=name;a.click()
          setTimeout(()=>URL.revokeObjectURL(url),15000)
        }""",[list(package),filename])
    file=Path(tmp)/receipt.value.suggested_filename
    receipt.value.save_as(file)
    assert file.name==filename and file.read_bytes()==package
    page.locator('#rail [data-act=extensions]').click()
    dialog=page.locator('dialog.extensions')
    def button(zh,en):
        return dialog.get_by_role('button',name=name(zh,en),exact=True).first
    def click(zh,en):
        button(zh,en).click()
    def upload(path):
        dialog.locator('input[type=file]').set_input_files(path)
        expect(dialog.locator('textarea')).to_have_value(path.read_text(encoding='utf-8').strip()+'\n')
        click('预览插件','Preview plugin')
    def permit():
        n=dialog.get_by_label(name('允许手动交接应用摘要','Allow manual app handoff'),exact=True)
        expect(n).not_to_be_checked()
        n.check()
    click('预览审稿台','Preview review desk')
    expect(dialog.get_by_label(name('手动读取输入框节选','Select a composer excerpt'),exact=True)).not_to_be_checked()
    click('返回插件列表','Back to plugins')
    click('小应用工坊','App workshop')
    click('预览交付看板','Preview delivery board')
    expect(dialog.get_by_label(name('新增事项','New item'),exact=True)).to_be_visible()
    click('返回插件列表','Back to plugins')
    click('小应用工坊','App workshop')
    click('预览交接簿','Preview handoff log')
    permit()
    expect(dialog.get_by_label(name('带入对话材料','Add to chat materials'),exact=True)).not_to_be_checked()
    expect(dialog.get_by_label(name('补充说明','Review note'),exact=True)).to_be_visible()
    click('安装到此项目','Install in this project')
    click('返回插件列表','Back to plugins')
    click('导入插件','Import plugin')
    upload(file)
    expect(dialog).to_contain_text('Release Desk')
    permit()
    expect(dialog.get_by_label(name('填入本机草稿','Fill local draft'),exact=True)).not_to_be_checked()
    click('安装到此项目','Install in this project')
    expect(dialog.locator('progress')).to_have_attribute('value','0')
    dialog.get_by_label('New check',exact=True).fill('Verify the changelog')
    dialog.get_by_role('button',name='Add check',exact=True).click()
    expect(dialog.locator('progress')).to_have_attribute('max','4')
    dialog.get_by_role('button',name='Pass',exact=True).first.click()
    expect(dialog.locator('progress')).to_have_attribute('value','1')
    assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    if os.getenv('TANDEM_QA_SHOTS'):
        page.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/('release-desk-en.png' if english else 'release-desk.png')))
    click('交给小应用','Send to app')
    expect(dialog.locator('.ex-preview')).to_contain_text('Verify the changelog')
    expect(dialog.locator('.ex-preview')).not_to_contain_text('Verify the installer')
    click('确认交接','Confirm handoff')
    expect(dialog.locator('.sdk-view')).to_contain_text('Release checks: 1/4 passed.')
    dialog.get_by_label(name('补充说明','Review note'),exact=True).fill('项目插件')
    click('记一条','Add note')
    expect(dialog.locator('.sdk-view')).to_contain_text('项目插件')
    click('返回插件列表','Back to plugins')
    dialog.locator('.ex-item').filter(has_text='Release Desk').get_by_role('button').click()
    click('管理插件','Manage plugin')
    click('导入更新','Import update')
    upgraded=Path(tmp)/'v2.json'
    upgraded.write_text(json.dumps({**json.loads(package),'version':2,'title':'Release Desk Plus'})+'\n',encoding='utf-8')
    upload(upgraded)
    expect(dialog.locator('input[type=checkbox]:checked')).to_have_count(0)
    click('确认更新','Confirm update')
    expect(dialog).to_contain_text('Release Desk Plus')
    expect(dialog.locator('progress')).to_have_attribute('value','1')
    expect(button('交给小应用','Send to app')).to_have_count(0)
    click('管理插件','Manage plugin')
    click('回退版本','Roll back')
    click('确认回退','Confirm rollback')
    expect(dialog).not_to_contain_text('Release Desk Plus')
    click('使用插件','Open plugin')
    expect(dialog.locator('.sdk-view')).to_contain_text('Verify the changelog')
    expect(dialog.locator('progress')).to_have_attribute('value','1')
    expect(button('交给小应用','Send to app')).to_have_count(0)
    assert not errors,errors
    browser.close()
    print('PASS', 'published' if live else 'local', 'package download, installer, handoff scope, upgrade and rollback')
