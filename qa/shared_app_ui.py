"""Independent desktops share a generated-style data app. No public service or models."""
from contextlib import ExitStack
import json,os,re
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from ain_ui import app

def team(page,action,**payload):
    return page.evaluate("""async ([action,fields])=>{
        const project=document.querySelector('#project').value
        const r=await fetch('/api/team/'+action,{method:'POST',
            headers:{'Content-Type':'application/json','X-Tandem':document.querySelector('meta[name=tandem-key]').content},
            body:JSON.stringify({project,...fields})})
        const data=await r.json()
        if(!r.ok)throw Error(data.error)
        return data
    }""",[action,payload])

def button(p,label):
    return p.get_by_role('button',name=label,exact=True).first

def click(p,label):
    button(p,label).click()

def field(p,label):
    return p.get_by_label(label,exact=True).first

def shot(p,name):
    assert p.locator('dialog.sharedApp').evaluate('d=>d.scrollWidth<=d.clientWidth+1')
    if os.getenv('TANDEM_QA_SHOTS'):
        p.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))

with TemporaryDirectory(prefix='multi-app-') as temp,ExitStack() as stack:
    urls=[stack.enter_context(app(Path(temp)/name)) for name in ['owner','editor']]
    pw=stack.enter_context(sync_playwright())
    browser=pw.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,executable_path=os.getenv('TANDEM_CHROME') or None)
    stack.callback(browser.close)
    errors=[]
    a,b=[browser.new_page(viewport={'width':1280,'height':800},color_scheme=m) for m in ['light','dark']]
    for p,url in zip([a,b],urls):
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.set_default_timeout(6800)
        p.goto(url)
        p.locator('#goal').wait_for()
    team(a,'create',name='后勤',display='负责人')
    inv=team(a,'invite',role='editor')
    member=team(b,'join',display='协作者',url=urls[0],code=inv['code'])['member']['id']
    task=team(a,'task',title='展览采购',body='逐项审核',audience=[member],assignee=member)['id']
    for p in (a,b):
        click(p,'团队工作台')
        click(p,'共享应用')
    click(a,'预览采购核对')
    expect(button(a,'安装到任务')).to_be_disabled()
    field(a,'已核对声明和共享范围').check()
    click(a,'安装到任务')
    expect(button(a,'新增记录')).to_be_visible()
    expect(button(b,'新增记录')).to_be_visible(timeout=9000)
    click(b,'新增记录')
    field(b,'品名').fill('灯片')
    field(b,'数量').fill('8')
    field(b,'单价').fill('35')
    b.route('**/api/team/app',lambda r:r.abort())
    expect(b.locator('dialog.sharedApp')).to_contain_text('连接中断')
    expect(field(b,'数量')).not_to_be_visible()
    b.unroute('**/api/team/app')
    expect(field(b,'数量')).to_be_visible()
    expect(field(b,'数量')).to_have_value('8')
    click(b,'保存记录')
    expect(a.locator('.saTotals')).to_contain_text('280 元')
    click(b,'送审')
    expect(button(b,'核准')).not_to_be_visible()
    click(a,'核准')
    expect(b.locator('.saItem')).to_contain_text('已核准')
    click(b,'编辑记录')
    field(b,'数量').fill('7')
    click(a,'编辑记录')
    field(a,'数量').fill('5')
    click(a,'保存记录')
    expect(a.locator('.saTotals')).to_contain_text('175 元')
    expect(b.locator('.saConflict')).to_contain_text('已变更')
    expect(field(b,'数量')).to_have_value('7')
    expect(button(b,'保存记录')).to_be_disabled()
    click(b,'读取最新记录')
    expect(field(b,'数量')).to_have_value('5')
    field(b,'数量').fill('6')
    click(b,'保存记录')
    expect(a.locator('.saTotals')).to_contain_text('210 元')
    field(a,'按进度筛选').select_option(label='已核准')
    expect(a.locator('.saItem')).to_have_count(0)
    field(a,'按进度筛选').select_option(label='草稿')
    shot(a,'shared-app')
    b.set_viewport_size({'width':390,'height':844})
    shot(b,'shared-app-mobile')
    click(b,'汇总到提案')
    expect(field(b,'修订后全文')).to_contain_text('210 元')
    assert team(a,'state')['tasks'][0]['body']=='逐项审核'
    click(b,'返回项目')
    click(b,'共享应用')
    click(a,'应用设置')
    old=json.loads(field(a,'应用声明').input_value())
    old['version']=2
    old['fields'].append({'id':'contact','label':'交接人','type':'text'})
    field(a,'应用声明').fill(json.dumps(old,ensure_ascii=False))
    click(a,'预览声明')
    field(a,'已核对声明和共享范围').check()
    click(a,'确认升级')
    expect(b.locator('.saItem')).to_contain_text('交接人')
    team(a,'access',task=task,base=1,epoch=1,audience=[],writers=[],reviewers=[])
    expect(b.locator('dialog.sharedApp')).not_to_contain_text('灯片')
    expect(b.locator('dialog.sharedApp')).to_contain_text('无法同步')
    expect(a.locator('dialog.sharedApp')).to_contain_text('无法同步')
    click(a,'关闭')
    click(a,'刷新团队')
    click(a,'共享应用')
    click(a,'应用设置')
    field(a,'描述需要的应用').fill('按样品记录采购细目')
    click(a,'生成对话草稿')
    expect(a.locator('#goal')).to_have_value(re.compile('.*tandem-app-1.*',re.S))

    # A separate task has no approval flow or conditional fields. Both editors
    # start at the same row revision and see changes via the normal hub poll.
    team(a,'task',title='核对拍摄日程',body='逐场登记',audience=[member],assignee=member)
    b.set_viewport_size({'width':1280,'height':800})
    click(b,'关闭')
    click(b,'刷新团队')
    click(a,'团队工作台')
    for p in (a,b):
        p.locator('.teamRow').filter(has_text='核对拍摄日程').click()
        click(p,'共享应用')
        expect(p.locator('dialog.sharedApp .modalhead')).to_contain_text('核对拍摄日程')
    plain={'format':'tandem-app-1','id':'schedule','title':'拍摄日程','version':1,
           'fields':[{'id':'title','label':'场次','type':'text'},
                     {'id':'minutes','label':'分钟数','type':'number','min':1,'max':480}]}
    field(a,'应用声明').fill(json.dumps(plain,ensure_ascii=False))
    click(a,'预览声明')
    field(a,'已核对声明和共享范围').check()
    click(a,'安装到任务')
    click(a,'新增记录')
    field(a,'场次').fill('开场')
    field(a,'分钟数').fill('30')
    click(a,'保存记录')
    for p in (a,b):
        expect(p.locator('.saItem h3')).to_have_text('开场',timeout=9000)
        click(p,'编辑记录')
    field(b,'分钟数').fill('45')
    field(a,'场次').fill('开场采访')
    click(a,'保存记录')
    expect(field(b,'场次')).to_have_value('开场采访',timeout=9000)
    expect(field(b,'分钟数')).to_have_value('45')
    expect(b.locator('.saConflict')).to_contain_text('已同步同伴修改的其他字段')
    expect(button(b,'保存记录')).to_be_enabled()
    click(b,'保存记录')
    for p in (a,b):
        expect(p.locator('.saItem h3')).to_have_text('开场采访',timeout=9000)
        expect(p.locator('.saFields')).to_have_text('分钟数 · 45',timeout=9000)
        click(p,'编辑记录')

    # Now both editors touch minutes. Keep the unsaved input visible and
    # require an explicit reload before accepting the peer's value.
    field(b,'分钟数').fill('60')
    field(a,'分钟数').fill('50')
    click(a,'保存记录')
    expect(a.locator('.saFields')).to_have_text('分钟数 · 50')
    expect(b.locator('.saConflict')).to_contain_text('已变更',timeout=9000)
    expect(field(b,'分钟数')).to_have_value('60')
    expect(button(b,'保存记录')).to_be_disabled()
    click(b,'读取最新记录')
    expect(field(b,'分钟数')).to_have_value('50')
    expect(field(b,'场次')).to_have_value('开场采访')
    expect(button(b,'保存记录')).to_be_enabled()
    assert not errors,errors
    print('PASS two clients, approval rules, live totals, stale edit, mobile, proposal preview, upgrade, loss of access, Agent draft, independent field merge and same-field conflict')
