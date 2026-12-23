"""Test the real offscreen document with a fake camera and a local feed."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import time
ext=Path(__file__).resolve().parents[1]/'extension'
with TemporaryDirectory() as profile,sync_playwright() as p:
    b=p.chromium.launch_persistent_context(profile,channel='chromium',headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
    sw=b.service_workers[0] if b.service_workers else b.wait_for_event('serviceworker')
    b.on('console',lambda msg:print(msg.type,msg.text[:180]) if msg.type=='error' else None)
    b.route('https://www.douyin.com/**',lambda route:route.fulfill(content_type='text/html; charset=utf-8',body="""
    <div data-e2e="feed-active-video"><video></video>
    <button data-e2e="feed-like-icon" onclick="window.likes++;this.querySelector('path').style.fill='rgb(255, 43, 88)'"><svg width="40" height="40"><path fill="white" d="M2 2H32V32H2Z"/></svg></button>
    <button aria-label="打开收藏夹" onclick="window.saves+=100">收藏夹</button>
    <button id="star" onclick="window.saves++;setTimeout(()=>this.querySelector('path').style.fill='#ffba01',620)">
      <span data-e2e="feed-collect-icon"><svg aria-hidden="true" width="40" height="40"><path fill="white" d="M20 1 25 13 38 15 28 24 31 37 20 30 9 37 12 24 2 15 15 13Z"/></svg></span>
    </button></div>
    <script>window.likes=0;window.saves=0;window.pauses=0;
    const v=document.querySelector('video'),c=document.createElement('canvas');
    v.onpause=()=>window.pauses++;v.muted=true;v.srcObject=c.captureStream(10);
    setInterval(()=>c.getContext('2d').fillRect(0,0,10,10),100);v.play();</script>"""))
    page=b.new_page()
    page.goto('https://www.douyin.com/')
    toggle="""async()=>{const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
      await serial(()=>toggleQuick(tab));return [await current(),await chrome.action.getBadgeText({})]}"""
    status="""async()=>{const run=await current();return run?camera(run,'state'):null}"""
    # An interrupted settings write must not prevent offscreen initialization.
    setup=b.new_page()
    setup.goto(sw.url.rsplit('/',1)[0]+'/index.html')
    setup.evaluate("localStorage.setItem('vf-settings','{')")
    setup.close()
    page.bring_to_front()
    print('start',sw.evaluate(toggle),flush=True)
    print('pages',[i.url for i in b.pages],flush=True)
    assert sw.evaluate('hasCamera()')
    for i in range(45):
        state=sw.evaluate(status)
        if state['frames']>=3:break
        time.sleep(.2)
    print('camera',state,flush=True)
    assert state['frames']>=3 and not state['social'] and state['allowOK']
    assert state['hold']==850 and state['pointCooldown']==400 and state['gestureCooldown']==1000
    assert page.evaluate("!document.querySelector('video').paused")
    try:page.wait_for_function('window.pauses===1',timeout=14500)
    except Exception:
        print('diagnostic',sw.evaluate(status),page.locator('body').inner_text())
        raise
    print('absence paused once',sw.evaluate(status),flush=True)
    strip=page.locator('[aria-label="视动后台控制"]').bounding_box()
    with b.expect_page(timeout=5500) as new:
        page.mouse.click(strip['x']+84,strip['y']+strip['height']/2)
    panel=new.value
    panel.on('pageerror',lambda e:print('panel error',e))
    panel.wait_for_selector('#screenLabel:text("实时预览")',timeout=8500)
    assert panel.locator('#cameraDevice').is_disabled()
    assert 'fake' in panel.locator('#cameraDevice option:checked').inner_text().lower()
    assert panel.evaluate("async()=> (await chrome.windows.getCurrent()).type")=='popup'
    assert sw.evaluate(status)['previewing']
    panel.set_viewport_size({'width':470,'height':820})
    panel.screenshot(path=ext.parent/'.cache'/'mirror.png',full_page=True)
    assert panel.locator('#face,#head,#calibrate,#smileLevel,#nodLevel,[data-use]').count()==0
    # Changing video overlays must not pause the camera or alter playback controls.
    bar=page.locator('[aria-label="视动后台控制"]')
    toast=page.locator('[role=status]')
    overlay_cmd="async msg=>message((await current()).tabId,msg)"
    assert panel.input_value('#overlayMode')=='all'
    sw.evaluate(overlay_cmd,dict(action='quick',status='hand',cue='手势测试'))
    assert bar.get_attribute('aria-description')=='手势测试'
    sw.evaluate(overlay_cmd,dict(action='quick',status='denied',deniedAction='save'))
    assert toast.is_visible()
    panel.select_option('#overlayMode','controls')
    toast.wait_for(state='detached',timeout=1000)
    assert bar.is_visible() and not bar.get_attribute('aria-description')
    sw.evaluate(overlay_cmd,dict(action='quick',status='hand',cue='移动中'))
    sw.evaluate(overlay_cmd,dict(action='quick',status='denied',deniedAction='like'))
    assert not bar.get_attribute('aria-description') and not toast.count()
    panel.select_option('#overlayMode','hidden')
    bar.wait_for(state='detached',timeout=1500)
    page.evaluate("document.dispatchEvent(new Event('fullscreenchange'))")
    assert sw.evaluate(overlay_cmd,dict(action='play'))=='正在播放'
    assert not page.evaluate("document.querySelector('video').paused")
    assert not bar.count() and not toast.count()
    assert sw.evaluate(status)['switchAxis']=='horizontal'
    panel.select_option('#switchAxis','vertical')
    assert '↓ 下一条' in panel.locator('#axisHint').inner_text()
    assert not sw.evaluate(status)['playbackAssist']
    panel.check('#playbackAssist')
    panel.uncheck('#autoPause')
    panel.select_option('#fingerLevel','light')
    panel.locator('#pointCooldown').fill('200')
    panel.locator('#gestureCooldown').fill('0')
    panel.locator('#duration').fill('1050')
    for _ in range(25):
        if sw.evaluate(status)['hold']==1050:break
        time.sleep(.1)
    assert sw.evaluate(status)['hold']==1050
    assert sw.evaluate(status)['playbackAssist']
    assert not sw.evaluate(status)['autoPause']
    assert sw.evaluate(status)['fingerLevel']=='light'
    assert sw.evaluate(status)['allowOK']
    panel.click('#quickOK')
    panel.wait_for_selector('#quickOK:text("开启不感兴趣")')
    assert not sw.evaluate(status)['allowOK']
    assert sw.evaluate("async()=> (await chrome.storage.local.get('okEnabled')).okEnabled") is False
    panel.click('#quickOK')
    panel.wait_for_selector('#quickOK:text("关闭不感兴趣")')
    assert sw.evaluate(status)['allowOK'] and not sw.evaluate(status)['social']
    panel.click('#quickSocial')
    panel.wait_for_selector('#quickSocial:text("关闭点赞收藏")',timeout=3500)
    sw.evaluate('openPanel()')
    assert len([p for p in b.pages if p.url.endswith('/index.html')])==1
    frames=sw.evaluate(status)['frames']
    with panel.expect_event('close',timeout=3500):
        panel.click('#connect')
    for _ in range(25):
        record=sw.evaluate(status)
        if not record['previewing'] and record['frames']>frames:break
        time.sleep(.1)
    assert not record['previewing'] and record['frames']>frames
    assert record['switchAxis']=='vertical'
    assert record['pointCooldown']==200 and record['gestureCooldown']==0
    print('popup closed, camera still active',record,flush=True)
    for _ in range(30):
        if sw.evaluate(status)['social']:break
        time.sleep(.1)
    assert sw.evaluate(status)['social']
    with b.expect_page() as again:
        sw.evaluate('openPanel()')
    reopened=again.value
    reopened.wait_for_selector('#screenLabel:text("实时预览")',timeout=8500)
    assert reopened.input_value('#gestureCooldown')=='0'
    assert reopened.input_value('#overlayMode')=='hidden'
    assert not bar.count() and not toast.count()
    reopened.select_option('#overlayMode','all')
    bar.wait_for(state='visible',timeout=2000)
    assert sw.evaluate(overlay_cmd,dict(action='pause'))=='已暂停'
    assert toast.is_visible()
    reopened.select_option('#overlayMode','hidden')
    bar.wait_for(state='detached',timeout=1500)
    assert reopened.is_checked('#playbackAssist')
    reopened.click('#quickOK')
    reopened.wait_for_selector('#quickOK:text("开启不感兴趣")')
    reopened.select_option('#controlMode','nod')
    for _ in range(30):
        if sw.evaluate("async()=> (await current()).nodOnly"):break
        time.sleep(.1)
    assert sw.evaluate("async()=> (await current()).nodOnly")
    assert sw.evaluate(status)['controlMode']=='nod' and not sw.evaluate(status)['social']
    assert reopened.locator('#quickSocial').is_hidden() and reopened.locator('#autoPause').is_hidden()
    assert reopened.locator('#quickOK').is_hidden() and not sw.evaluate(status)['allowOK']
    assert reopened.locator('#nodStatus').is_visible()
    reopened.click('#resetSettings')
    reopened.click('#resetDialog [value=reset]')
    reopened.wait_for_selector('#hint:text("已恢复默认设置")')
    for _ in range(30):
        reset=sw.evaluate(status)
        if reset['hold']==850 and not reset['social'] and reset['allowOK'] and reset['switchAxis']=='horizontal':break
        time.sleep(.1)
    assert not reset['playbackAssist'] and not reopened.is_checked('#playbackAssist')
    assert reset['controlMode']=='hand' and reopened.input_value('#controlMode')=='hand'
    assert reset['pointCooldown']==400 and reset['gestureCooldown']==1000
    assert reset['autoPause'] and reset['hold']==850 and not reset['social'] and reset['allowOK']
    assert reset['fingerLevel']=='sensitive' and reset['switchAxis']=='horizontal'
    assert reset['frames']>record['frames']
    bar.wait_for(state='visible',timeout=2000)
    assert reopened.input_value('#overlayMode')=='all'
    reopened.click('#quickOK')
    reopened.wait_for_selector('#quickOK:text("开启不感兴趣")')
    reopened.close()
    assert sw.evaluate(toggle)==[None,'']
    assert not sw.evaluate('hasCamera()')
    # A manual opt-out survives a new offscreen document and a new session.
    run,badge=sw.evaluate(toggle)
    assert badge=='ON' and not run['allowOK'] and not sw.evaluate(status)['allowOK']
    assert sw.evaluate(toggle)==[None,'']
    # Start from the toolbar with only the saved mode and no open panel.
    setup=b.new_page()
    setup.goto(sw.url.rsplit('/',1)[0]+'/index.html')
    setup.select_option('#controlMode','nod')
    setup.close()
    page.bring_to_front()
    page.evaluate("document.querySelector('video').play()")
    run,badge=sw.evaluate(toggle)
    assert badge=='ON' and run['nodOnly'] and not run['social'] and not run['allowOK']
    state=sw.evaluate(status)
    assert state['controlMode']=='nod' and not state['previewing']
    page.wait_for_timeout(11000)
    assert sw.evaluate(status)['frames']>state['frames']
    assert page.evaluate("!document.querySelector('video').paused")
    assert sw.evaluate(toggle)==[None,'']
    setup=b.new_page()
    setup.goto(sw.url.rsplit('/',1)[0]+'/index.html')
    setup.select_option('#controlMode','hand')
    setup.close()
    page.bring_to_front()
    print('saved nod mode started without panel and skipped absence pause')
    cmds="""async()=>{const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
    const send=()=>chrome.tabs.sendMessage(tab.id,{type:'visionflow',action:'like'});
    return [await send(),await send()]}"""
    result=sw.evaluate(cmds)
    print('heart',result,flush=True)
    assert result==['页面已确认','已操作，跳过重复指令']
    assert page.evaluate('window.likes')==1
    send="""async msg=>{const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
      return chrome.tabs.sendMessage(tab.id,{type:'visionflow',...msg})}"""
    sw.evaluate(send,dict(action='quick',status='denied',deniedAction='save'))
    assert '视动 · 收藏' in page.locator('[role=status]').inner_text()
    save=dict(action='save')
    assert sw.evaluate(send,save)=='页面已确认'
    assert sw.evaluate(send,save)=='已操作，跳过重复指令'
    page.evaluate("document.querySelector('video').replaceWith(document.createElement('video'))")
    assert sw.evaluate(send,save)=='已操作，跳过重复指令'
    assert page.evaluate('window.saves')==1
    page.evaluate("""()=>{
      const star=document.querySelector('#star');
      star.innerHTML='<span data-e2e="video-player-collect">收藏</span>';
      star.dataset.collected='0';
      star.onclick=()=>{window.saves++;star.dataset.collected='1'};
    }""")
    assert sw.evaluate(send,save)=='页面已确认'
    assert page.evaluate('window.saves')==2
    print('save checks passed')
    clear=dict(action='clearSocial')
    page.evaluate("""()=>{
      const heart=document.querySelector('[data-e2e="feed-like-icon"]'),star=document.querySelector('#star');
      heart.onclick=()=>{
        const icon=heart.querySelector('path');
        icon.style.fill=++window.likes%2?'rgb(255,43,88)':'white';
      };
      star.onclick=()=>{window.saves++;star.dataset.collected=star.dataset.collected==='1'?'0':'1'};
    }""")
    assert sw.evaluate(send,clear)=='点赞已取消 · 收藏已取消'
    assert sw.evaluate(send,clear)=='未点赞 · 未收藏'
    assert page.evaluate('[likes,saves]')==[2,3]
    assert sw.evaluate(send,dict(action='like'))=='页面已确认'
    assert sw.evaluate(send,clear)=='点赞已取消 · 未收藏'
    assert sw.evaluate(send,save)=='页面已确认'
    assert sw.evaluate(send,clear)=='未点赞 · 收藏已取消'
    assert page.evaluate('[likes,saves]')==[4,5]
    page.evaluate("""()=>{
      const heart=document.querySelector('[data-e2e="feed-like-icon"]');
      heart.setAttribute('aria-pressed','true');
      document.querySelector('#star').removeAttribute('data-collected');
    }""")
    assert sw.evaluate(send,clear)=='点赞按钮状态未知 · 收藏按钮状态未知'
    assert page.evaluate('[likes,saves]')==[4,5]
    page.evaluate("""()=>{
      const heart=document.querySelector('[data-e2e="feed-like-icon"]');
      heart.querySelector('path').style.fill='rgb(255,43,88)';
      document.querySelector('#star').dataset.collected='1';
      heart.onclick=()=>document.querySelector('video').replaceWith(document.createElement('video'));
    }""")
    assert '收藏已跳过' in sw.evaluate(send,clear)
    assert page.evaluate('window.saves')==5
    print('combined cancellation checks passed')
    # Simulate a saved camera that has been unplugged. Recover in the
    # foreground picker, select a working device and resume the same feed.
    with b.expect_page() as new:
        sw.evaluate('openPanel()')
    picker=new.value
    picker.wait_for_selector('#cameraDevice option:nth-child(2)',state='attached')
    picker.evaluate("localStorage.setItem('vf-cameraId','unplugged')")
    picker.close()
    with b.expect_page() as new:
        assert sw.evaluate(toggle)==[None,'!']
    retry=new.value
    retry.wait_for_selector('#cameraDevice option:nth-child(2)',state='attached')
    retry.wait_for_function("document.querySelector('#cameraDevice').value==='unplugged'")
    retry.click('#allow')
    retry.wait_for_selector('#allow:enabled')
    assert '未找到' in retry.locator('#hint').inner_text()
    device=retry.select_option('#cameraDevice',index=1)[0]
    assert device and device!='unplugged'
    with retry.expect_event('close',timeout=12000):
        retry.click('#allow')
    assert sw.evaluate('chrome.action.getBadgeText({})')=='ON'
    print('missing camera recovery passed')
    strip=page.locator('[aria-label="视动后台控制"]').bounding_box()
    page.mouse.click(strip['x']+strip['width']-25,strip['y']+strip['height']/2)
    for _ in range(30):
        if not sw.evaluate('hasCamera()'):break
        time.sleep(.1)
    assert not sw.evaluate('hasCamera()')
    assert sw.evaluate(toggle)[1]=='ON'
    session=sw.evaluate('current()')
    moved=sw.evaluate("async()=> (await chrome.windows.create({tabId:(await current()).tabId})).id")
    for _ in range(30):
        if (sw.evaluate('current()') or {}).get('windowId')==moved:break
        time.sleep(.1)
    assert sw.evaluate('current()')==dict(session,windowId=moved)
    before=sw.evaluate(status)['frames']
    for _ in range(30):
        if sw.evaluate(status)['frames']>before:break
        time.sleep(.1)
    assert sw.evaluate(status)['frames']>before
    print('active feed moved to another window')
    sw.evaluate("id=>chrome.tabs.create({windowId:id,active:true,url:'about:blank'})",moved)
    for _ in range(30):
        if not sw.evaluate('hasCamera()'):break
        time.sleep(.1)
    assert not sw.evaluate('hasCamera()')
    page.bring_to_front()
    assert sw.evaluate(toggle)[1]=='ON'
    page.close()
    for i in range(30):
        if not sw.evaluate('hasCamera()'):break
        time.sleep(.1)
    assert not sw.evaluate('hasCamera()')
    print('background checks passed')
    b.close()
