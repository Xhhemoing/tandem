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
pair=json.loads((site/'comparison.json').read_text(encoding='utf-8-sig'))
assert pair['tandem']==stats['version'] and pair['roam']=='1.10.0' and pair['providerCalls']==0
assert pair['repetitions']==len(pair['results'])==3
for run in pair['results']:
    for app in ('tandem','roam'):
        r=run[app]
        assert r['distinctRows']==dict(accepted=True,minutes=150,secondValue=40)
        assert r['sameRowDistinctFields']==dict(accepted=True,minutes=180,secondValue='Six interviews')
        assert r['viewerEditedState']==r['sameField']['accepted']==(app=='roam')
        assert r['sameField']['minutes']==r['persisted']['interviews']['minutes']==(210 if app=='roam' else 195)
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
        assert page.get_by_role('link',name='Download for Windows').first.get_attribute('href').endswith('/v0.7.0-beta.1/Tandem-Windows-x64.zip')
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
        page.locator('#prepare').click()
        expect(page.locator('#reader')).to_be_visible()
        page.locator('#reply').fill('invalid')
        page.locator('#importDemo').click()
        expect(page.locator('#demoStatus')).to_contain_text('Keep real guest codes private')
        with page.context.expect_page() as new:
            page.locator('#reader').click()
        guest=new.value
        guest.set_default_timeout(5000)
        guest.on('pageerror',lambda e:errors.append(str(e)))
        expect(guest.locator('#content')).to_contain_text('17:30')
        guest.locator('#display').fill('Sample')
        guest.locator('#note').fill('Add a ten-minute break.')
        guest.locator('form button').click()
        code=guest.locator('#receipt').input_value()
        guest.close()
        page.locator('#reply').fill(code)
        page.locator('#importDemo').click()
        expect(page.locator('#demoStatus')).to_contain_text('ten-minute break')
        page.locator('#prepare').click()
        page.locator('#reply').fill(code)
        page.locator('#importDemo').click()
        expect(page.locator('#demoStatus')).to_contain_text('Keep real guest codes private')
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert not errors,errors
        page.close()
    browser.close()
    print('PASS launch site mobile and desktop, both decision paths, demo and release target')
