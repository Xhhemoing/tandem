"""Run from the source tree with Python Playwright and Chromium. Isolated profiles only."""
import os, re, sys, tempfile, subprocess, pathlib
from contextlib import ExitStack
from playwright.sync_api import sync_playwright, expect

root = pathlib.Path(__file__).resolve().parents[1]
def host(stack, name):
    home=stack.enter_context(tempfile.TemporaryDirectory(prefix='tandem-browser-'+name))
    proc=subprocess.Popen([os.getenv('NODE','node'),'--no-warnings','server.mjs'],cwd=root,
        env={**os.environ,'TANDEM_HOME':home,'TANDEM_PORT':'0','PYTHONUTF8':'1'},
        stdout=subprocess.PIPE,encoding='utf-8')
    stack.callback(proc.wait)
    stack.callback(proc.terminate)
    line=proc.stdout.readline()
    return re.search(r'http://127.0.0.1:\d+',line).group(0)

def btn(p,name):
    return p.get_by_role('button',name=name,exact=True).first
def click(p,name):
    btn(p,name).click()
def field(p,label):
    return p.get_by_label(label,exact=True).first
def screen(p,name):
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if os.getenv('TANDEM_QA_SHOTS'):
        p.screenshot(path=str(pathlib.Path(os.environ['TANDEM_QA_SHOTS'])/(name+'.png')))

with ExitStack() as stack:
    urls=[host(stack,x) for x in ('owner','editor')]
    driver=stack.enter_context(sync_playwright())
    browser=driver.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,executable_path=os.getenv('TANDEM_CHROME') or None)
    stack.callback(browser.close)
    problems=[]
    a,b=[browser.new_page(viewport={'width':1280,'height':800},color_scheme=mode) for mode in ['light','dark']]
    for page,url in zip([a,b],urls):
        page.set_default_timeout(6500)
        page.on('pageerror',lambda err:problems.append(str(err)))
        page.goto(url+'/#team')
    expect(btn(a,'创建团队')).to_be_visible(timeout=5000)
    screen(a,'welcome')
    field(a,'我的称呼').fill('小林')
    field(a,'团队名称').fill('联合调研')
    click(a,'创建团队')
    click(a,'团队成员')
    click(a,'生成邀请码')
    code=field(a,'邀请码').input_value()
    click(a,'返回项目')
    click(b,'加入已有团队')
    field(b,'我的称呼').fill('小张')
    field(b,'中心地址').fill(urls[0])
    field(b,'邀请码').fill(code)
    click(b,'加入团队')
    expect(btn(b,'新建任务')).to_be_visible()
    click(a,'新建任务')
    field(a,'任务名称').fill('核对两条访谈记录')
    field(a,'共享正文').fill('甲组 20 人\n乙组 10 人')
    click(a,'发布任务')
    click(b,'刷新团队')
    click(b,'认领任务')
    expect(btn(b,'交给我的 Agent')).to_be_visible()
    screen(b,'claimed')
    click(b,'交给我的 Agent')
    expect(field(b,'发送消息')).to_have_value(re.compile('核对两条访谈记录'))
    click(b,'团队工作台')
    click(b,'撰写提案')
    screen(b,'editor')
    field(b,'修订后全文').fill('甲组 10 人\n乙组 20 人')
    field(b,'修改说明').fill('记录表顺序相反')
    click(b,'提交提案')
    expect(b.locator('#board')).to_contain_text('记录表顺序相反')
    click(a,'刷新团队')
    expect(a.locator('#board .lines .add').first).to_contain_text('甲组 10 人')
    screen(a,'review')
    click(a,'采纳提案')
    expect(a.locator('#board')).to_contain_text('第 2 版')
    a.reload()
    expect(a.locator('#board')).to_contain_text('甲组 10 人')
    screen(a,'accepted')
    b.set_viewport_size({'width':390,'height':844})
    click(b,'刷新团队')
    expect(b.locator('#board')).to_contain_text('第 2 版')
    screen(b,'phone')
    click(b,'保存到材料')
    expect(b.locator('#toast')).to_contain_text('已保存到本机')
    click(b,'返回对话')
    # Take the accepted correction to a real, isolated local AIN and retrieve it
    # from a second task. The method must accompany the task, not replace it.
    click(a,'提炼到信息网')
    click(a,'启用本机信息网')
    click(a,'分享方法')
    for label,text in zip(('问题','方法','证据','适用范围'),(
        '为什么分组人数相互调换后总人数校验仍然通过？',
        '逐组对照原始记录与分组人数，再独立核实总和与标签。',
        '调换两组人数后汇总结果保持不变，逐组核对发现两处差异。',
        '仅适用于分组有明确标识且能够取回原始记录的情况。')):
        field(a,label).fill(text)
    click(a,'预览发布')
    a.locator('dialog.ain input[type=checkbox]').check()
    a.locator('dialog.ain button.main').last.click()
    expect(a.locator('dialog.ain .ain-nav')).to_be_visible()
    click(a,'关闭')
    click(a,'返回对话')
    click(a,'试用本地整理')
    a.locator('button.output').first.click()
    click(a,'文稿')
    click(a,'协作')
    a.locator('[data-act=shareTeam]').click()
    field(a,'任务名称').fill('复查另一组记录')
    field(a,'共享正文').fill('三月 4 人，四月 6 人')
    field(a,'执行人').select_option(index=1)
    click(a,'发布任务')
    click(a,'查找经验')
    click(a,'我发布的')
    a.locator('.ain-method summary').first.click()
    click(a,'带入对话')
    expect(field(a,'发送消息')).to_have_value(re.compile('复查另一组记录'))
    expect(a.locator('#chips')).to_contain_text('信息网')
    expect(a.locator('#chips')).to_contain_text('复查另一组记录')
    click(a,'团队工作台')
    click(a,'交给 T3')
    click(a,'手动贴回')
    field(a,'粘贴 T3 的回复').fill('三月 6 人，四月 4 人')
    click(a,'带回草稿')
    expect(field(a,'修订后全文')).to_have_value('三月 6 人，四月 4 人')
    click(a,'提交提案')
    click(a,'采纳提案')
    click(a,'写回原文稿')
    click(a,'确认写入新版')
    expect(a.locator('#readable')).to_contain_text('三月 6 人，四月 4 人')
    a.reload()
    expect(a.locator('#readable')).to_contain_text('三月 6 人，四月 4 人')
    click(a,'版本')
    expect(a.locator('#paper')).to_contain_text('第 2 版')
    expect(a.locator('#paper')).to_contain_text('第 1 版')
    print('PASS accepted revision -> local AIN -> task with selected method -> T3 manual -> proposal -> private document')
    a.keyboard.press('Alt+n')
    expect(a.locator('#teamSummary')).to_contain_text('联合调研')
    a.locator('#teamSummary button').first.click()
    expect(a.locator('#board')).to_contain_text('复查另一组记录')
    click(a,'返回对话')
    click(a,'新建项目')
    a.locator('#name').fill('空白工作区')
    click(a,'创建项目')
    click(a,'团队工作台')
    click(a,'先用示例团队试一次')
    expect(a.locator('#board')).to_contain_text('访谈共 180 分钟')
    screen(a,'sample')
    click(a,'采纳提案')
    expect(a.locator('#board')).to_contain_text('第 2 版')
    print('PASS local home activity and interactive sample')
    assert not problems,problems
    print('PASS two clients, invite, claim, local agent draft, changed lines, accept, reload, mobile material')
