"""Run against a fresh isolated Chromium profile. All Douyin traffic is fulfilled locally."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from tempfile import TemporaryDirectory
import base64

root=Path(__file__).resolve().parents[1]
ext=root/'extension'
cache=root/'.cache'
cache.mkdir(exist_ok=True)
def image(name):
    return 'data:image/jpeg;base64,'+base64.b64encode((root/'samples'/name).read_bytes()).decode()
with TemporaryDirectory() as profile,sync_playwright() as p:
    b=p.chromium.launch_persistent_context(profile,channel='chromium',headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
    sw=b.service_workers[0] if b.service_workers else b.wait_for_event('serviceworker')
    page=b.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('console',lambda e:print(e.text[:350]) if e.type=='error' and 'TensorFlow Lite' not in e.text else None)
    page.set_viewport_size({'width':470,'height':820})
    page.goto(sw.url.rsplit('/',1)[0]+'/index.html')
    page.wait_for_selector('#hand')
    page.wait_for_selector('#overlayMode')
    page.screenshot(path=cache/'panel.png',full_page=True)
    assert page.locator('#face,#head,#smileLevel,#nodLevel,#calibrate,[data-use]').count()==0
    assert '120 ms' in page.locator('#fingerParams').inner_text()
    assert page.input_value('#switchAxis')=='horizontal'
    page.select_option('#fingerLevel','light')
    page.evaluate("localStorage.setItem('vf-settings',JSON.stringify({enabled:{face:true,head:true,hand:false}}))")
    page.reload()
    page.wait_for_selector('#fingerParams:text("100 ms")')
    page.select_option('#fingerLevel','sensitive')
    page.click('#demo')
    page.wait_for_selector('.event',timeout=15000)
    print(page.locator('#events').inner_text())
    with page.expect_download() as csv:
        page.click('#export')
    assert '食指向右' in csv.value.path().read_text(encoding='utf-8')
    page.click('#camera')
    for photo,name in [('portrait.jpg','未发现静态指令'),('thumb_up.jpg','竖起拇指')]:
        page.set_input_files('#upload',root/'samples'/photo)
        page.wait_for_selector(f'#decision:text("{name}")',timeout=15000)
        page.click('#camera')
    result=page.evaluate("""async images=>{
        const {loadModels}=await import('./vision.mjs');
        const m=await loadModels(), out=[];
        for(const src of images){
           const img=new Image();img.src=src;await img.decode();
           const hands=m.detect(img,performance.now(),{hand:true});
           if(hands.head || hands.face)throw Error('Attention ran in hand-only mode');
           const nod=m.detect(img,performance.now(),{attention:false,hand:true,nodOnly:true});
           if(nod.face || nod.hand || nod.points || (!out.length && !nod.head))throw Error('Nod tracking was not isolated');
           const r=m.detect(img,performance.now(),{attention:true,hand:true});
           out.push([!!r.head,r.points?.length,r.hand,r.head,r.face?.mouthSmileLeft]);
        }
        m.close();return out;
    }""",[image('portrait.jpg'),image('thumb_up.jpg')])
    print('INFERENCE',result,flush=True)
    assert result[0][0] and result[0][4] is None and result[1][1]==21 and result[1][2]['label']=='Thumb_Up'
    assert result[1][2]['depth'] and not result[1][2]['pointing']
    down=page.evaluate("""async src=>{
      const {loadModels}=await import('./vision.mjs');
      const img=new Image();img.src=src;await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d');ctx.translate(c.width,c.height);ctx.rotate(Math.PI);ctx.drawImage(img,0,0);
      const m=await loadModels();
      try{return m.detect(c,performance.now(),{hand:true}).hand}finally{m.close()}
    }""",image('thumb_up.jpg'))
    print('thumb down sample',down)
    assert down['label']=='Thumb_Down' and down['score']>=.65
    # Exercise the actual import pipeline with a short static test fixture.
    clip=page.evaluate("""async src=>{
       const img=new Image();img.src=src;await img.decode();
       const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
       const stream=c.captureStream(15), rec=new MediaRecorder(stream,{mimeType:'video/webm'});
       const chunks=[];rec.ondataavailable=e=>chunks.push(e.data);
       const done=new Promise(res=>rec.onstop=res);rec.start();
       for(let i=0;i<37;i++){
         c.getContext('2d').drawImage(img,0,0);
         await new Promise(res=>setTimeout(res,65));
       }
       rec.stop();await done;stream.getTracks().forEach(t=>t.stop());
       const f=new FileReader();const read=new Promise(res=>f.onload=()=>res(f.result));
       f.readAsDataURL(new Blob(chunks));return await read;
    }""",image('thumb_up.jpg'))
    page.set_input_files('#upload',dict(name='fixture.webm',mimeType='video/webm',buffer=base64.b64decode(clip.split(',')[1])))
    page.wait_for_selector('#hint:text("视频识别已结束")',timeout=9000)
    assert page.locator('.event').count()==2
    page.click('#camera')
    page.wait_for_selector('#screenLabel:text("本地识别")',timeout=10000)
    page.wait_for_timeout(1100)
    print('camera',page.locator('#fps').inner_text(),page.locator('#hint').inner_text())
    assert page.locator('#connect').is_enabled()
    b.route('https://www.douyin.com/**',lambda route:route.fulfill(content_type='text/html; charset=utf-8',body="""
        <div data-e2e="feed-active-video" data-aweme-id="103"><video></video>
        <button aria-pressed="false" data-e2e="feed-like-icon" onclick="this.setAttribute('aria-pressed','true');window.likes++">点赞</button>
        <button data-e2e="feed-collect-icon" onclick="window.saves++">收藏</button></div>
        <button data-e2e="video-switch-next-arrow" onclick="window.next++">下一个</button>
        <button aria-label="上一条" onclick="window.prev++;document.querySelector('video').parentElement.dataset.awemeId--;">上一条</button>
        <div id="editor" contenteditable>评论</div>
        <script>window.likes=0;window.saves=0;window.next=0;window.prev=0;</script>"""))
    feed=b.new_page()
    # This fixture uses the Mac wheel fallback. Windows has its own test.
    cdp=b.new_cdp_session(feed)
    cdp.send('Emulation.setUserAgentOverride',{'platform':'MacIntel','userAgent':feed.evaluate('navigator.userAgent')})
    feed.goto('https://www.douyin.com/')
    page.click('#connect')
    page.wait_for_selector('#confirm[open]',timeout=3000)
    assert page.is_checked('#allowOK') and not page.is_checked('#social')
    page.click('#confirm .primary')
    page.wait_for_selector('#mode:text("已连接抖音")',timeout=3000)
    page.wait_for_selector('#decision:text("可以操作")',timeout=6000)
    assert page.locator('#permissions').inner_text()=='点赞收藏未开启'
    assert page.locator('#okPermission').inner_text()=='不感兴趣已开启'
    page.select_option('#fingerLevel','light')
    assert page.locator('#mode').inner_text()=='控制已暂停'
    page.select_option('#fingerLevel','sensitive')
    page.click('#lock')
    page.wait_for_selector('#decision:text("可以操作")',timeout=6000)
    page.click('#lock')
    assert page.locator('#mode').inner_text()=='控制已暂停'
    page.click('#lock')
    page.wait_for_selector('#decision:text("可以操作")',timeout=6000)
    status=page.evaluate("""async ()=>{
      const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
      const log=[];
      for(const action of ['probe','like','like','save','next','pause'])
        log.push(await chrome.tabs.sendMessage(tab.id,{type:'visionflow',action}));
      return log;
    }""")
    print(status)
    assert status==['已连接','页面已确认','已操作，跳过重复指令','按钮状态未知，未执行','已发送，未确认切换','已暂停']
    command="""async action=>{
      const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
      return chrome.tabs.sendMessage(tab.id,{type:'visionflow',action});
    }"""
    previous=page.evaluate(command,'prev')
    print(previous,feed.evaluate('window.prev'))
    assert previous=='视频已变更，缺少上一条记录'
    assert '上一条' in feed.locator('[role=status]').inner_text()
    page.click('#tryPrev')
    page.wait_for_selector('.event:has-text("手动测试")',timeout=3000)
    feed.wait_for_function('window.prev===2')
    feed.wait_for_function("document.querySelector('video').parentElement.dataset.awemeId==='101'")
    page.click('#permissions')
    page.check('#social')
    page.uncheck('#allowOK')
    page.click('#confirm .primary')
    page.wait_for_selector('#permissions:text("点赞收藏已开启")')
    assert page.evaluate("async()=> (await chrome.storage.local.get('okEnabled')).okEnabled") is False
    page.wait_for_selector('#decision:text("可以操作")')
    page.screenshot(path=cache/'live.png',full_page=True)
    # Replay deterministic recognition signals through the real controller and message channel.
    feed.evaluate('''()=>{
      const b=document.querySelector('[data-e2e="feed-like-icon"]');
      b.removeAttribute('aria-pressed');b.dataset.liked='false';
      b.onclick=()=>{b.dataset.liked='true';window.likes++};
    }''')
    feed.evaluate('''()=>{
      document.querySelector('[data-e2e="video-switch-next-arrow"]').hidden=true;
      document.addEventListener('wheel',e=>{
        if(e.deltaY>0){window.next++;document.querySelector('video').parentElement.dataset.awemeId++}
      });
    }''')
    awaitable='''async ()=>{
      const {Fusion,indexTip}=await import('./engine.mjs');
      const points=Array.from({length:21},()=>({x:.5,y:.6}));
      points[0].y=.8;points[6]={x:.45,y:.52};points[8]={x:.39,y:.42};
      const right={x:.5,y:.6,...indexTip(points,'None',.95)};
      const original=Fusion.prototype.update;
      const begin=performance.now();
      Fusion.prototype.update=function(frame,t,...rest){
        const elapsed=t-begin;
        const signal=elapsed<1600?{hand:{label:'Thumb_Up',score:.97,x:.5}}:
          elapsed<3200?{}:{hand:right};
        let followUp;
        if(window.pointStart){
          const dt=t-window.pointStart;
          const pts=Array.from({length:21},()=>({x:.5,y:.6}));
          pts[0].y=.8;
          if(dt<1200){
            // An upright finger moving across the frame must not navigate.
            const x=.5+.18*Math.sin(dt/130);
            for(const p of pts)p.x=x;
            pts[6].y=.49;pts[8].y=.36;
          }else{
            pts[6]={x:.55,y:.68};pts[8]={x:.61,y:.78};
          }
          followUp={hand:{x:pts[9].x,y:.6,...indexTip(pts,'None',.9)}};
        }
        return original.call(this,{head:{pitch:0,yaw:0},...(window.replayHandFrame||followUp||signal)},t,...rest);
      };
    }'''
    page.evaluate(awaitable)
    feed.wait_for_function('window.likes===2',timeout=5000)
    feed.wait_for_function('window.next===2',timeout=6000)
    page.wait_for_selector('.event:has-text("食指向右"):has-text("已切换")',timeout=3000)
    assert '食指向右' in page.locator('#events').inner_text()
    assert '竖起拇指' in page.locator('#events').inner_text()
    assert feed.locator('video').evaluate('v=>v.parentElement.dataset.awemeId')=='102'
    page.evaluate('window.pointStart=performance.now()')
    page.wait_for_timeout(1100)
    assert feed.evaluate('[window.prev,window.next]')==[2,2]
    page.wait_for_selector('.event:has-text("食指向左"):has-text("已回到上一条")',timeout=5000)
    assert feed.evaluate('window.prev')==3
    assert feed.locator('video').evaluate('v=>v.parentElement.dataset.awemeId')=='101'
    feed.evaluate("""()=>{
      const star=document.querySelector('[data-e2e="feed-collect-icon"]');
      star.innerHTML='<svg width="32" height="32"><polygon points="16,1 20,11 31,12 23,20 25,30 16,25 7,30 9,20 1,12 12,11" fill="white"/></svg>';
      star.onclick=()=>{window.saves++;star.querySelector('polygon').style.fill='#ffce00'};
    }""")
    page.evaluate("""async ()=>{
      const {indexTip}=await import('./engine.mjs');
      const points=Array.from({length:21},()=>({x:.5,y:.6}));
      points[0].y=.85;points[5].x=.45;points[17].x=.62;
      points[6]={x:.45,y:.45};points[10]={x:.51,y:.45};
      points[8]={x:.38,y:.25};points[12]={x:.59,y:.25};
      const hand={...indexTip(points,'None',.9),label:'None',x:.5,y:.6};
      window.replayHandFrame={hand};
    }""")
    page.wait_for_selector('.event:has-text("比 V"):has-text("页面已确认")',timeout=6500)
    assert feed.evaluate('window.saves')==1
    feed.evaluate("""()=>{
      const heart=document.querySelector('[data-e2e="feed-like-icon"]');
      const star=document.querySelector('[data-e2e="feed-collect-icon"]');
      heart.onclick=()=>{window.likes++;heart.dataset.liked='false'};
      star.onclick=()=>{window.saves++;star.querySelector('polygon').style.fill='white'};
    }""")
    page.evaluate("hand=>{window.replayHandFrame={hand}}",down)
    page.wait_for_selector('.event:has-text("拇指朝下"):has-text("点赞已取消 · 收藏已取消")',timeout=6000)
    assert page.evaluate(command,'clearSocial')=='未点赞 · 未收藏'
    feed.evaluate("""()=>{
      window.feedbackClicks=0;
      const player=document.querySelector('video').parentElement;
      player.insertAdjacentHTML('beforeend','<button data-e2e="video-player-more">更多</button>');
      const more=player.lastChild;
      more.onclick=()=>{
        const menu=document.createElement('div');
        menu.setAttribute('role','menu');
        menu.innerHTML='<button>举报</button><button>对作者不感兴趣</button><button><span>不感兴趣</span><kbd>R</kbd></button>';
        menu.onclick=e=>{window.feedbackClicks+=e.target.closest('button')===menu.lastChild?1:100;menu.remove()};
        document.body.append(menu);
      };
    }""")
    page.evaluate("""async ()=>{
      const {indexTip}=await import('./engine.mjs');
      const points=[[50,88],[42,78],[32,70],[25,62],[21,50],[41,59],[34,43],[25,42],[22,49],
        [50,56],[50,39],[50,27],[50,15],[59,58],[61,41],[63,31],[65,22],[67,63],[72,51],[76,44],[80,37]]
        .map(([x,y])=>({x:x/100,y:y/100}));
      const hand={...indexTip(points,'None',.9),label:'None',x:.5,y:.56};
      window.replayHandFrame=window.okFrame={points,hand};
    }""")
    page.wait_for_selector('.event:has-text("OK 手势"):has-text("未授权")',timeout=6000)
    assert feed.evaluate('window.feedbackClicks')==0
    page.evaluate("window.replayHandFrame={}")
    page.click('#okPermission')
    assert not page.is_checked('#allowOK')
    page.uncheck('#social')
    page.check('#allowOK')
    page.click('#confirm .primary')
    page.wait_for_selector('#decision:text("可以操作")')
    page.evaluate("window.replayHandFrame=window.okFrame")
    page.wait_for_selector('.event:has-text("OK 手势"):has-text("已点击")',timeout=6000)
    page.wait_for_timeout(1500)
    assert feed.evaluate('window.feedbackClicks')==1
    page.evaluate("window.replayHandFrame={}")
    feed.evaluate("""()=>{
      const more=document.querySelector('[data-e2e="video-player-more"]');
      more.onmouseover=()=>{more.parentElement.dataset.awemeId++;more.click()};
    }""")
    assert '未执行' in page.evaluate(command,'notInterested')
    assert feed.evaluate('window.feedbackClicks')==1
    feed.evaluate("""()=>{
      const more=document.querySelector('[data-e2e="video-player-more"]');
      more.onmouseover=more.onclick=null;
      more.removeAttribute('data-e2e');
      more.parentElement.insertAdjacentHTML('beforeend','<div data-e2e="feed-desc">不感兴趣</div>');
      more.onmouseover=()=>{
        const menu=document.createElement('div');
        menu.innerHTML='<div>举报</div><div><span>不感兴趣</span></div>';
        menu.onclick=e=>{window.feedbackClicks+=e.target.tagName==='SPAN'?1:100;menu.remove()};
        document.body.append(menu);
      };
    }""")
    assert '已点击' in page.evaluate(command,'notInterested')
    assert feed.evaluate('window.feedbackClicks')==2
    # The live recommendation feed uses an unlabelled div and a nested menu.
    feed.evaluate("""()=>{
      const root=document.querySelector('video').parentElement;
      root.insertAdjacentHTML('beforeend','<div data-e2e="video-play-more"><svg width="40" height="40"></svg></div>');
      const more=root.lastChild;
      more.onclick=()=>{
        more.onclick=null;
        more.insertAdjacentHTML('beforeend','<div><div><div>推荐</div><div data-e2e="video-player-no-like"><div>不感兴趣</div></div><div>举报</div></div></div>');
        more.lastChild.onclick=e=>{
          window.feedbackClicks+=e.target.dataset.e2e==='video-player-no-like'?1:100;
          root.dataset.awemeId++;
          more.remove();
        };
      };
    }""")
    assert page.evaluate(command,'notInterested')=='已点击，视频已切换'
    assert feed.evaluate('window.feedbackClicks')==3
    feed.evaluate("""()=>{
      const root=document.querySelector('video').parentElement;
      root.insertAdjacentHTML('beforeend','<button disabled>不感兴趣</button><button>不感兴趣</button>');
      root.onclick=()=>window.feedbackClicks+=100;
    }""")
    assert '未执行' in page.evaluate(command,'notInterested')
    assert feed.evaluate('window.feedbackClicks')==3
    feed.locator('#editor').focus()
    assert page.evaluate(command,'next')=='输入中或弹窗未关闭'
    feed.locator('#editor').evaluate('el=>el.blur()')
    feed.evaluate("document.body.appendChild(document.createElement('dialog')).showModal()")
    assert page.evaluate(command,'next')=='输入中或弹窗未关闭'
    assert page.evaluate(command,'clearSocial')=='输入中或弹窗未关闭'
    assert page.evaluate(command,'notInterested')=='输入中或弹窗未关闭'
    assert feed.evaluate('[window.likes,window.saves,window.next,window.prev]')==[3,2,2,3]
    assert page.locator('#mode').inner_text()=='已连接抖音'
    page.click('#camera')
    assert not page.locator('#lock').is_visible()
    page.select_option('#switchAxis','vertical')
    page.locator('#pointCooldown').fill('0')
    page.locator('#gestureCooldown').fill('1550')
    page.locator('#duration').fill('1050')
    page.select_option('#backend','CPU')
    page.uncheck('#autoPause')
    page.select_option('#fingerLevel','standard')
    page.evaluate("localStorage.setItem('vf-cameraId','missing-id')")
    page.reload()
    page.wait_for_selector('#axisHint:text("↑ 上一条")')
    assert page.input_value('#switchAxis')=='vertical'
    assert page.input_value('#pointCooldown')=='0' and page.input_value('#gestureCooldown')=='1550'
    assert page.locator('#pointMs').inner_text()=='0 ms' and page.locator('#gestureMs').inner_text()=='1550 ms'
    assert page.input_value('#duration')=='1050' and page.input_value('#backend')=='CPU'
    assert not page.is_checked('#autoPause')
    page.click('#resetSettings')
    page.click('#resetDialog [value=cancel]')
    assert page.input_value('#gestureCooldown')=='1550' and page.input_value('#switchAxis')=='vertical'
    page.click('#guide')
    mapping=page.locator('#mapping').inner_text()
    assert 'OK 手势' in mapping and '不感兴趣' in mapping
    assert '食指向下' in mapping and '食指向上' in mapping and '食指向左' not in mapping
    page.click('#help button')
    page.click('#demo')
    page.wait_for_selector('.event:has-text("食指向下"):has-text("下一条")',timeout=5000)
    page.wait_for_selector('.event:has-text("食指向上"):has-text("上一条")',timeout=7000)
    page.click('#camera')
    page.click('#resetSettings')
    page.click('#resetDialog [value=reset]')
    page.wait_for_selector('#hint:text("已恢复默认设置")')
    assert page.locator('.event').count()>=2
    for attempt in range(2):
        if attempt:page.reload()
        page.wait_for_selector('#fingerParams:text("120 ms")')
        for key,value in [('duration','850'),('pointCooldown','400'),('gestureCooldown','1000'),
                          ('backend','auto'),('fingerLevel','sensitive'),('switchAxis','horizontal')]:
            assert page.input_value('#'+key)==value,key
        assert page.is_checked('#autoPause')
        assert page.evaluate("localStorage.getItem('vf-cameraId')")==None
    page.select_option('#controlMode','nod')
    page.reload()
    page.wait_for_selector('#nodStatus')
    assert page.input_value('#controlMode')=='nod'
    assert page.locator('#hand').is_hidden() and page.locator('#autoPause').is_hidden()
    page.screenshot(path=cache/'nod-panel.png',full_page=True)
    page.click('#guide')
    assert page.locator('#mapping div').count()==1 and '点头' in page.locator('#mapping').inner_text()
    page.click('#help button')
    page.click('#demo')
    page.wait_for_selector('.event:has-text("点头"):has-text("下一条")',timeout=5000)
    page.click('#camera')
    page.select_option('#controlMode','hand')
    page.goto((root/'VisionFlow.html').as_uri())
    page.wait_for_selector('#hand')
    assert page.locator('#connect').inner_text()=='连接说明'
    page.select_option('#backend','CPU')
    page.set_input_files('#upload',root/'samples'/'thumb_up.jpg')
    page.wait_for_selector('#decision:text("竖起拇指")',timeout=15000)
    page.click('#camera')
    page.set_viewport_size({'width':1180,'height':780})
    page.screenshot(path=cache/'wide.png',full_page=True)
    assert not errors,errors
    print('Browser checks passed, including offline preview')
    b.close()
