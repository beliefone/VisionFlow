if(globalThis.vfUpdates)initUpdates(globalThis.vfUpdates);

async function initUpdates(updates){
  const $=id=>document.getElementById(id);
  const {runtime,storage}=vfAPI;
  const {version}=runtime.getManifest();
  const button=$('updates'),dialog=$('updateDialog'),auto=$('autoCheck');
  const status=$('updateStatus'),reload=$('reloadUpdate'),check=$('checkNow');
  const windows=navigator.platform.startsWith('Win');
  const tool=windows?'Update-Windows.cmd':navigator.platform.startsWith('Mac')?'Update-Mac.command':'';
  let result={},disk='',timer;
  $('currentVersion').textContent='v'+version;
  button.hidden=false;
  status.textContent='正在检查更新…';
  function render(){
    const found=updates.newer(result.version);
    button.textContent=disk?'待重载':found?'有新版':'检查更新';
    button.classList.toggle('primary',!!disk||found);
    reload.hidden=!disk;
    $('updateSteps').hidden=!!disk||!found;
    if(disk){
      status.textContent='v'+disk+' 已就绪。请先停止识别，点击重新加载后刷新视频页。';
      return;
    }
    if(found){
      $('releaseLink').href=updates.repo+'/tag/v'+result.version;
      $('updateHow').textContent='先停止识别。'+(tool?'在原解压目录双击 '+tool+'，完成后回到这里重新加载，再刷新视频页。':'替换文件后重新加载扩展，再刷新视频页。');
    }
    const current='当前版本 v'+version+'。';
    if(found){
      const prefix=result.failed?'检查失败，上次发现':'发现';
      status.textContent=prefix+' '+updates.browser+' 版 v'+result.version+'。'+current;
    }else if(result.failed){
      status.textContent='检查失败，请稍后重试。'+current;
    }else{
      status.textContent=current+(result.version?'暂无更新。':'');
    }
  }
  async function inspectDisk(){
    try{
      const response=await fetch(runtime.getURL('manifest.json'),{cache:'no-store'});
      const local=await response.json();
      const ready=local.name===runtime.getManifest().name && updates.newer(local.version)?local.version:'';
      if(disk!==ready){disk=ready;render()}
    }catch{ /* Files may be moving. Try again while the dialog is open. */ }
  }
  async function refresh(manual){
    check.disabled=true;
    if(manual)status.textContent='正在检查 GitHub 上的正式版…';
    try{result=await updates.check(manual)}
    catch{result={...result,failed:true}}
    check.disabled=false;
    render();
  }
  auto.checked=(await storage.local.get(updates.setting))[updates.setting]!==false;
  auto.onchange=async()=>{
    await storage.local.set({[updates.setting]:auto.checked});
    if(auto.checked)await refresh(false);
  };
  button.onclick=()=>{
    dialog.showModal();
    inspectDisk();
    timer=setInterval(inspectDisk,2500);
  };
  dialog.onclose=()=>clearInterval(timer);
  check.onclick=()=>refresh(true);
  reload.onclick=async()=>{
    disk='';
    await inspectDisk();
    if(!disk){render();return}
    if($('camera').classList.contains('stop') || (updates.browser==='Chromium' && (await storage.session.get('camera')).camera)){
      status.textContent='请先停止识别或演示，再重新加载扩展。';
      return;
    }
    runtime.reload();
  };
  await inspectDisk();
  await refresh(false);
}
