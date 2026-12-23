"""Smoke test static launch files without an HTTP server or external requests."""
import os,json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
site=Path(os.getenv('TANDEM_SITE',root/'site'))
assert (site/'index.html').is_file(),'English site not found'
stats=json.loads((site/'benchmark.json').read_text(encoding='utf-8-sig'))
assert stats['passed']==stats['total']==9 and stats['repetitions']==3 and stats['providerCalls']==0
assert stats['version']==json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None)
    for width,theme in [(1360,'light'),(390,'dark'),(320,'light')]:
        page=browser.new_page(viewport={'width':width,'height':898},color_scheme=theme)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.goto((site/'index.html').as_uri())
        page.set_default_timeout(5000)
        expect(page.get_by_role('heading',level=1)).to_be_visible()
        expect(page.locator('#test')).to_contain_text(f"{stats['passed']} of {stats['total']} runs passed")
        assert page.get_by_role('link',name='Download for Windows').first.get_attribute('href').endswith('/v0.6.0-beta.1/Tandem-Windows-x64.zip')
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if os.getenv('TANDEM_QA_SHOTS'):
            page.screenshot(path=str(Path(os.getenv('TANDEM_QA_SHOTS'))/f'site-{width}.png'))
        page.get_by_role('button',name='Request changes').click()
        expect(page.locator('#outcome')).to_contain_text('180')
        page.get_by_role('button',name='Try again').click()
        page.get_by_role('button',name='Accept revision').click()
        expect(page.locator('#outcome')).to_contain_text('Version 2')
        page.get_by_role('link',name='Watch the demo').click()
        video=page.locator('video')
        expect(video).to_be_visible()
        assert (site/'tandem-demo.mp4').stat().st_size>25000
        assert not errors,errors
        page.close()
    browser.close()
    print('PASS launch site mobile and desktop, both decision paths, demo and release target')
