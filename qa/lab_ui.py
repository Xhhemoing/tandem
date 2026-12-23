"""Inspect the shipped trial data through an isolated desktop instance."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json, os
from playwright.sync_api import sync_playwright, expect
from ain_ui import app

with TemporaryDirectory(prefix='trial-') as tmp, sync_playwright() as pw, app(Path(tmp)/'home') as url:
    browser=pw.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None)
    for width,theme in [(1280,'light'),(390,'dark'),(320,'light')]:
        page=browser.new_page(viewport={'width':width,'height':900},color_scheme=theme)
        page.set_default_timeout(6000)
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(url+'/lab.html#en')
        expect(page.locator('.row')).to_have_count(2)
        expect(page.locator('.row b')).to_have_text(['2 / 8','4 / 8'])
        expect(page.locator('details')).to_have_count(8)
        page.locator('summary').nth(2).click()
        expect(page.locator('details[open]')).to_contain_text('11.75')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        if os.getenv('TANDEM_QA_SHOTS'):
            page.screenshot(path=str(Path(os.getenv('TANDEM_QA_SHOTS'))/f'trial-{width}.png'))
        page.locator('#lang').click()
        page.get_by_role('button',name='多路执行').click()
        expect(page.locator('.row b')).to_have_text(['0 / 8','1 / 8','1 / 8','0 / 8'])
        expect(page.locator('pre')).to_have_count(48)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        data=json.loads((Path(__file__).resolve().parents[1]/'site/arithmetic-run.json').read_text(encoding='utf8'))
        data['model']='<img src=x onerror=alert(1)>'
        requests=[]
        page.on('request',lambda req:requests.append(req.url))
        def upload(raw):
            page.locator('#local').set_input_files({'name':'mine.json','mimeType':'application/json','buffer':raw})
        upload(json.dumps(data).encode())
        expect(page.locator('.legend')).to_contain_text(data['model'])
        assert not page.locator('img').count()
        upload(b'{}')
        expect(page.locator('#error')).to_contain_text('无法打开')
        assert not errors and not requests,(errors,requests)
        page.close()
    browser.close()
print('Model trials passed on desktop, phone and narrow screens. No requests during import.')
