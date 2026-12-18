"""Check Windows routing in an isolated Chromium extension using a local feed."""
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
      <button id="down" data-e2e="video-switch-next-arrow" onclick="move('button',-1)">下一条</button>
      <button id="up" data-e2e="video-switch-pre-arrow" onclick="move('previous',-1)">上一条</button>
      <script>
        const clip=document.querySelector('video').parentElement;
        window.events=[];
        function move(method,amount){
          events.push(method);
          clip.dataset.e2eVid=String(Number(clip.dataset.e2eVid)+amount);
        }
        document.addEventListener('wheel',()=>move('wheel',-1));
        document.addEventListener('keydown',e=>{
          if(e.key==='ArrowUp')move('up',-1);
          if(e.key==='ArrowDown')move('down',window.ignoreKey?0:1);
        });
      </script>"""))
    feed=b.new_page()
    def windows(page):
        cdp=b.new_cdp_session(page)
        cdp.send('Emulation.setUserAgentOverride',{
            'platform':'Win32','userAgent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/148.0.0.0 Safari/537.36'})
        return cdp
    cdp=windows(feed)
    feed.goto('https://www.douyin.com/')
    assert feed.evaluate('navigator.platform')=='Win32'
    def send(action):
        return sw.evaluate("""async action=>{
            const [tab]=await chrome.tabs.query({url:'https://www.douyin.com/*'});
            return chrome.tabs.sendMessage(tab.id,{type:'visionflow',action});
        }""",action)
    def current():
        return feed.evaluate("clip.dataset.e2eVid")
    assert send('probe')=='已连接'
    assert send('next')=='已切换' and current()=='802',feed.evaluate('events')
    feed.evaluate('down.hidden=true')
    assert send('next')=='已切换' and current()=='803'
    assert send('next')=='已切换' and current()=='804'
    assert feed.evaluate('events')==['down']*3
    assert '↓ 键' in feed.locator('[role=status]').inner_text()
    print('Windows: keyboard only, even with a reversed button and wheel')
    feed.evaluate('down.hidden=false;window.ignoreKey=true')
    assert '未补发' in send('next') and current()=='804'
    feed.evaluate('window.ignoreKey=false')
    assert send('next')=='已切换' and current()=='805'
    assert feed.evaluate('events')==['down']*5
    print('A missing response did not retry or change the next input method')
    feed.evaluate("""()=>{
      window.ignoreKey=true;
      document.addEventListener('keydown',()=>setTimeout(()=>clip.dataset.e2eVid='806',780),{once:true});
    }""")
    assert send('next')=='已切换' and current()=='806'
    assert feed.evaluate('events')==['down']*6
    print('Delayed change did not produce an extra command')
    panel=b.new_page()
    panel_cdp=windows(panel)
    panel.goto(sw.url.rsplit('/',1)[0]+'/index.html')
    panel.wait_for_selector('#winNext')
    assert panel.input_value('#winNext')=='key'
    panel.select_option('#winNext','button')
    panel.wait_for_selector('#hint:text("已保存")')
    panel.reload()
    panel.wait_for_selector('#winNext')
    assert panel.input_value('#winNext')=='button'
    feed.bring_to_front()
    assert '检测到回退' in send('next') and current()=='805'
    assert '页面按钮' in feed.locator('[role=status]').inner_text()
    assert feed.evaluate('events')==['down']*6+['button']
    feed.evaluate('down.hidden=true')
    assert '未找到下一条按钮' in send('next')
    assert feed.evaluate('events.length')==7
    feed.evaluate("()=>{down.hidden=false;down.onclick=()=>move('button',1)}")
    assert send('next')=='已切换' and current()=='806'
    assert feed.evaluate('events')==['down']*6+['button']*2
    panel.bring_to_front()
    panel.click('#resetSettings')
    panel.click('#resetDialog [value=reset]')
    panel.wait_for_selector('#hint:text("已恢复默认设置")')
    assert panel.input_value('#winNext')=='key'
    panel.reload()
    panel.wait_for_selector('#winNext')
    assert panel.input_value('#winNext')=='key'
    feed.bring_to_front()
    # Re-enable the simulated keyboard after the delayed-response case.
    feed.evaluate('window.ignoreKey=false')
    assert send('next')=='已切换' and feed.evaluate('events.at(-1)')=='down'
    print('Manual choice persisted, no extra commands, reset restored keyboard navigation')
    b.close()
