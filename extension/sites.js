// Shared by the worker, control panel and isolated content script.
var vfAPI=globalThis.browser?.runtime?.id?globalThis.browser:globalThis.chrome;
function vfSite(url){
  if(!url)return null;
  const {protocol,hostname,pathname,searchParams}=new URL(url);
  if(protocol!=='https:')return null;
  switch(hostname){
    case 'www.douyin.com':return {name:'抖音',social:true};
    case 'www.xiaohongshu.com':
      if(/^\/(explore|discovery\/item|search_result)\/[a-z0-9_-]+/i.test(pathname))return {name:'小红书',notes:true};
      break;
    case 'www.youtube.com':
      if(/^\/shorts\/[^/]+/.test(pathname))return {name:'YouTube Shorts',shorts:true};
      if(pathname==='/watch' && searchParams.has('v'))return {name:'YouTube',seek:true};
      break;
    case 'www.bilibili.com':
      if(/^\/(video|bangumi\/play|list|medialist\/play)\//.test(pathname))return {name:'哔哩哔哩',seek:true};
      break;
    case 'v.qq.com':
      if(/^\/x\/(cover|page)\//.test(pathname))return {name:'腾讯视频',seek:true};
      break;
    case 'www.iqiyi.com':
      if(/^\/(v_|w_)/.test(pathname))return {name:'爱奇艺',seek:true};
  }
  return null;
}
function vfAction(site,action,fallback){
  if(site?.seek && action==='next')return '快进 10 秒';
  if(site?.seek && action==='prev')return '后退 10 秒';
  return fallback;
}

// Only the Douyin hand mode uses this preference. Likes and saves remain session-only.
async function vfOKEnabled(site,nodOnly){
  if(!site?.social || nodOnly)return false;
  const prefs=await vfAPI.storage.local.get('okEnabled');
  return prefs.okEnabled!==false;
}

// The controls and content scripts share this preference across all sites.
function vfWatchOverlay(render){
  const storage=vfAPI.storage.local;
  const apply=value=>render(['controls','hidden'].includes(value)?value:'all');
  let changed=false;
  storage.onChanged.addListener(changes=>{
    if(!changes.overlayMode)return;
    changed=true;
    apply(changes.overlayMode.newValue);
  });
  // A late initial read must not overwrite a newer selection.
  return storage.get('overlayMode').then(prefs=>{
    if(!changed)apply(prefs.overlayMode);
  },()=>{if(!changed)apply('all')});
}
