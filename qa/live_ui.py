"""Two isolated desktops, one genuine shared draft, a race and a revoked access grant."""
from contextlib import ExitStack
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from ain_ui import app

def team(page, action, **payload):
    return page.evaluate("""async ([action,fields])=>{
        const project=document.querySelector('#project').value
        const r=await fetch('/api/team/'+action,{method:'POST',
            headers:{'Content-Type':'application/json','X-Tandem':document.querySelector('meta[name=tandem-key]').content},
            body:JSON.stringify({project,...fields})})
        const data=await r.json()
        if(!r.ok)throw Error(data.error)
        return data
    }""", [action,payload])

def click(page, name):
    page.get_by_role('button',name=name,exact=True).first.click()

def shot(page,name):
    assert page.locator('dialog.tLive').evaluate('(d)=>d.scrollWidth<=d.clientWidth+1')
    if os.getenv('TANDEM_QA_SHOTS'):
        page.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))

with TemporaryDirectory(prefix='live-ui-test-') as temp, ExitStack() as stack:
    urls=[stack.enter_context(app(Path(temp)/name)) for name in ['team-owner','editor']]
    driver=stack.enter_context(sync_playwright())
    browser=driver.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,
                                   executable_path=os.getenv('TANDEM_CHROME') or None)
    stack.callback(browser.close)
    errors=[]
    a,b=[browser.new_page(viewport={'width':1280,'height':800},color_scheme=m) for m in ['light','dark']]
    for p,url in zip([a,b],urls):
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.set_default_timeout(7000)
        p.goto(url)
        p.locator('#goal').wait_for()
    team(a,'create',name='访谈计划',display='负责人')
    inv=team(a,'invite',role='editor')
    member=team(b,'join',display='合作者',url=urls[0],code=inv['code'])['member']['id']
    task=team(a,'task',title='公开材料排期',body='甲访谈\n乙访谈',assignee=member)['id']
    for p in (a,b):
        click(p,'团队工作台')
        click(p,'实时共稿')
    first=a.get_by_label('共享草稿',exact=True)
    second=b.get_by_label('共享草稿',exact=True)
    expect(first).to_have_value('甲访谈\n乙访谈')
    expect(second).to_have_value('甲访谈\n乙访谈')
    first.fill('甲周一访谈\n乙访谈')
    second.fill('甲访谈\n乙周二访谈')
    expect(first).to_have_value('甲周一访谈\n乙周二访谈',timeout=9000)
    expect(second).to_have_value('甲周一访谈\n乙周二访谈')
    # Hold the second writer locally while another edit reaches the same span.
    b.route('**/api/team/draft',lambda r:r.abort())
    second.fill('甲周三访谈\n乙周二访谈')
    first.fill('甲周四访谈\n乙周二访谈')
    expect(a.locator('.tlStatus')).to_contain_text('已同步')
    b.unroute('**/api/team/draft')
    expect(b.get_by_label('同伴的最新稿',exact=True)).to_have_value('甲周四访谈\n乙周二访谈')
    expect(second).to_have_value('甲周三访谈\n乙周二访谈')
    expect(b.get_by_role('button',name='带回提案')).to_be_disabled()
    shot(b,'conflict')
    second.fill('甲周三或周四访谈\n乙周二访谈')
    click(b,'同步我的合稿')
    expect(first).to_have_value('甲周三或周四访谈\n乙周二访谈')
    a.get_by_label('新增留言').fill('请核对场次。')
    click(a,'发送留言')
    expect(b.locator('dialog.tLive')).to_contain_text('请核对场次。')
    shot(a,'draft-desktop')
    b.set_viewport_size({'width':390,'height':844})
    shot(b,'draft-mobile')
    click(b,'带回提案')
    expect(b.get_by_label('修订后全文',exact=True)).to_have_value('甲周三或周四访谈\n乙周二访谈')
    click(b,'返回项目')
    click(b,'实时共稿')
    expect(second).to_have_value('甲周三或周四访谈\n乙周二访谈')
    click(a,'关闭')
    click(a,'权限')
    a.get_by_label('任务可见范围').select_option('limited')
    a.get_by_label('合作者 可见',exact=True).uncheck()
    shot(a,'access')
    assert a.locator('.tlMatrix').evaluate("""el=>{
        const head=el.querySelector('.tlHead'),row=el.querySelector('.tlRow:not(.tlHead)')
        return head.children.length===4 && [...head.children].slice(1).every((h,i)=>
          Math.abs(h.getBoundingClientRect().x-row.children[i+1].getBoundingClientRect().x)<2)
    }""")
    a.once('dialog',lambda dialog:dialog.accept())
    click(a,'保存权限')
    expect(b.locator('dialog.tLive')).to_have_count(0,timeout=9000)
    assert not team(b,'state')['tasks']
    assert team(a,'state')['tasks'][0]['body']=='甲访谈\n乙访谈'
    assert not errors,errors
    print('PASS two desktops share draft, concurrent writes, comments, mobile proposal handoff and revocation')
