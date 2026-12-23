"""Record only fictional data. Usage: python qa/record_demo.py output.mp4
Requires Python Playwright, Chromium and imageio-ffmpeg with drawtext.
The desktop invitation is created in a separate, unrecorded API call.
"""
import os,sys,subprocess,shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from playwright.sync_api import expect,sync_playwright
import imageio_ffmpeg
from ain_ui import app

out=Path(sys.argv[1]).resolve()
out.parent.mkdir(parents=True,exist_ok=True)
def click(page,text):
    page.get_by_role('button',name=text,exact=True).first.click()

with TemporaryDirectory(prefix='tandem-launch-') as temp,app(Path(temp)/'demo') as url,sync_playwright() as pw:
    base=Path(temp)
    font=Path(os.getenv('TANDEM_DEMO_FONT','C:/Windows/Fonts/segoeui.ttf'))
    shutil.copyfile(font,base/'subtitle.ttf')
    browser=pw.chromium.launch(executable_path=os.getenv('TANDEM_CHROME') or None)
    def scene(w,h,mode):
        size={'width':w,'height':h}
        p=browser.new_page(viewport=size,record_video_dir=temp,record_video_size=size,color_scheme=mode)
        p.set_default_timeout(10000)
        return p,monotonic()
    a,clock=scene(1280,720,'light')
    a.goto(url+'/#team')
    expect(a.get_by_role('button',name='先用示例团队试一次')).to_be_visible()
    a.wait_for_timeout(500)
    start=monotonic()-clock
    a.wait_for_timeout(1200)
    click(a,'先用示例团队试一次')
    expect(a.locator('#board .lines .add').first).to_contain_text('180')
    a.wait_for_timeout(3300)
    review=monotonic()-clock
    # Use the same API as the panel without exposing an invite on film.
    link=a.evaluate("""async()=> {
        const post=async(route,body={})=>{
           const r=await fetch('/api/'+route,{method:'POST',headers:{'X-Tandem':document.querySelector('meta[name=tandem-key]').content},body:JSON.stringify(body)})
           if(!r.ok)throw Error(route)
           return r.json()
        }
        const state=await post('state')
        const project=state.projects.find(v=>v.name==='发布前复核 · 示例团队').id
        const t=(await post('team/state',{project})).tasks.find(v=>v.status==='review')
        const p=t.proposals.find(v=>v.status==='pending')
        const invite=await post('team/guestinvite',{project,task:t.id,proposal:p.id,base:t.rev,epoch:t.epoch,
          mode:'comment',confirmed:true,title:'Interview schedule',text:'Six interviews, 30 minutes each. Start at 14:00. Allow 30 minutes for notes. Finish at 17:30.',hours:1})
        return invite.url
    }""")
    b,bc=scene(400,720,'dark')
    b.goto(link)
    b.locator('#display').fill('Sam')
    click(b,'打开评审稿')
    expect(b.locator('#content')).to_contain_text('Six interviews')
    b.wait_for_timeout(550)
    phone=monotonic()-bc
    b.wait_for_timeout(1350)
    b.get_by_label('可以采用').check()
    b.locator('#note').press_sequentially('Confirmed. Six sessions plus notes end at 17:30.',delay=52)
    b.wait_for_timeout(550)
    click(b,'提交反馈')
    expect(b.locator('#answer')).to_contain_text('已送达')
    b.wait_for_timeout(1950)
    endphone=monotonic()-bc
    click(a,'刷新团队')
    expect(a.get_by_role('button',name='评审反馈 · 1')).to_be_visible()
    a.wait_for_timeout(400)
    feedback=monotonic()-clock
    a.wait_for_timeout(850)
    click(a,'评审反馈 · 1')
    expect(a.locator('#guestList')).to_contain_text('Confirmed')
    a.wait_for_timeout(2750)
    click(a.locator('.guestPanel'),'关闭')
    a.wait_for_timeout(850)
    click(a,'采纳提案')
    expect(a.locator('#teamDetail')).to_contain_text('第 2 版')
    a.wait_for_timeout(2400)
    accepted=monotonic()-clock
    click(a,'项目经验')
    sheet=a.locator('dialog.learning')
    sheet.locator('.learn-item').first.click()
    expect(sheet).to_contain_text('180 分钟')
    a.wait_for_timeout(1200)
    method=sheet.get_by_label('方法',exact=True)
    method.fill('')
    method.press_sequentially('Multiply headcount by duration. Add note-taking time separately.',delay=38)
    a.wait_for_timeout(600)
    click(sheet,'审核并保留')
    expect(sheet.get_by_role('button',name='带入对话')).to_be_enabled()
    a.wait_for_timeout(2400)
    end=monotonic()-clock
    a.close();b.close()
    sources=[str(p.video.path()) for p in (a,b)]
    browser.close()
    segments=[
      (0,start,review,'01  /  Six interviews. Two hours? Check the proposed correction.'),
      (1,phone,endphone,'02  /  A guest checks the excerpt in a second browser.'),
      (0,feedback,accepted,'03  /  Read the feedback. A person approves version two.'),
      (0,accepted,end,'04  /  Save the correction as a method for later testing.')]
    filters=[]
    for i,(source,begin,stop,title) in enumerate(segments):
        video=f'[{source}:v]trim=start={begin:.3f}:end={stop:.3f},setpts=PTS-STARTPTS,fps=25,setsar=1,pad=1280:816:(ow-iw)/2:0:color=0x102e27,'
        def line(text,x,y,fontsize,color):
            return f"drawtext=fontfile=subtitle.ttf:text='{text}':x={x}:y={y}:fontsize={fontsize}:fontcolor={color},"
        if source:
            video+=line('Guest review',62,275,37,'white')+line('One excerpt',62,335,25,'0xa9dbca')+line('One response',62,375,25,'0xa9dbca')
            video+=line('No sign-up',900,327,26,'white')+line('No desktop access',900,374,26,'0xa9dbca')
        video+=line('TANDEM    /    SAMPLE PROJECT',38,754,17,'0x9ce3c5')+line(title,360,750,26,'white')
        filters.append(video+'format=yuv420p[v'+str(i)+']')
    filters.append(''.join('[v%d]'%i for i in range(4))+'concat=n=4:v=1:a=0[out]')
    ff=imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run([ff,'-v','error','-y','-i',sources[0],'-i',sources[1],'-filter_complex',';'.join(filters),'-map','[out]','-an','-c:v','libx264','-threads','3','-preset','fast','-crf','18','-movflags','+faststart',str(out)],cwd=temp,check=True)
    subprocess.run([ff,'-v','error','-i',str(out),'-f','null','-'],check=True)
    print('PASS recorded desktop, guest and accepted correction',sum(b-a for _,a,b,_ in segments),'seconds',out.stat().st_size,'bytes')
