"""Exercise portable updates using an isolated unpacked copy and a mocked feed."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import json
import shutil

root=Path(__file__).resolve().parents[1]
with TemporaryDirectory() as d,sync_playwright() as pw:
    ext=Path(d)/'extension'
    shutil.copytree(root/'extension',ext)
    manifest=json.loads((ext/'manifest.json').read_text())
    manifest['version']='0.7.9'
    (ext/'manifest.json').write_text(json.dumps(manifest))
    b=pw.chromium.launch_persistent_context(Path(d)/'profile',channel='chromium',headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    sw=b.service_workers[0] if b.service_workers else b.wait_for_event('serviceworker')
    url=sw.url.rsplit('/',1)[0]+'/index.html'
    # Match a user's unpacked installation. CLI loading alone leaves developer mode off.
    manager=b.pages[0]
    manager.goto('chrome://extensions')
    mode=manager.locator('extensions-toolbar #devMode')
    if mode.get_attribute('aria-pressed')!='true' and not mode.evaluate('e=>e.checked'):
        mode.click()
    requests=[]
    version='0.7.10'
    def feed(route):
        requests.append(route.request)
        assert route.request.method=='GET'
        assert 'cookie' not in route.request.headers and 'referer' not in route.request.headers
        route.fulfill(headers={'Access-Control-Allow-Origin':'*'},json={
            'tag_name':'v'+version,'prerelease':False,'draft':False,
            'assets':[{'name':f'VisionFlow-Chromium-{version}.zip','state':'uploaded'}]})
    b.route('https://api.github.com/repos/beliefone/VisionFlow/releases/latest',feed)
    errors=[]
    page=b.new_page()
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(7000)
    page.set_viewport_size({'width':460,'height':820})
    page.goto(url)
    page.wait_for_selector('#updates:text("有新版")')
    assert len(requests)==1
    page.click('#updates')
    page.wait_for_selector('#updateStatus:text-matches("0.7.10")')
    assert page.locator('#releaseLink').get_attribute('href')=='https://github.com/beliefone/VisionFlow/releases/tag/v0.7.10'
    (root/'.cache').mkdir(exist_ok=True)
    page.screenshot(path=root/'.cache/update-panel.png')
    page.reload()
    page.wait_for_selector('#updates:text("有新版")')
    assert len(requests)==1
    assert sw.evaluate('vfUpdates.available()')
    sw.evaluate("badge('','idle')")
    assert sw.evaluate('chrome.action.getBadgeText({})')=='NEW'
    sw.evaluate("badge('ON','active')")
    assert sw.evaluate('chrome.action.getBadgeText({})')=='ON'
    page.click('#updates')
    version='0.6.4'
    page.click('#checkNow')
    page.wait_for_selector('#updateStatus:has-text("暂无更新")')
    assert not page.is_visible('#releaseLink')
    version='0.8.0-beta'
    page.click('#checkNow')
    page.wait_for_selector('#updateStatus:has-text("检查失败")')
    assert not page.is_visible('#releaseLink')
    page.uncheck('#autoCheck')
    page.wait_for_function("async()=> (await chrome.storage.local.get('vfCheckUpdates')).vfCheckUpdates===false")
    sw.evaluate("chrome.storage.local.remove('vfRelease')")
    page.reload()
    page.click('#updates')
    page.wait_for_selector('#updateStatus:has-text("当前版本")')
    assert not page.is_checked('#autoCheck') and len(requests)==3
    page.evaluate("localStorage.setItem('vf-test','kept')")
    manifest['version']='0.8.0'
    (ext/'manifest.json').write_text(json.dumps(manifest))
    page.wait_for_selector('#reloadUpdate')
    sw.evaluate("chrome.storage.session.set({camera:{id:'test',site:{name:'test'}}})")
    page.click('#reloadUpdate')
    page.wait_for_selector('#updateStatus:has-text("请先停止识别或演示")')
    sw.evaluate("chrome.storage.session.remove('camera')")
    page.wait_for_selector('#camera:not(.stop)')
    with b.expect_event('serviceworker',timeout=10000) as reloaded:
        page.click('#reloadUpdate')
    assert reloaded.value.evaluate('chrome.runtime.getManifest().version')=='0.8.0'
    new=b.new_page()
    new.goto(url)
    new.wait_for_selector('#currentVersion:text("v0.8.0")')
    assert new.evaluate("localStorage.getItem('vf-test')")=='kept'
    assert not errors,errors
    print('Update panel, cache, version checks, camera guard, reload and settings passed.')
    b.close()
