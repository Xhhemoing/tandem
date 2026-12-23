"""English and Chinese share the same desktop, project and draft. No models."""
from pathlib import Path
from contextlib import ExitStack
from playwright.sync_api import sync_playwright, expect
import os,re,subprocess,tempfile

root=Path(__file__).resolve().parents[1]
def shot(page,name):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),name
    if os.getenv('TANDEM_QA_SHOTS'):
        page.screenshot(path=str(Path(os.getenv('TANDEM_QA_SHOTS'))/(name+'.png')))

def arithmetic(page):
    # Exercise the actual picker, runner and manual reply. Never dispatch to a model.
    popup=page.locator('#popup')
    page.locator('#params [data-act=config]').click()
    popup.locator('[data-field=engine]').select_option('external')
    expect(popup.locator('[data-field=engine]')).to_have_value('external')
    page.keyboard.press('Escape')
    page.locator('#params [data-act=extras]').click()
    popup.locator('[data-act=skill]').click()
    skill=popup.locator('[data-act=readSkill][data-id="method/arithmetic"]')
    expect(skill).to_contain_text('Check a calculation')
    skill.click()
    expect(popup).to_contain_text('Preview skill')
    expect(popup.locator('pre')).to_contain_text('CALC ')
    popup.get_by_role('button',name='Use this turn',exact=True).click()
    page.locator('#goal').fill('Three sets each contain four red and five blue items. How many items in total?')
    original='CALC (4+5)*3\nOriginal response · 保留原文'
    def external_only(route):
        payload=route.request.post_data_json
        if (payload.get('mode'),payload.get('engine'),payload.get('skill'))==('solo','external','method/arithmetic'):
            route.continue_()
        else:
            route.abort()
    page.route('**/api/run',external_only)
    try:
        page.locator('#params [data-act=run]').click()
        page.get_by_role('button',name='Enter result',exact=True).click()
        popup.get_by_label('Original response',exact=True).fill(original)
        popup.get_by_role('button',name='Submit step',exact=True).click()
        check=page.locator('#page .turn .calculation')
        expect(check.locator('small')).to_contain_text('Calculated locally')
        expect(check.locator('b')).to_have_text('(4+5)*3 = 27')
        expect(page.locator('#page .turn .calculation + .prose p')).to_have_text(original.splitlines())
        shot(page,'english-arithmetic')
    finally:
        page.unroute('**/api/run',external_only)

def plugins(page):
    package=root/'docs'/'release-desk.tandem.json'
    page.locator('#rail [data-act=extensions]').click()
    panel=page.locator('dialog.extensions')
    def button(label):
        return panel.get_by_role('button',name=label,exact=True)
    expect(panel.locator('.modalhead b')).to_have_text('Project plugins')
    expect(button('App workshop')).to_be_visible()
    button('Import plugin').click()
    expect(panel.locator('label').filter(has=page.locator('input[type=file]'))).to_contain_text('Choose plugin file')
    panel.get_by_label('Choose JSON file',exact=True).set_input_files(package)
    expect(panel.locator('textarea')).to_have_value(package.read_text(encoding='utf-8').strip()+'\n')
    button('Preview plugin').click()
    expect(panel).to_contain_text('Release Desk')
    grants=panel.locator('.ex-perms input[type=checkbox]')
    expect(grants).to_have_count(3)
    names=grants.evaluate_all('fields=>fields.map(n=>[n.getAttribute("aria-label"),n.closest("label").textContent.trim()])')
    expect(panel.locator('input[type=checkbox]:checked')).to_have_count(0)
    button('Install in this project').click()
    expect(panel.locator('progress')).to_have_attribute('value','0')
    expect(button('Manage plugin')).to_be_visible()
    expect(button('Back to plugins')).to_be_visible()
    button('Pass').first.click()
    expect(panel.locator('progress')).to_have_attribute('value','1')
    expect(button('Undo last action')).to_be_visible()
    assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    shot(page,'english-release-desk')
    button('Back to plugins').click()
    installed=panel.locator('.ex-item').filter(has_text='Release Desk')
    installed.get_by_role('button',name='Open',exact=True).click()
    expect(panel.locator('progress')).to_have_attribute('value','1')
    button('Close').click()
    expect(panel).not_to_be_visible()
    assert names==[[name,name] for name in ('Fill local draft','Add to chat materials','Allow manual app handoff')],names

with ExitStack() as stack:
    home=stack.enter_context(tempfile.TemporaryDirectory(prefix='tandem-en-'))
    proc=subprocess.Popen([os.getenv('NODE','node'),'--no-warnings','server.mjs'],cwd=root,
        env={**os.environ,'TANDEM_HOME':home,'TANDEM_PORT':'0'},stdout=subprocess.PIPE,encoding='utf-8')
    stack.callback(proc.wait)
    stack.callback(proc.terminate)
    url=re.search(r'http://127.0.0.1:\d+',proc.stdout.readline()).group(0)
    pw=stack.enter_context(sync_playwright())
    b=pw.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None)
    stack.callback(b.close)
    a=b.new_page(viewport={'width':1280,'height':800})
    errors=[]
    a.on('pageerror',lambda e:errors.append(str(e)))
    a.set_default_timeout(5600)
    a.goto(url)
    a.set_viewport_size({'width':320,'height':780})
    expect(a.locator('#conversation #language')).to_be_visible()
    a.locator('#goal').fill('团队工作台')
    expect(a.locator('[data-act=discoverMethods]')).to_be_visible()
    a.locator('#language').click()
    expect(a.locator('html')).to_have_attribute('lang','en')
    expect(a.locator('#goal')).to_have_value('团队工作台')
    shot(a,'english-mobile-entry')
    a.set_viewport_size({'width':1280,'height':800})
    expect(a.locator('aside #language')).to_be_visible()
    expect(a.locator('[data-act=discoverMethods]')).to_have_text('Find peer methods for this task')
    a.locator('#goal').fill('')
    expect(a.locator('#recall')).to_have_text('')
    expect(a.locator('h1')).to_have_text('What shall we work on?')
    expect(a.locator('body')).not_to_contain_text('说说你的想法')
    shot(a,'english-home')
    a.locator('[data-act=config]').first.click()
    expect(a.locator('#popup')).to_contain_text('How to run this turn')
    a.keyboard.press('Escape')
    arithmetic(a)
    plugins(a)
    a.locator('#teamNav').click()
    expect(a.locator('[data-team=sample]')).to_have_text('Try a sample team')
    a.locator('[data-team=sample]').click()
    expect(a.locator('.teamPaper h1')).to_have_text('Check the interview schedule')
    expect(a.locator('.proposal')).to_contain_text('17:30')
    a.locator('.teamPaper summary').first.click()
    expect(a.locator('.teamPaper .teamBody').first).to_contain_text('120 minutes')
    shot(a,'english-team')
    a.locator('[data-team=guest]').click()
    expect(a.locator('.guestPanel')).to_contain_text('Create link')
    a.locator('.guestPanel [name=transport]').select_option('card')
    expect(a.locator('#guestWarning')).to_contain_text('cannot be recalled')
    a.locator('[data-g=close]').click()
    a.locator('[data-team=accept]').click()
    expect(a.locator('.teamStatus')).to_have_text('Accepted')
    a.set_viewport_size({'width':390,'height':844})
    shot(a,'english-team-mobile')
    a.reload()
    expect(a.locator('html')).to_have_attribute('lang','en')
    expect(a.locator('.teamPaper h1')).to_be_visible()
    a.set_viewport_size({'width':1280,'height':800})
    a.locator('#language').click()
    expect(a.locator('html')).to_have_attribute('lang','zh-CN')
    expect(a.locator('.teamPaper h1')).to_have_text('Check the interview schedule')
    expect(a.locator('.teamStatus')).to_have_text('已采纳')
    assert not errors,errors
    print('PASS locale switch, saved draft, local arithmetic and original answer, plugin install and reopen, English sample, original and accepted versions, guest privacy notice, mobile and language persistence')
