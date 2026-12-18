// The extension's popup and offscreen document share this preference. No device
// identifier is sent to the feed. An empty ID means automatic selection.
const cameraKey='vf-cameraId';
export function preferredCamera(){
  try{return localStorage.getItem(cameraKey)||''}catch{return ''}
}
async function videoInputs(media){
  try{
    const devices=await media.enumerateDevices();
    return devices.filter(d=>d.kind==='videoinput' && d.deviceId);
  }catch{return []}
}
export async function openCamera(id=preferredCamera(),media=navigator.mediaDevices){
  if(!media?.getUserMedia)throw new DOMException('Camera unavailable','SecurityError');
  const capture=(deviceId,relaxed=false)=>{
    const video=relaxed?{}:{width:{ideal:640},height:{ideal:480},frameRate:{ideal:25}};
    if(deviceId)video.deviceId={exact:deviceId};
    return media.getUserMedia({video:relaxed&&!deviceId?true:video,audio:false});
  };
  // Hidden documents may defer enumeration. Never block the first permission
  // request on device labels, which can also be blank before consent.
  const devices=id?[]:await Promise.race([videoInputs(media),new Promise(r=>setTimeout(()=>r([]),400))]);
  const builtin=devices.find(d=>/MacBook|FaceTime|Built.in Camera|内建摄像头/i.test(d.label));
  const candidates=id?[id]:[...new Set([builtin?.deviceId||'',...devices.map(d=>d.deviceId)])];
  let error;
  for(const device of candidates){
    try{return await capture(device)}
    catch(e){
      if(!['NotFoundError','NotReadableError','OverconstrainedError','AbortError'].includes(e.name))throw e;
      error=e;
    }
  }
  // Retry without format constraints for drivers that reject even ideal sizes.
  // A manually pinned camera must never silently switch to a different one.
  if(error.name==='NotFoundError'||error.name==='OverconstrainedError')return capture(id,true);
  throw error;
}
export function cameraHelp(name){
  switch(name){
    case 'NotAllowedError':case 'SecurityError':
      return '请允许视动访问摄像头，并检查 macOS「隐私与安全性 → 相机」中 Chrome 的权限。';
    case 'NotFoundError':case 'OverconstrainedError':
      return '未找到可用摄像头。使用内置相机时请打开 MacBook 屏幕，再选「自动选择」或 MacBook 相机。';
    case 'NotReadableError':case 'AbortError':
      return '相机未能启动。请关闭可能占用相机的应用，或改选其他摄像头后重试。';
    case 'TimeoutError':return '启动超时，请确认相机可用后重试。';
  }
}
export function cameraPicker(select){
  let revision=0,active='';
  async function refresh(){
    const token=++revision;
    const devices=await videoInputs(navigator.mediaDevices);
    if(token!==revision||active)return;
    const id=preferredCamera();
    const options=[new Option('自动选择（优先内置相机）','')];
    devices.forEach((d,i)=>options.push(new Option(d.label||'摄像头 '+(i+1),d.deviceId)));
    if(id&&!devices.some(d=>d.deviceId===id))options.push(new Option('上次选择的摄像头暂不可见',id));
    select.replaceChildren(...options);
    select.value=id;
  }
  function showActive(label){
    if(label===active)return;
    active=label;
    select.disabled=!!label;
    if(!label){refresh();return}
    select.replaceChildren(new Option(label,''));
  }
  select.onchange=()=>{
    try{localStorage.setItem(cameraKey,select.value)}catch{}
  };
  navigator.mediaDevices?.addEventListener('devicechange',refresh);
  window.addEventListener('storage',e=>{if(e.key===cameraKey)refresh()});
  refresh();
  function reset(){
    localStorage.removeItem(cameraKey);
    if(!active)refresh();
  }
  return {refresh,showActive,reset};
}
