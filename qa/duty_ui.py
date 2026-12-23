"""End-to-end real server and CLI clients. No paid models and no stored credentials."""
import json,os,pathlib,subprocess,tempfile
from playwright.sync_api import expect,sync_playwright
from ain_ui import app
root=pathlib.Path(__file__).resolve().parents[1]
node=os.getenv("NODE") or "node"
def click(p,name):
    p.get_by_role('button',name=name,exact=True).first.click()
def field(p,name):
    return p.get_by_label(name,exact=True).first
def bridge(home,token,*args,data=None,ok=True):
    env={**os.environ,'TANDEM_HOME':str(home),'TANDEM_WORKER_TOKEN':token}
    result=subprocess.run([node,'bridge.mjs',*args],env=env,cwd=root,encoding='utf-8',input=data,capture_output=True,timeout=10)
    assert (result.returncode==0)==ok,(result.stdout,result.stderr)
    if ok:return json.loads(result.stdout)
def shot(p,tag):
    if os.getenv('TANDEM_QA_SHOTS'):
        p.screenshot(path=str(pathlib.Path(os.environ['TANDEM_QA_SHOTS'])/(tag+'.png')))
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
with tempfile.TemporaryDirectory(prefix='duty-') as d,app(pathlib.Path(d)) as url,sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None,channel=os.getenv('TANDEM_BROWSER') or None)
    p=b.new_page(viewport={'width':1280,'height':800})
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.set_default_timeout(7500)
    p.goto(url+'/#team')
    field(p,'我的称呼').fill('编辑')
    click(p,'创建团队')
    click(p,'新建任务')
    field(p,'任务名称').fill('核对春季活动预算')
    field(p,'共享正文').fill('预算合计 99 元，请复检 20 × 5。')
    field(p,'仅指定成员可见').check()
    field(p,'需要的能力').select_option('writing')
    field(p,'允许自动接单').check()
    click(p,'返回项目')
    click(p,'新建任务')
    expect(field(p,'仅指定成员可见')).to_be_checked()
    expect(field(p,'共享正文')).to_have_value('预算合计 99 元，请复检 20 × 5。')
    expect(field(p,'需要的能力')).to_have_value('writing')
    expect(field(p,'允许自动接单')).not_to_be_checked()
    field(p,'需要的能力').select_option('general')
    field(p,'允许自动接单').check()
    click(p,'发布任务')
    expect(p.locator('#teamDetail')).to_contain_text('指定成员可见')
    click(p,'Agent 值班')
    click(p,'接单凭据')
    field(p,'Agent 名称').fill('本机作者')
    field(p,'任务范围').select_option(label='核对春季活动预算')
    click(p,'生成凭据')
    token=field(p,'本次接单凭据').input_value()
    assert len(token)==64
    click(p,'自动接单')
    field(p,'执行方式').select_option('solo')
    field(p,'执行者').select_option('external')
    field(p,'也认领开放任务').check()
    field(p,'完成后自动提交提案').check()
    field(p,'我已核对授权范围与调用上限').check()
    shot(p,'duty')
    click(p,'开始值班')
    expect(p.locator('dialog.duty')).to_contain_text('值班中')
    click(p,'关闭')
    expect(p.locator('[data-team="duty"]')).to_contain_text('值班中')
    tasks=bridge(d,token,'list')['tasks']
    assert len(tasks)==1
    key=tasks[0]['step']
    assert '20 × 5' in bridge(d,token,'take',key)['prompt']
    bridge(d,'a'*64,'list',ok=False)
    result=bridge(d,token,'submit',key,'1',data='预算合计 100 元，20 × 5。')
    assert result['ok']
    expect(p.locator('#teamDetail')).to_contain_text('预算合计 100 元',timeout=18000)
    click(p,'采纳提案')
    expect(p.locator('#teamDetail')).to_contain_text('第 2 版')
    click(p,'返回对话')
    p.keyboard.press('Alt+n')
    expect(p.locator('#nLearn')).to_contain_text('1')
    click(p,'经验库')
    expect(p.locator('dialog[open]')).to_contain_text('预算')
    assert not errors,errors
    b.close()
    print('PASS task visibility + duty + real scoped CLI + proposal + human acceptance + local learning')
