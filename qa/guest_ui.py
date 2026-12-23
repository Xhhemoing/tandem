"""A desktop owner, an unregistered phone and a second attempt at using the same link."""
import os, pathlib, re, subprocess, tempfile
from contextlib import ExitStack
from playwright.sync_api import sync_playwright, expect

def btn(page, label):
    return page.get_by_role('button',name=label,exact=True).first
def snap(page,name):
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    if os.getenv('TANDEM_QA_SHOTS'):
        page.screenshot(path=str(pathlib.Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))

with ExitStack() as stack:
    root=pathlib.Path(__file__).resolve().parents[1]
    home=stack.enter_context(tempfile.TemporaryDirectory(prefix='tandem-review-'))
    proc=subprocess.Popen([os.getenv('NODE','node'),'--no-warnings','server.mjs'],cwd=root,
        env={**os.environ,'TANDEM_HOME':home,'TANDEM_PORT':'0'},stdout=subprocess.PIPE,encoding='utf-8')
    stack.callback(proc.wait)
    stack.callback(proc.terminate)
    url=re.search(r'http://127.0.0.1:\d+',proc.stdout.readline()).group(0)
    driver=stack.enter_context(sync_playwright())
    browser=driver.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None)
    stack.callback(browser.close)
    errors=[]
    a=browser.new_page(viewport={'width':1280,'height':800})
    b=browser.new_page(viewport={'width':390,'height':844},color_scheme='dark')
    for page in (a,b):
        page.set_default_timeout(5000)
        page.on('pageerror',lambda e:errors.append(str(e)))
    a.goto(url+'/#team')
    btn(a,'先用示例团队试一次').click()
    btn(a,'邀请评审').click()
    m=a.get_by_role('dialog',name='访客评审')
    expect(m.get_by_label('分享内容',exact=True)).to_have_value(re.compile('17:30'))
    m.get_by_label('分享标题').fill('场次确认')
    m.get_by_label('分享内容',exact=True).fill('周六下午，第三场改到 15:25。')
    expect(btn(m,'生成链接')).to_be_disabled()
    m.get_by_role('checkbox').check()
    btn(m,'生成链接').click()
    expect(m.get_by_label('评审链接')).to_be_visible()
    link=m.get_by_label('评审链接').input_value()
    assert re.search(r'/guest/#[a-f0-9]{48}$',link)
    b.goto(link)
    expect(b.locator('#display')).to_be_visible()
    assert '#' not in b.url
    b.locator('#display').fill('若澜')
    btn(b,'打开评审稿').click()
    expect(b.locator('#content')).to_have_text('周六下午，第三场改到 15:25。')
    assert '17:30' not in b.locator('body').inner_text()
    b.reload()
    b.get_by_label('建议修改').check()
    b.get_by_label('反馈内容').fill('第三场请延后五分钟，改到 15:30。')
    snap(b,'guest-phone')
    btn(b,'提交反馈').click()
    expect(b.locator('#answer')).to_contain_text('已送达')
    duplicate=browser.new_page()
    duplicate.goto(link)
    duplicate.locator('#display').fill('重复打开')
    btn(duplicate,'打开评审稿').click()
    expect(duplicate.get_by_role('alert')).to_contain_text('已被使用')
    btn(m,'刷新反馈').click()
    expect(m).to_contain_text('若澜')
    expect(m).to_contain_text('改到 15:30')
    snap(a,'guest-feedback')
    btn(m,'撤回访问').click()
    expect(b.locator('#desk')).to_be_hidden(timeout=8500)
    expect(b.locator('#content')).to_have_text('')
    btn(m,'带入退回意见').click()
    expect(a.locator('#rejectNote')).to_have_value(re.compile('15:30'))
    btn(a,'确认退回').click()
    expect(a.locator('#board')).to_contain_text('改到 15:30')
    assert not errors,errors
    print('PASS redacted one-use guest, phone, reload, second client denied, revocation, feedback handed to human review')
