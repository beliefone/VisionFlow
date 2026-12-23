"""Local fixtures only. No logged-in services or physical camera."""
import re, io, wave, base64
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

ext=Path(__file__).resolve().parents[1]/'extension'
with TemporaryDirectory() as profile,sync_playwright() as p:
    b=p.chromium.launch_persistent_context(profile,channel='chromium',headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    sw=b.service_workers[0] if b.service_workers else b.wait_for_event('serviceworker')
    media=io.BytesIO()
    with wave.open(media,'wb') as wav:
        wav.setparams((1,1,8000,0,'NONE','NONE'))
        wav.writeframes(bytes([128])*60*8000)
    b.route(re.compile('^https?://'),lambda route:route.fulfill(content_type='text/html; charset=utf-8',body="""
        <div id="player"><video src="data:audio/wav;base64,DATA" preload="auto" muted width="640" height="360"></video></div>
        <input placeholder="评论">
        <div id="navigation-button-down"><button onclick="go(1)">Next</button></div>
        <div id="navigation-button-up"><button onclick="go(-1)">Previous</button></div>
        <script>
        const v=document.querySelector('video');
        let clip=10;
        v.onloadedmetadata=()=>v.currentTime=20;
        function go(n){clip+=n;history.pushState({},'', '/shorts/'+clip)}
        </script>""".replace("DATA",base64.b64encode(media.getvalue()).decode())))
    page=b.new_page()
    def send(action):
        return sw.evaluate("""async action=>{
          const [tab]=await chrome.tabs.query({url:chrome.runtime.getManifest().host_permissions,active:true});
          return message(tab.id,{action});
        }""",action)
    for url in ['www.bilibili.com/video/BV123','www.bilibili.com/bangumi/play/ep123',
                'v.qq.com/x/cover/test/clip.html','www.iqiyi.com/v_test.html','www.youtube.com/watch?v=test']:
        page.goto('https://'+url)
        page.wait_for_function('v.currentTime===20 && !v.seeking',timeout=3500)
        result=send('probe'); assert result=='已连接',(url,result,page.url,page.locator('body').inner_text())
        assert send('next')=='已跳至 30 秒' and page.evaluate('v.currentTime')==30
        assert '快进 10 秒' in page.locator('[role=status]').inner_text()
        assert send('prev')=='已跳至 20 秒'
        assert send('pause')=='已暂停' and send('play')=='正在播放'
        assert send('like')=='该网站仅支持播放控制'
        assert send('notInterested')=='该网站仅支持播放控制'
        assert send('pause')=='已暂停'
        page.locator('input').focus()
        assert send('next')=='输入中或弹窗未关闭'
        page.locator('input').blur()
        page.evaluate('v.currentTime=4')
        assert send('prev')=='已跳至 0 秒'
        page.evaluate('v.currentTime=56')
        assert send('next')=='已跳至 60 秒'
        page.evaluate("v.removeAttribute('src');v.load()")
        assert '无法调整进度' in send('next')
        print(url,'passed')
    page.goto('https://www.youtube.com/shorts/10')
    page.wait_for_function('v.currentTime===20 && !v.seeking',timeout=3500)
    assert send('probe')=='已连接'
    assert send('next')=='已切换' and page.url.endswith('/shorts/11')
    assert send('prev')=='已切换' and page.url.endswith('/shorts/10')
    assert page.evaluate('v.currentTime')==20
    page.goto('https://www.xiaohongshu.com/explore/abc10')
    page.evaluate('''()=>{
        player.id='noteContainer';
        document.querySelector('#noteContainer').setAttribute('role','dialog');
        window.go=n=>history.pushState({},'', '/explore/abc'+(clip+=n));
        for(const [id,side] of [['down','right'],['up','left']]){
            const el=document.querySelector('#navigation-button-'+id);
            el.className='arrow-controller '+side;
            el.firstChild.className='btn-wrapper';
        }
    }''')
    assert send('probe')=='已连接'
    assert send('next')=='已切换' and page.url.endswith('/abc11')
    assert send('prev')=='已切换' and page.url.endswith('/abc10')
    page.evaluate("v.replaceWith(document.createElement('img'));document.body.appendChild(document.createElement('video'))")
    assert '图文笔记不执行手势' in send('next') and page.url.endswith('/abc10')
    print('Xiaohongshu navigation and photo-only guard passed')
    page.goto('https://www.xiaohongshu.com/explore/note10')
    page.evaluate("player.id='noteContainer'")
    assert '上下篇按钮' in send('next')
    assert page.url.endswith('/note10')
    page.goto('https://www.youtube.com/')
    assert send('probe')=='请打开支持的视频播放页'
    print('Shorts and unsupported pages passed')
    page.goto('https://www.bilibili.com/video/BV123')
    toggle="""async()=>{const [tab]=await chrome.tabs.query({url:chrome.runtime.getManifest().host_permissions,active:true});
      await serial(()=>toggleQuick(tab));return current()}"""
    run=sw.evaluate(toggle)
    assert run['site']['seek'] and not run['social'] and not run['allowOK']
    with b.expect_page() as event:
        sw.evaluate('openPanel()')
    panel=event.value
    panel.wait_for_selector('#screenLabel:text("实时预览")',timeout=10000)
    assert panel.locator('#quickSocial').is_hidden()
    assert panel.locator('#quickOK').is_hidden()
    assert '哔哩哔哩' in panel.locator('#mode').inner_text()
    assert '10 秒' in panel.locator('#target').inner_text()
    panel.select_option('#switchAxis','vertical')
    assert '左右' in panel.locator('#fingerParams').inner_text()
    assert '长视频' in panel.locator('#axisHint').inner_text()
    panel.wait_for_timeout(300)
    assert sw.evaluate("async()=> (await camera(await current(),'state')).switchAxis")=='horizontal'
    assert not sw.evaluate(toggle)
    print('Bilibili background capture and linked panel passed')
    panel.wait_for_selector('#camera:text("开启摄像头")',timeout=5000)
    panel.select_option('#controlMode','nod')
    panel.click('#camera')
    panel.wait_for_selector('#screenLabel:text("本地识别")',timeout=15000)
    panel.click('#connect')
    panel.wait_for_selector('#confirm[open]',timeout=5000)
    panel.click('#confirm .primary')
    panel.wait_for_selector('#target:text("仅点头 · 快进 10 秒")',timeout=4000)
    assert panel.locator('#checks').is_hidden()
    assert page.evaluate('v.currentTime')==20
    # Replay one nod, with a conflicting hand signal, through the linked camera panel.
    panel.evaluate('''async()=>{
      const {Fusion}=await import('./engine.mjs');
      const update=Fusion.prototype.update;
      window.nodStart=performance.now();
      Fusion.prototype.update=function(frame,t,...rest){
        const pitch=Math.max(0,5.4-Math.abs(t-window.nodStart-1100)*.014);
        return update.call(this,{head:{pitch,yaw:0},hand:{label:'Open_Palm',score:.99,x:.5}},t,...rest);
      };
    }''')
    page.wait_for_function('v.currentTime===30',timeout=5000)
    panel.wait_for_selector('.event:has-text("点头"):has-text("快进 10 秒")',timeout=3000)
    panel.wait_for_timeout(1300)
    assert page.evaluate('v.currentTime')==30 and panel.locator('.event').count()==1
    panel.click('#camera')
    print('One nod on a long video moved playback from 20 to 30 seconds')
    page.goto('https://www.youtube.com/shorts/10')
    page.wait_for_function('v.currentTime===20 && !v.seeking',timeout=3500)
    panel.click('#camera')
    panel.wait_for_selector('#screenLabel:text("本地识别")',timeout=10000)
    panel.click('#connect')
    panel.wait_for_selector('#confirm[open]',timeout=5000)
    panel.click('#confirm .primary')
    panel.wait_for_selector('#target:text("仅点头 · 下一条")',timeout=4000)
    panel.evaluate('window.nodStart=performance.now()')
    page.wait_for_url('**/shorts/11',timeout=5500)
    panel.wait_for_selector('.event:has-text("点头"):has-text("下一条")',timeout=4000)
    assert page.evaluate('v.currentTime')==20 and panel.locator('.event').count()==2
    print('One nod on Shorts moved to the next clip without seeking')
    b.close()
