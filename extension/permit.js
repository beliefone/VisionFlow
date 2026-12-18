import {cameraPicker,cameraHelp,openCamera} from './camera.mjs';

const button=document.getElementById('allow'),select=document.getElementById('cameraDevice');
const refresh=document.getElementById('refresh'),hint=document.getElementById('hint');
const picker=cameraPicker(select);
const error=new URLSearchParams(location.search).get('error');
hint.textContent=cameraHelp(error)||'请允许使用摄像头，连接后将控制原来的抖音推荐页。';
refresh.onclick=()=>picker.refresh();
button.onclick=async()=>{
  button.disabled=refresh.disabled=select.disabled=true;
  hint.textContent='正在连接相机，请按浏览器提示允许访问…';
  try{
    const stream=await openCamera();
    const deviceId=stream.getVideoTracks()[0].getSettings().deviceId||select.value;
    stream.getTracks().forEach(t=>t.stop());
    hint.textContent='相机已连接，正在启动后台识别…';
    const result=await chrome.runtime.sendMessage({channel:'vf-control',op:'granted',deviceId});
    if(result?.ok){window.close();return}
    hint.textContent=result?.error||'启动失败，请回到抖音推荐页重新开启视动。';
  }catch(e){
    hint.textContent=cameraHelp(e.name)||'无法访问摄像头，请检查浏览器权限。';
  }
  picker.refresh();
  button.disabled=refresh.disabled=select.disabled=false;
};
