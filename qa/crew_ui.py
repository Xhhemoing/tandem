"""End-to-end without any IDE integration, API account or paid inference."""
import json, os
from tempfile import TemporaryDirectory
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from ain_ui import app
def click(q,label):
    q.get_by_role("button",name=label,exact=True).first.click()
def screen(p,key):
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert p.evaluate('Array.from(document.querySelectorAll("dialog[open]")).every(d=>d.scrollWidth<=d.clientWidth+1)')
    if os.getenv("TANDEM_QA_SHOTS"):
        p.screenshot(path=str(Path(os.environ["TANDEM_QA_SHOTS"])/(key+'.png')))
def submit(page,text):
    click(page,"填入结果")
    page.locator('#reply').fill(text)
    click(page,"提交本步")
    expect(page.locator('#popup')).not_to_be_visible()
with TemporaryDirectory() as folder,app(Path(folder)) as url,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv("TANDEM_CHROME") or None,channel=os.getenv("TANDEM_BROWSER") or None)
    p=browser.new_page(viewport={"width":1280,"height":800})
    p.set_default_timeout(6500)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.goto(url)
    p.locator('#goal').fill('请检查三组访谈的时长与预算')
    click(p,"自主组队")
    panel=p.locator('dialog.crew')
    expect(panel.get_by_label('本次目标')).to_have_value('请检查三组访谈的时长与预算')
    expect(panel.get_by_role("button",name="启动组队")).to_be_disabled()
    panel.get_by_label("允许复核者退回一次").check()
    click(panel,'核对输入')
    expect(panel).to_contain_text('请检查三组访谈')
    click(panel,'返回设置')
    screen(p,'crew-setup')
    panel.get_by_label("我已确认执行范围和次数").check()
    click(panel,'启动组队')
    expect(p.locator(".trace")).to_contain_text("拆分任务")
    click(p,'组员凭据')
    durations=panel.get_by_label('有效时间')
    expect(durations).to_have_value("15")
    durations.select_option("4320")
    expect(panel).to_contain_text("长时凭据")
    durations.select_option("15")
    click(panel,'生成凭据')
    assert len(panel.get_by_label('本次接单凭据').input_value())==64
    click(panel,'撤销')
    expect(panel.get_by_label('本次接单凭据')).not_to_be_visible()
    click(panel,'关闭')
    submit(p,json.dumps({'steps':[{'name':'核对人数','task':'按组检查','skill':'research','needs':[]},
      {'name':'复算费用','skill':'audit','task':'依据参与人数复核','needs':[1]}]},ensure_ascii=False))
    expect(p.locator(".trace")).to_contain_text("复算费用")
    assert p.get_by_role('button',name='填入结果').count()==1
    screen(p,'crew-progress')
    submit(p,'每组 2 人，共 6 人。')
    submit(p,'每人 50 元，共 300 元。')
    submit(p,'{"revise":2,"reason":"补充时间核对"}')
    expect(p.locator(".trace")).to_contain_text('补充时间核对')
    p.set_viewport_size({"width":390,"height":844})
    p.emulate_media(color_scheme="dark")
    submit(p,'用时 180 分钟，预算 300 元。')
    screen(p,'crew-phone')
    submit(p,'验收完成，三小时，预算三百元。')
    expect(p.locator('.turn').last).to_contain_text('验收完成')
    p.reload()
    expect(p.locator('.turn').last).to_contain_text('验收完成')
    assert not errors,errors
    browser.close()
    print('PASS crew briefing, consent, role credentials, dynamic dependencies, correction, mobile delivery and reload')
