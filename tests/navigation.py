"""Exercise both navigation directions, including inverted site controls."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

ext=Path(__file__).resolve().parents[1]/'extension'
with TemporaryDirectory() as profile,sync_playwright() as p:
    b=p.chromium.launch_persistent_context(profile,channel='chromium',headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    sw=b.service_workers[0] if b.service_workers else b.wait_for_event('serviceworker')
    b.route('https://www.douyin.com/**',lambda route:route.fulfill(content_type='text/html; charset=utf-8',body="""
      <div data-e2e="feed-active-video" data-e2e-vid="801"><video></video></div>
      <button id="down" data-e2e="video-switch-next-arrow" onclick="step(window.reverseNext?-1:1)">下一条</button>
      <button id="up" data-e2e="video-switch-pre-arrow" onclick="step(window.wrong?1:-1)" hidden>上一条</button>
      <script>
        const clip=document.querySelector('video').parentElement;
        window.events=[];
        function step(delta){
          clip.dataset.e2eVid=Number(clip.dataset.e2eVid)+delta;
          events.push(clip.dataset.e2eVid);
        }
        // Simulate a site where even an upward synthetic wheel advances.
        document.addEventListener('wheel',()=>step(window.reverseWheel?-1:1));
        document.addEventListener('keydown',e=>{
          if(e.key==='ArrowUp' && !window.ignoreKey)step(-1);
          if(e.key==='ArrowDown' && !window.ignoreKey)step(1);
        });
      </script>"""))
    feed=b.new_page()
    # Exercise the original Mac strategy even if the runner is on Windows.
    cdp=b.new_cdp_session(feed)
    cdp.send('Emulation.setUserAgentOverride',{'platform':'MacIntel','userAgent':feed.evaluate('navigator.userAgent')})
    feed.goto('https://www.douyin.com/')
    def send(action):
        return sw.evaluate("""async action=>{
            const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
            return chrome.tabs.sendMessage(tab.id,{type:'visionflow',action});
        }""",action)
    def current():
        return feed.evaluate("clip.dataset.e2eVid")
    assert send('probe')=='已连接'
    assert send('next')=='已切换' and current()=='802'
    assert send('next')=='已切换' and current()=='803'
    assert send('prev')=='已回到上一条' and current()=='802'
    assert send('prev')=='已回到上一条' and current()=='801'
    assert feed.evaluate('window.events')==['802','803','802','801']
    print('Hidden arrows, same video element, two previous gestures passed')
    feed.reload()
    assert send('probe')=='已连接'
    feed.evaluate("up.hidden=false; window.wrong=true")
    assert send('next')=='已切换'
    assert send('prev')=='已回到上一条' and current()=='801'
    assert feed.evaluate('window.events')==['802','803','802','801']
    assert send('next')=='已切换'
    assert send('prev')=='已回到上一条'
    assert feed.evaluate('window.events.slice(-2)')==['802','801']
    print('Wrong-way button corrected and successful input retained')
    feed.reload()
    assert send('probe')=='已连接'
    feed.evaluate("step(1);document.querySelector('video').dispatchEvent(new Event('playing'))")
    feed.wait_for_timeout(220)
    assert send('prev')=='已回到上一条' and current()=='801'
    feed.evaluate('up.hidden=false;up.disabled=true')
    assert send('prev')=='已经是第一条' and current()=='801'
    print('Manual navigation and disabled previous button passed')
    feed.reload()
    assert send('probe')=='已连接'
    feed.evaluate('up.hidden=false;window.wrong=true;window.ignoreKey=true')
    assert send('next')=='已切换'
    assert send('prev')=='未回到刚才的视频'
    assert feed.evaluate('window.events')==['802','803']
    print('Different clip never reported as successful return')
    feed.reload()
    assert send('probe')=='已连接'
    feed.evaluate("up.hidden=false;window.wrong=true")
    assert send('next')=='已切换'
    sw.evaluate("""async ()=>{
      const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
      self.answer=chrome.tabs.sendMessage(tab.id,{type:'visionflow',action:'prev'});
    }""")
    feed.wait_for_function("clip.dataset.e2eVid==='803'")
    feed.mouse.click(400,300)
    assert sw.evaluate('self.answer') in ['已手动操作，停止核对','未回到刚才的视频']
    assert feed.evaluate('window.events')==['802','803']
    print('User input stopped correction')
    def reach_c():
        feed.reload()
        assert send('probe')=='已连接'
        assert send('next')=='已切换' and current()=='802'
        assert send('next')=='已切换' and current()=='803'
    reach_c()
    feed.evaluate('window.reverseNext=true')
    assert send('next')=='已纠正回退，已切换' and current()=='804'
    assert feed.evaluate('events')==['802','803','802','803','804']
    assert send('next')=='已切换' and current()=='805'
    assert feed.evaluate('events.length')==6
    assert send('prev')=='已回到上一条' and current()=='804'
    assert send('prev')=='已回到上一条' and current()=='803'
    assert send('next')=='已切换' and current()=='804'
    print('Next returned from B via C to D, retained the working route and history')
    reach_c()
    assert send('prev')=='已回到上一条' and current()=='802'
    feed.evaluate('down.hidden=true;window.reverseWheel=true')
    assert send('next')=='已纠正回退，已切换' and current()=='803'
    assert feed.evaluate('events.slice(-3)')==['801','802','803']
    print('Inverted wheel corrected against known forward clip')
    reach_c()
    feed.evaluate('window.reverseNext=true;window.ignoreKey=true')
    assert send('next')=='检测到回退，未确认切到下一条'
    assert feed.evaluate('events')==['802','803','802']
    print('Timeout never reported as successful next')
    reach_c()
    feed.evaluate('window.reverseNext=true')
    sw.evaluate("""async ()=>{
      const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
      self.answer=chrome.tabs.sendMessage(tab.id,{type:'visionflow',action:'next'});
    }""")
    feed.wait_for_function("clip.dataset.e2eVid==='802'")
    feed.mouse.click(400,300)
    assert sw.evaluate('self.answer')=='已手动操作，停止核对'
    assert feed.evaluate('events')==['802','803','802']
    print('Manual input prevented automatic forward correction')
    reach_c()
    feed.evaluate("""()=>{
      window.reverseNext=true;
      document.addEventListener('keydown',e=>{
        if(e.key==='ArrowDown')clip.dataset.e2eVid='999';
      });
    }""")
    assert send('next')=='检测到回退，未确认切到下一条'
    assert current()=='999' and feed.evaluate('events.length')==4
    print('Unexpected clip during recovery blocked a second step')
    feed.reload()
    assert send('probe')=='已连接'
    feed.keyboard.press('ArrowUp')
    assert current()=='800'
    assert send('next')=='已切换' and current()=='801'
    assert feed.evaluate('events')==['800','801']
    print('Manual Up followed by Next did not overshoot the original clip')
    feed.reload()
    feed.evaluate("""()=>{
      delete clip.dataset.e2eVid;
      const videos=['A','B','C'].map(()=>document.createElement('video'));
      let i=0;
      clip.replaceChildren(videos[i]);
      window.step=delta=>{
        i+=delta;
        events.push(i);
        clip.replaceChildren(videos[i]);
      };
    }""")
    assert send('probe')=='已连接'
    assert send('next')=='已切换'
    assert send('next')=='已切换'
    feed.evaluate('window.reverseNext=true')
    assert send('next')=='疑似退回上一条，无法核对方向'
    assert feed.evaluate('events')==[1,2,1]
    print('Reused player without clip IDs never triggers extra input')
    b.close()
