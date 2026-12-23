"""Real desktop and isolated mobile browser. Fulfill the static reader locally; no content leaves this test."""
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit
import os, re, subprocess, tempfile
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
site=Path(os.environ.get('TANDEM_SITE',root/'site'))
def shot(page,name):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if os.getenv('TANDEM_QA_SHOTS'):
        page.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))

with ExitStack() as stack:
    home=stack.enter_context(tempfile.TemporaryDirectory(prefix='tandem-card-'))
    proc=subprocess.Popen([os.getenv('NODE','node'),'--no-warnings','server.mjs'],cwd=root,
        env={**os.environ,'TANDEM_HOME':home,'TANDEM_PORT':'0'},stdout=subprocess.PIPE,encoding='utf-8')
    stack.callback(proc.wait)
    stack.callback(proc.terminate)
    url=re.search(r'http://127.0.0.1:\d+',proc.stdout.readline()).group(0)
    driver=stack.enter_context(sync_playwright())
    browser=driver.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None)
    stack.callback(browser.close)
    errors=[]
    a=browser.new_page(viewport={'width':1280,'height':840})
    b=browser.new_page(viewport={'width':390,'height':844},locale='zh-CN')
    for page in (a,b):
        page.set_default_timeout(6200)
        page.on('pageerror',lambda e:errors.append(str(e)))
    a.goto(url+'/#team')
    a.get_by_role('button',name='先用示例团队试一次').click()
    a.get_by_role('button',name='邀请评审').click()
    panel=a.locator('dialog.guestPanel')
    panel.locator('[name=transport]').select_option('card')
    expect(panel.locator('#guestWarning')).to_be_visible()
    panel.locator('[name=title]').fill('最后一场')
    panel.locator('[name=excerpt]').fill('最后一场到 17:00，留半小时整理。<b>供核对</b>')
    panel.get_by_role('checkbox').check()
    panel.get_by_role('button',name='生成链接').click()
    qr=panel.locator('#guestQR img')
    expect(qr).to_be_visible()
    link=panel.get_by_label('评审链接').input_value()
    assert link.startswith('https://xhhemoing.github.io/tandem/review.html#')
    if os.getenv('TANDEM_DECODE_QR'):
        import cv2, numpy
        data=cv2.imdecode(numpy.frombuffer(qr.screenshot(),numpy.uint8),cv2.IMREAD_GRAYSCALE)
        scanned=cv2.QRCodeDetector().detectAndDecode(data)[0]
        assert scanned==link,'QR mismatch'
        link=scanned
    shot(a,'card-owner')
    requests=[]
    def static(route):
        u=urlsplit(route.request.url)
        assert not u.fragment and not u.query and u.hostname=='xhhemoing.github.io'
        file=u.path.removeprefix('/tandem/')
        assert file in ('review.html','review.js','review.css','site.css','mark.svg')
        requests.append(file)
        route.fulfill(path=site/file,content_type={'js':'application/javascript','css':'text/css','html':'text/html','svg':'image/svg+xml'}[file.split('.')[-1]])
    b.route('**/*',static)
    b.goto(link)
    expect(b.locator('#content')).to_contain_text('17:00')
    assert not b.locator('#content b').count() and '17:30' not in b.locator('body').inner_text()
    assert '#' not in b.url
    b.locator('#locale').click()
    expect(b.get_by_text('REVIEW COPY',exact=True)).to_be_visible()
    b.locator('#locale').click()
    b.locator('#display').fill('闻溪')
    b.locator('#decision').select_option('revise')
    b.locator('#note').fill('请预留 45 分钟。')
    shot(b,'card-phone')
    b.locator('form button').click()
    code=b.locator('#receipt').input_value()
    assert code.startswith('TR1.')
    panel.locator('[data-g=close]').click()
    a.get_by_role('button',name='邀请评审').click()
    panel.locator('#guestInbox textarea').fill(code)
    panel.locator('[data-g=import]').click()
    expect(panel.locator('#guestList')).to_contain_text('闻溪')
    expect(panel.locator('#guestList')).to_contain_text('请预留 45 分钟')
    expect(panel.locator('#guestInbox')).to_be_hidden()
    panel.locator('[data-g=reject]').click()
    expect(a.locator('#rejectNote')).to_have_value(re.compile('45 分钟'))
    b.reload()
    expect(b.locator('#error')).to_contain_text('链接不完整')
    assert 'review.html' in requests and not errors,errors
    print('PASS cross-device review copy, private fragment, bilingual phone reader, one-time return and human decision')
