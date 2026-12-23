importScripts('sites.js');
importScripts('updates.js');
// Session storage survives worker suspension but not a browser restart.
const current=async()=> (await chrome.storage.session.get('camera')).camera;
const message=(tabId,data)=>chrome.tabs.sendMessage(tabId,{type:'visionflow',...data});
const camera=(run,op,extra={})=>chrome.runtime.sendMessage({channel:'vf-camera',op,session:run.id,...extra});
const ui=(run,status,deniedAction)=>message(run.tabId,{action:'quick',status,social:run.social,allowOK:run.allowOK,nodOnly:!!run.nodOnly,deniedAction});
const cameraURL=chrome.runtime.getURL('offscreen.html');
const hasCamera=async()=> !!chrome.offscreen?.createDocument && (await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[cameraURL]})).length>0;
async function badge(text,title){
  if(!text && await globalThis.vfUpdates?.available().catch(()=>false)){
    text='NEW';
    title='视动有新版本，右键打开控制台更新';
  }
  await chrome.action.setBadgeBackgroundColor({color:text==='!'?'#b24034':'#10705d'});
  await chrome.action.setBadgeText({text});
  await chrome.action.setTitle({title});
}
async function stopQuick(run,reason=''){
  if(run && (await current())?.id!==run.id)return;
  await chrome.storage.session.remove('camera');
  if(await hasCamera())await chrome.offscreen.closeDocument();
  if(run)await ui(run,reason||'off').catch(()=>{});
  await badge(reason?'!':'',reason||'点击开始摄像头控制，右键打开控制台');
}
async function openPanel(query=''){
  const url=chrome.runtime.getURL('index.html');
  // Only reuse a controller popup. A regular tab would hide the feed and end the session.
  const panels=chrome.runtime.getContexts?await chrome.runtime.getContexts({contextTypes:['TAB']}):[];
  for(const panel of panels){
    if(panel.documentUrl?.split('?')[0]!==url)continue;
    const win=await chrome.windows.get(panel.windowId).catch(()=>null);
    if(win?.type!=='popup')continue;
    if(win.state==='minimized')await chrome.windows.update(win.id,{state:'normal'});
    await chrome.windows.update(win.id,{focused:true});
    if(query)await chrome.runtime.sendMessage({type:'vf-error',query}).catch(()=>{});
    return;
  }
  await chrome.windows.create({url:url+query,type:'popup',width:490,height:860,focused:true});
}
chrome.runtime.onInstalled.addListener(()=>{
  chrome.contextMenus.removeAll(()=>{
    chrome.contextMenus.create({id:'vf-panel',title:'打开视动控制台',contexts:['action']});
  });
});
chrome.contextMenus.onClicked.addListener(info=>{
  if(info.menuItemId==='vf-panel')serial(()=>openPanel());
});
async function startQuick(tab,retry){
  const run={id:crypto.randomUUID(),tabId:tab.id,windowId:tab.windowId,site:vfSite(tab.url),social:false,allowOK:false};
  run.allowOK=await vfOKEnabled(run.site,false);
  const probe=await message(tab.id,{action:'probe'}).catch(()=>null);
  if(probe!=='已连接'){
    const why=probe||'请先刷新视频页，再点视动图标';
    await badge('!',why);
    if(probe)await ui(run,why);
    else await openPanel('?hint='+encodeURIComponent(why));
    return {error:why};
  }
  await chrome.storage.session.set({camera:run});
  try{
    await badge('…','正在启动摄像头，再点一次停止');
    await ui(run,'loading');
    await chrome.runtime.sendMessage({type:'vf-release'}).catch(()=>{});
    if(!await hasCamera())await chrome.offscreen.createDocument({
      url:'offscreen.html',reasons:['USER_MEDIA'],
      justification:'用户点击视动后在本机识别摄像头动作，无需保持控制台可见'
    });
    const result=await Promise.race([
      camera(run,'start',{site:run.site,allowOK:run.allowOK,deviceId:retry?.deviceId}),
      new Promise(resolve=>setTimeout(()=>resolve({error:'TimeoutError',cameraError:true,detail:'摄像头或模型启动超时'}),15000))
    ]);
    if(!result?.ok){
      if(result?.cameraError){
        await stopQuick(run,result.detail);
        if(!retry){
          const query=new URLSearchParams({tab:tab.id,error:result.error});
          await chrome.windows.create({url:chrome.runtime.getURL('permit.html?'+query),type:'popup',width:470,height:410});
        }
        return {error:result.detail};
      }
      throw Error('识别模型启动失败，请检查扩展资源或改用 CPU 推理。');
    }
    if((await current())?.id!==run.id)return;
    if(!(await chrome.tabs.get(tab.id)).active)return stopQuick(run);
    if(result.nodOnly){
      run.nodOnly=true;run.allowOK=false;
      await chrome.storage.session.set({camera:run});
    }
    await ui(run,'on');
    await badge('ON','视动正在使用摄像头，点击停止');
    return {ok:true};
  }catch(e){
    console.warn(e);
    await stopQuick(run,e.message||'启动失败');
    return {error:e.message};
  }
}
async function toggleQuick(tab){
  const run=await current();
  if(run)return stopQuick(run);
  if(!vfSite(tab.url) || !chrome.offscreen?.createDocument || !chrome.runtime.getContexts)return openPanel();
  globalThis.vfUpdates?.check().catch(()=>{});
  return startQuick(tab);
}
let queue=Promise.resolve();
function serial(fn){
  queue=queue.then(fn).catch(e=>{console.error(e);return badge('!','操作失败，请刷新视频页再试')});
  return queue;
}
chrome.action.onClicked.addListener(tab=>serial(()=>toggleQuick(tab)));
chrome.tabs.onRemoved.addListener(id=>serial(async()=>{
  const run=await current();
  if(run?.tabId===id)await stopQuick(run);
}));
chrome.tabs.onUpdated.addListener((id,change)=>{
  if(change.status==='loading' || change.url)serial(async()=>{
    const run=await current();
    if(run?.tabId===id && (change.status==='loading'||vfSite(change.url)?.name!==run.site?.name))await stopQuick(run);
  });
});
// A tab dragged to another display can activate a replacement tab in the
// original window. Follow the target only if it is active in its new window.
async function checkWindow(tabId){
  const tab=await chrome.tabs.get(tabId).catch(()=>null);
  const run=await current();
  if(run?.tabId!==tabId)return;
  if(!tab?.active)return stopQuick(run);
  if(tab.windowId!==run.windowId)await chrome.storage.session.set({camera:{...run,windowId:tab.windowId}});
}
chrome.tabs.onAttached.addListener(id=>serial(async()=>{
  if((await current())?.tabId===id)await checkWindow(id);
}));
chrome.tabs.onActivated.addListener(({tabId,windowId})=>serial(async()=>{
  const run=await current();
  if(run?.windowId===windowId && run.tabId!==tabId)await checkWindow(run.tabId);
}));
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(sender.id!==chrome.runtime.id)return;
  const base=chrome.runtime.getURL('');
  if(m.channel==='vf-worker' && sender.url===cameraURL){
    current().then(async run=>{
      if(!run || run.id!==m.session)return;
      if(m.op==='failure')return serial(()=>stopQuick(run,m.reason));
      if(m.op==='mode')return serial(async()=>{
        const active=await current();
        if(active?.id!==m.session)return;
        active.nodOnly=m.nodOnly===true;
        active.social=false;
        active.allowOK=await vfOKEnabled(active.site,active.nodOnly);
        await camera(active,'social',{allow:false,allowOK:active.allowOK});
        await chrome.storage.session.set({camera:active});
        await ui(active,'on');
      });
      if(m.op==='handCue')return message(run.tabId,{action:'quick',status:'hand',cue:m.cue});
      if(m.op==='denied')return run.site?.social?ui(run,'denied',m.action):true;
      if(m.op!=='action'||!['like','save','clearSocial','notInterested','next','prev','play','pause'].includes(m.action))return;
      const tab=await chrome.tabs.get(run.tabId);
      const latest=await current();
      if(latest?.id!==run.id || !!latest.nodOnly!==!!m.nodOnly || (latest.nodOnly && m.action!=='next') || (!latest.social && ['like','save','clearSocial'].includes(m.action)))return;
      if(m.action==='notInterested' && (!latest.allowOK || !latest.site?.social || !vfSite(tab.url)?.social))return;
      if(tab.active)return message(run.tabId,{action:m.action,away:!!m.away});
    }).then(status=>reply(status??true),()=>{reply(false);serial(async()=>{
      const run=await current();if(run?.id===m.session)await stopQuick(run);
    })});
    return true;
  }
  if(m.channel!=='vf-control')return;
  serial(async()=>{
    const run=await current();
    if(sender.url?.startsWith(base+'permit.html?') && m.op==='granted'){
      if(run)return {error:'已有识别会话，请先停止。'};
      const tab=await chrome.tabs.get(Number(new URL(sender.url).searchParams.get('tab'))).catch(()=>null);
      if(tab?.active && vfSite(tab.url))return startQuick(tab,{deviceId:m.deviceId});
      return {error:'请先让原来的视频页在其窗口中保持选中。'};
    }else if(sender.url?.startsWith(base+'index.html') && m.op==='studio'){
      if(run)await stopQuick(run);
    }else if(run && sender.frameId===0 && (sender.tab?.id===run.tabId ||
      (sender.url?.split('?')[0]===base+'index.html' && m.session===run.id))){
      if(m.op==='panel')await openPanel();
      if(m.op==='stop')await stopQuick(run);
      if(['social','toggleOK','resetSocial'].includes(m.op) && run.site?.social && !run.nodOnly){
        if(m.op==='toggleOK'){
          run.allowOK=!run.allowOK;
          await chrome.storage.local.set({okEnabled:run.allowOK});
        }
        else if(m.op==='social')run.social=!run.social;
        else {run.social=false;run.allowOK=true}
        await camera(run,'social',{allow:run.social,allowOK:run.allowOK});
        await chrome.storage.session.set({camera:run});
        await ui(run,'on');
      }
    }
  }).then(result=>reply(result??true));
  return true;
});
