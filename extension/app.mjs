import {actions, commandsForAxis, commandAction, switchAxis, controlSettings, readControlSettings, Fusion, fingerSettings, isSocial} from './engine.mjs';
import {loadModels} from './vision.mjs';
import {openCamera,cameraPicker,cameraHelp} from './camera.mjs';
const $=id=>document.getElementById(id), video=document.querySelector('video');
const cameras=cameraPicker($('cameraDevice'));
function showCamera(label=''){
  cameras.showActive(label);
  const note=label?'停止后可切换':'可跨屏使用';
  if($('cameraNote').textContent!==note)show('cameraNote',note);
}
const ctx=document.querySelector('canvas').getContext('2d'), W=848,H=526;
const engine=new Fusion(), enabled={hand:true}, logs=[];
let site=null;
let kind='', gen=0, url, stream, models, modelPromise, raf, vfc, target=null, canSocial=false, canOK=false;
let modelBackend,okEnabled=true;
let mirror=null,previewChannel,heartbeat;
let locked=false, revision=0, lastResult=-Infinity;
const isExtension=!!vfAPI?.runtime?.id;
const panelOnly=isExtension && !vfAPI.runtime.getManifest().permissions.includes('offscreen');
const actionName=action=>vfAction(site,action,actions[action]);
const nodOnly=()=>$('controlMode').value==='nod';
const nodHint='自然平视约半秒，轻轻低头再回正。';
const targetLabel=()=>nodOnly()?'仅点头 · '+actionName('next'):site?.seek?'后退 / 快进 10 秒':canOK?(canSocial?'抖音互动已开启':'允许不感兴趣'):canSocial?'允许点赞和收藏':'仅播放与切换';
const permitted=action=>action==='notInterested'?canOK:!isSocial(action)||canSocial;
function renderPermissions(){
  $('permissions').classList.toggle('allowed',canSocial);
  show('permissions',canSocial?'点赞收藏已开启':'点赞收藏未开启');
  $('okPermission').classList.toggle('allowed',canOK);
  show('okPermission',canOK?'不感兴趣已开启':'不感兴趣未开启');
}

function releaseModels(){
  modelPromise?.then(m=>m.close(),()=>{});
  modelPromise=models=null;
}
const labels={mirror:'后台摄像头',camera:'摄像头',file:'本地视频',demo:'模拟信号',image:'图片测试'};
const setHint=s=>$('hint').textContent=s;
const show=(id,value)=>$(id).textContent=value;
if(!isExtension)show('connect','连接说明');
const send=(id,action)=>vfAPI.tabs.sendMessage(id,{type:'visionflow',action});
const setDecision=(text,status='',symbol='·')=>{
  show('decision',text);show('status',status);show('mark',symbol);
};
function resetDecision(){
  ++revision;lastResult=-Infinity;
  document.querySelector('.intent').style.removeProperty('--progress');
  setDecision('等待输入');
}
function suspend(value){
  locked=value;resetDecision();
  if(locked)engine.reset();else engine.arm();
  document.body.classList.toggle('locked',locked);
  $('tryPrev').disabled=$('tryNext').disabled=locked;
  show('lock',locked?'恢复控制':'暂停控制');
  show('mode',locked?'控制已暂停':'已连接'+site.name);
  setDecision(locked?'控制已暂停':'请恢复自然姿态',locked?'仅预览':'准备中');
  setHint(locked?'已暂停发送指令，调整完成后点击恢复控制。':nodOnly()?nodHint:'放下手片刻即可开始控制。');
}
$('lock').onclick=()=>suspend(!locked);
const cooldownOptions=()=>({pointCooldown:+$('pointCooldown').value,gestureCooldown:+$('gestureCooldown').value});
function saveSettings(){
  try{
    localStorage.setItem('vf-settings',JSON.stringify({
      controlMode:$('controlMode').value,playbackAssist:$('playbackAssist').checked,hold:+$('duration').value,...cooldownOptions(),autoPause:$('autoPause').checked,backend:$('backend').value
    }));
    return true;
  }catch{return false}
}
function applySettings(config=controlSettings()){
  $('controlMode').value=config.controlMode;
  $('duration').value=config.hold;
  $('pointCooldown').value=config.pointCooldown;
  $('gestureCooldown').value=config.gestureCooldown;
  $('autoPause').checked=config.autoPause;
  $('playbackAssist').checked=config.playbackAssist;
  $('backend').value=config.backend;
}
function showMode(){
  const nod=nodOnly();
  document.body.classList.toggle('nodOnly',nod);
  $('handControls').hidden=$('handGuide').hidden=nod;
  $('nodControls').hidden=$('nodGuide').hidden=!nod;
  if(nod || target!==null){
    if(nod)canSocial=false;
    canOK=!nod && !!site?.social && okEnabled;
    renderPermissions();
  }
  if(mirror || target!==null)show('target',targetLabel());
  if(!kind || kind==='demo'){
    if(!kind)show('screenLabel',nod?'点头示意':'手势示意');
    draw();
  }
}
applySettings(readControlSettings());
$('backend').onchange=()=>{
  releaseModels();
  if(!saveSettings())setHint('当前设置无法保存，关闭窗口后失效。');
};
if(isExtension){
  okEnabled=(await vfAPI.storage.local.get('okEnabled')).okEnabled!==false;
  vfAPI.storage.local.onChanged.addListener(changes=>{
    if(changes.okEnabled)okEnabled=changes.okEnabled.newValue!==false;
  });
  const overlay=$('overlayMode');
  if(panelOnly)overlay.querySelector('[value=controls]').remove();
  const displayOverlay=mode=>{
    overlay.value=panelOnly && mode==='controls'?'hidden':mode;
    show('overlayHint',panelOnly?'只影响视频页提示':overlay.value==='hidden'?
      '右键扩展图标打开控制台':overlay.value==='controls'?'隐藏识别和操作提示':'显示识别和操作提示');
  };
  await vfWatchOverlay(displayOverlay);
  $('overlayOptions').hidden=false;
  overlay.onchange=async()=>{
    const mode=overlay.value;
    try{
      await vfAPI.storage.local.set({overlayMode:mode});
    }catch{
      const prefs=await vfAPI.storage.local.get('overlayMode').catch(()=>({}));
      displayOverlay(prefs.overlayMode||'all');
      setHint('视频页提示设置未保存，请重试。');
    }
  };
  if(/^Win/i.test(navigator.platform)||navigator.userAgentData?.platform==='Windows'){
    const method=$('winNext');
    const prefs=await vfAPI.storage.local.get('winNext');
    method.value=prefs.winNext==='button'?'button':'key';
    method.onchange=async()=>{
      await vfAPI.storage.local.set({winNext:method.value});
      setHint('已保存，下次切换视频时生效。');
    };
    $('winOptions').hidden=$('resetWin').hidden=false;
  }
  vfAPI.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(sender.id!==vfAPI.runtime.id || sender.tab)return;
    if(msg.type==='vf-release'){
      if(kind==='camera')stop('已切换到后台控制，可关闭此窗口。');
      reply(true);
    }
    if(msg.type==='vf-error')setHint(new URLSearchParams(msg.query).get('hint'));
  });
}
$('autoPause').onchange=()=>settingsChanged();
$('playbackAssist').onchange=()=>settingsChanged();
function settingsChanged(){
  models?.resetAssist();
  const saved=saveSettings();
  if(target!==null)suspend(true);
  else {engine.reset();resetDecision()}
  if(!saved)setHint('当前设置无法保存，关闭窗口后失效。');
  return saved;
}
function detach(){
  target=null;site=null;canSocial=canOK=false;engine.reset();locked=false;resetDecision();showGestureSettings();
  $('checks').hidden=true;$('lock').hidden=true;document.body.classList.remove('locked');
  document.body.classList.remove('live');show('mode','模拟模式');
  show('target','仅显示识别结果');show('connect',isExtension?'连接视频页':'连接说明');
}
$('connect').onclick=async()=>{
  if(mirror){window.close();return}
  if(target!==null){detach();setHint('已断开连接');return}
  if(!isExtension){setHint('用 Chrome 打开 chrome://extensions，开启开发者模式并加载解压后的 extension 文件夹。');return}
  if(kind!=='camera'||!stream){setHint('请先开启摄像头。演示和视频文件只能模拟。');return}
  const token=gen, rev=revision;
  try {
    const pinned=Number(new URLSearchParams(location.search).get('tab'));
    const tabs=(await vfAPI.tabs.query({url:vfAPI.runtime.getManifest().host_permissions,active:true}))
      .filter(tab=>vfSite(tab.url) && (!pinned || tab.id===pinned));
    if(tabs.length!==1){setHint('请让目标视频页保持选中，只保留一个前台播放页。');return}
    const id=tabs[0].id;
    const status=await send(id,'probe');
    if(status!=='已连接'){setHint(status);return}
    if(gen===token && rev===revision)confirmAccess(id,vfSite(tabs[0].url));
  }catch{setHint('请刷新视频标签页后重试连接')}
};
function confirmAccess(id,destination=site){
  const dialog=$('confirm'),rev=revision;
  if(dialog.open)return;
  show('confirmTitle','连接'+destination.name);
  $('socialOptions').hidden=nodOnly()||!destination.social;
  $('allowOK').checked=!nodOnly() && !!destination.social && (target===null?okEnabled:canOK);
  $('social').checked=canSocial;dialog.returnValue='cancel';
  dialog.onclose=()=>{
    if(dialog.returnValue!=='ok'||rev!==revision)return;
    target=id;site=destination;showGestureSettings();canSocial=!nodOnly() && !!site.social && $('social').checked;
    canOK=!nodOnly() && !!site.social && $('allowOK').checked;
    if(!nodOnly() && site.social && okEnabled!==canOK){
      okEnabled=canOK;
      vfAPI.storage.local.set({okEnabled}).catch(()=>setHint('不感兴趣设置未保存，本次连接仍生效。'));
    }
    $('permissions').hidden=$('okPermission').hidden=!site.social;
    show('tryPrev',site.seek?'后退 10 秒':'试切上一条');
    show('tryNext',site.seek?'快进 10 秒':'试切下一条');
    document.body.classList.add('live');
    show('target',targetLabel());show('connect','断开');
    renderPermissions();
    $('checks').hidden=$('lock').hidden=false;suspend(false);
  };
  dialog.showModal();
}
$('okPermission').onclick=$('permissions').onclick=()=>{
  if(target===null)return;
  suspend(true);
  confirmAccess(target);
};
for(const [id,action] of [['tryPrev','prev'],['tryNext','next']]){
  $(id).onclick=async()=>{
    if(nodOnly()||target===null||locked||kind!=='camera')return;
    const rev=revision;
    $('tryPrev').disabled=$('tryNext').disabled=true;
    engine.reset();engine.startCooldown(performance.now(),true,cooldownOptions());
    setDecision(actionName(action),'手动测试中');
    await resolve({action,events:[{name:'手动测试'}]});
    if(rev===revision)$('tryPrev').disabled=$('tryNext').disabled=false;
  };
}
const axisSelect=$('switchAxis');
try{axisSelect.value=switchAxis(localStorage.getItem('vf-switchAxis'))}catch{}
const activeAxis=()=>switchAxis(axisSelect.value,site);
const gestureOptions=()=>({controlMode:$('controlMode').value,playbackAssist:$('playbackAssist').checked,...cooldownOptions(),fingerLevel:$('fingerLevel').value,switchAxis:activeAxis()});
$('guide').onclick=()=>{
  $('mapping').replaceChildren();
  const mapping=nodOnly()?[['head','点头','next']]:commandsForAxis(activeAxis());
  for(const [,name,action] of mapping){
    const row=document.createElement('div');
    row.innerHTML='<span>'+name+'</span><b>'+actionName(action)+'</b>';
    $('mapping').append(row);
  }
  $('help').showModal();
};
function showGestureSettings(){
  show('ms',$('duration').value+' ms');
  show('pointMs',$('pointCooldown').value+' ms');
  show('gestureMs',$('gestureCooldown').value+' ms');
  const {pointMs}=fingerSettings(+$('duration').value,$('fingerLevel').value);
  const vertical=activeAxis()==='vertical';
  show('axisHint',site?.seek?'长视频仍用左右调整进度':vertical?'↑ 上一条　↓ 下一条':'← 上一条　→ 下一条');
  show('fingerParams',(vertical?'上下':'左右')+'指向 · 保持 '+pointMs+' ms'+(+$('duration').value===850 && $('fingerLevel').value==='sensitive'?' · 稳定时最快 80 ms':''));
}
axisSelect.onchange=()=>{
  try{localStorage.setItem('vf-switchAxis',axisSelect.value)}catch{}
  showGestureSettings();settingsChanged();
};
const level=$('fingerLevel');
try{
  const saved=localStorage.getItem('vf-fingerLevel');
  if([...level.options].some(o=>o.value===saved))level.value=saved;
}catch{}
level.onchange=()=>{
  try{localStorage.setItem('vf-fingerLevel',level.value)}catch{}
  showGestureSettings();settingsChanged();
};
showGestureSettings();
for(const id of ['duration','pointCooldown','gestureCooldown']){
  $(id).oninput=()=>{showGestureSettings();settingsChanged()};
}
$('controlMode').onchange=()=>{
  showMode();
  displayRows({});
  const saved=saveSettings();
  if(target!==null)suspend(locked);
  else {engine.arm();resetDecision()}
  if(kind==='demo')setHint(nodOnly()?'模拟点头一次切换。未启用摄像头。':'轮播手势动作。未启用摄像头。');
  else if(!locked)setHint(nodOnly()?nodHint:'已切回手势版，请先放下手。');
  if(!saved)setHint('模式未能保存，请检查浏览器存储设置。');
};
const resetDialog=$('resetDialog');
$('resetSettings').onclick=()=>{
  resetDialog.returnValue='cancel';
  resetDialog.showModal();
};
resetDialog.onclose=async()=>{
  if(resetDialog.returnValue!=='reset')return;
  const button=$('resetSettings');
  button.disabled=true;
  try{
    okEnabled=true;
    applySettings();showMode();
    axisSelect.value='horizontal';level.value='sensitive';
    $('winNext').value='key';
    canSocial=false;canOK=!!site?.social;
    renderPermissions();
    if(target!==null)show('target',targetLabel());
    showGestureSettings();
    const saved=settingsChanged();
    localStorage.removeItem('vf-switchAxis');
    localStorage.removeItem('vf-fingerLevel');
    cameras.reset();
    if(isExtension)await vfAPI.storage.local.remove(['winNext','overlayMode','okEnabled']);
    if(mirror?.site.social)await controlQuick('resetSocial');
    if(!saved)throw Error('Settings not saved');
    setHint('已恢复默认设置。'+(target!==null?'点击「恢复控制」继续。':kind?'设备选择下次启动时生效。':''));
  }catch{
    setHint('部分设置未能重置，请重新打开控制台核对。');
  }finally{button.disabled=false}
};
function displayRows(rows){
  if(nodOnly()){
    $('nodStatus').querySelector('span').textContent=rows.head?.name||(kind?'请自然平视':'等待输入');
    return;
  }
  const r=rows.hand;
  $('hand').querySelector('span').textContent=r?r.name+(r.release?' · 请先放松':
    typeof r.value==='number'?'  '+Math.round(r.value*100)+'%':''):kind?'未检测到':'等待输入';
  $('hand').querySelector('em').style.width=(r?.progress||0)*100+'%';
}
function log(){
  const list=$('events');list.replaceChildren();
  for(const [time,source,names,action,status] of logs.slice(-30).reverse()){
    const el=document.createElement('div');el.className='event';
    for(const [tag,txt] of [['time',time.slice(11,19)],['span',names],['b',action],['span',status]]){
      const node=document.createElement(tag);node.textContent=txt;el.append(node);
    }
    list.append(el);
  }
  $('export').disabled=false;
}
$('export').onclick=()=>{
  const csv=[['本地时间','信号来源','动作','决策','结果','基础保持时间ms','食指保持时间ms'],...logs]
    .map(row=>row.join(',')).join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'}));
  a.download='VisionFlow-'+Date.now()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
async function resolve({action,events},reported){
  const rev=revision;lastResult=performance.now();
  const name=actionName(action)||'指令冲突', symbols={notInterested:'⊘',like:'♡',next:'↓',prev:'↑',save:'☆',clearSocial:'↶',play:'▷',pause:'Ⅱ'};
  const fromNod=events[0]?.mode==='head';
  const entry=[new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,-1),
    labels[kind],events.map(e=>e.name).join(' + '),name,'仅模拟',fromNod?'':$('duration').value,
    fromNod?'':fingerSettings(+$('duration').value,level.value).pointMs];
  logs.push(entry);
  if(reported!==undefined)entry[4]=reported;
  else if(action==='conflict')entry[4]='未执行';
  else if(kind==='camera'&&target!==null){
    if(nodOnly()!==fromNod || (nodOnly() && action!=='next'))return;
    if(isSocial(action)&&!site?.social)entry[4]='仅抖音支持';
    else if(!permitted(action))entry[4]=action==='notInterested'?'未授权，点“不感兴趣未开启”':'未授权，点“点赞收藏未开启”';
    else {
      const token=gen,id=target;entry[4]='发送中';log();
      try{entry[4]=await send(id,action)||'未收到反馈'}
      catch{entry[4]='连接断开';if(id===target && rev===revision){detach();setHint('连接已断开，请刷新视频页后重连。')}}
      if(token!==gen || rev!==revision){log();return}
    }
  }
  lastResult=performance.now();setDecision(name,entry[4],symbols[action]||'!');log();
}
const intent=document.querySelector('.intent');
function renderDecision(state,t,waiting){
  const {result,pending,rows,wait,arming}=state;
  intent.style.removeProperty('--progress');
  if(nodOnly()){
    if(result){resolve(result);return}
    if(t-lastResult>1500)setDecision('点头 → '+actionName('next'),rows.head?.name||'请自然平视');
    return;
  }
  if(arming){setDecision('准备中','请先放松');return}
  if(waiting)setHint(site?.seek?'食指向左后退 10 秒，向右快进 10 秒。':
    activeAxis()==='vertical'?'食指向上指上一条，向下指下一条。':'食指向左指上一条，向右指下一条。');
  if(result){resolve(result);return}
  if(state.away){setDecision('离屏已满 10 秒','回来后请主动播放');return}
  if(site?.social && state.denied.length && !pending.length && !wait){
    const denied=state.denied[0];
    resolve({action:denied.action,events:[denied]});
    return;
  }
  if(pending.length){setDecision(actionName(pending[0].action),'检查动作冲突…');return}
  if(wait>0){
    intent.style.setProperty('--progress',100*wait/state.cooldown+'%');
    return;
  }
  const candidate=Object.values(rows).filter(r=>r?.progress>0 && r.progress<1 &&
    ((!mirror && target===null) || permitted(commandAction(r.name))))
    .sort((a,b)=>b.progress-a.progress)[0];
  if(candidate){
    intent.style.setProperty('--progress',candidate.progress*100+'%');
    setDecision(actionName(commandAction(candidate.name)),candidate.name+' · 保持中');return;
  }
  if(site?.social && (mirror || target!==null)){
    const blocked=!permitted(commandAction(rows.hand?.name)) && rows.hand;
    if(blocked){
      const label=commandAction(blocked.name)==='notInterested'?'不感兴趣':'点赞收藏';
      setDecision('已识别'+blocked.name,mirror?'点“开启'+label+'”授权':'点“'+label+'未开启”授权');return;
    }
  }
  if(t-lastResult>1800)setDecision(!mirror && target===null?'等待动作':'可以操作',
    rows.hand?.release?'请先放松':!mirror && target===null?'仅模拟':'已就绪');
}
function draw(frame={},media=video){
  ctx.clearRect(0,0,W,H);
  if(kind==='mirror'||kind==='camera'||kind==='file'||kind==='image'){
    const mw=media.videoWidth||media.naturalWidth||media.width,mh=media.videoHeight||media.naturalHeight||media.height;
    const scale=Math.min(W/mw,H/mh);
    const w=mw*scale,h=mh*scale,x=(W-w)/2,y=(H-h)/2;
    ctx.save();
    if(kind==='camera'||kind==='mirror'){ctx.translate(W,0);ctx.scale(-1,1)}
    ctx.drawImage(media,x,y,w,h);
    if(frame.points){
      if(frame.hand?.pointing){
        const tip=frame.points[8];
        ctx.beginPath();ctx.arc(tip.x*w+x,tip.y*h+y,11,0,Math.PI*2);
        ctx.fillStyle='#ffe085';ctx.fill();
      }
      ctx.strokeStyle='#7effd2';ctx.lineWidth=3;
      for(const finger of [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[17,0]]){
        ctx.beginPath();
        for(const i of finger){const p=frame.points[i];ctx.lineTo(p.x*w+x,p.y*h+y)}
        ctx.stroke();
      }
    }
    ctx.restore();return;
  }
  const grad=ctx.createRadialGradient(427,235,5,427,235,355);
  grad.addColorStop(0,'#173e42');grad.addColorStop(1,'#0a131c');
  ctx.fillStyle=grad;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#244047';
  for(let i=4;i<W;i+=24)for(let j=4;j<H;j+=24)ctx.fillRect(i,j,2,2);
  if(nodOnly()){
    ctx.save();ctx.translate(410,261);ctx.lineWidth=6;
    ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle='#76eed1';
    ctx.beginPath();ctx.moveTo(-84,151);ctx.lineTo(-84,84);
    ctx.bezierCurveTo(-210,-28,-103,-191,20,-143);
    ctx.quadraticCurveTo(81,-121,87,-56);
    for(const [x,y] of [[116,2],[85,9],[82,53],[28,58],[28,151]])ctx.lineTo(x,y);
    ctx.stroke();
    ctx.beginPath();ctx.arc(50,-43,6,0,Math.PI*2);ctx.fillStyle='#ffe085';ctx.fill();
    ctx.strokeStyle='#ffe085';ctx.beginPath();ctx.moveTo(134,-94);
    ctx.quadraticCurveTo(204,-40,187,53);ctx.lineTo(164,22);
    ctx.moveTo(187,53);ctx.lineTo(218,30);ctx.stroke();ctx.restore();
    return;
  }
  const points=[[439,426],[360,378],[311,337],[269,302],[244,258],
    [366,235],[351,167],[340,119],[330,80],[423,218],[424,140],[425,89],[426,48],
    [478,231],[493,163],[502,116],[510,80],[522,259],[549,209],[565,177],[579,148]];
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const path of [[0,5,9,13,17,0],[0,1,2,3,4],[5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20],[1,5]]){
    ctx.beginPath();
    for(const i of path)ctx.lineTo(...points[i]);
    if(path[0]===0 && path[1]===5){ctx.fillStyle='#1d5756';ctx.fill()}
    ctx.strokeStyle='#60cfbb';ctx.lineWidth=5;ctx.stroke();
  }
  points.forEach(([x,y],i)=>{
    ctx.beginPath();ctx.arc(x,y,i%4===0?9:6,0,2*Math.PI);
    ctx.fillStyle=i===8?'#ffe085':'#a0ffed';ctx.fill();
  });
  ctx.strokeStyle='#699d99';ctx.lineWidth=2;
  for(const x of [-1,1])for(const y of [-1,1]){
    ctx.beginPath();ctx.moveTo(424+x*192,260+y*174);ctx.lineTo(424+x*192,260+y*202);
    ctx.lineTo(424+x*164,260+y*202);ctx.stroke();
  }
}
function demoFrame(ms){
  if(nodOnly()){
    const pitch=Math.max(0,5.4-Math.abs(ms%3300-1250)*.016);
    return {head:{pitch,yaw:0}};
  }
  const period=Math.max(3700,2250+Math.max(+$('pointCooldown').value,+$('gestureCooldown').value));
  if(ms%period>=2150)return {};
  const stage=Math.floor(ms/period)%7;
  if(stage<2)return {hand:{x:.5,y:.6,pointing:true,direction:commandsForAxis(activeAxis())[stage][1]}};
  return {hand:{label:['Open_Palm','Closed_Fist','Thumb_Up','Victory','Thumb_Down'][stage-2],x:.5,score:.94}};
}
function stop(message){
  models?.resetAssist();
  ++gen;cancelAnimationFrame(raf);detach();kind='';
  if(vfc!=null)video.cancelVideoFrameCallback(vfc);
  vfc=null;$('backend').disabled=false;show('timing','停止识别后可切换');
  stream?.getTracks().forEach(t=>t.stop());stream=null;
  showCamera();
  video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
  if(url)URL.revokeObjectURL(url);url=null;
  show('camera','开启摄像头');$('camera').classList.remove('stop');
  show('source','待机');show('fps','— FPS');show('screenLabel',nodOnly()?'点头示意':'手势示意');
  setDecision('等待输入');displayRows({});draw();setHint(message||'识别在本机完成，画面不会上传或保存。');
}
async function start(type,file){
  stop();kind=type;const token=gen;
  show('camera','停止识别');$('camera').classList.add('stop');show('source',labels[type]);
  try{
    if(type==='camera' && isExtension && !panelOnly){
      await vfAPI.runtime.sendMessage({channel:'vf-control',op:'studio'});
      if(token!==gen)return;
    }
    if(type!=='demo'){
      setHint('正在加载本地 MediaPipe 模型…');
      $('backend').disabled=true;
      if(modelPromise && modelBackend!==$('backend').value)releaseModels();
      modelBackend=$('backend').value;
      models=await (modelPromise??=loadModels(modelBackend));
      if(token!==gen)return;
      show('timing',models.delegate+' · 已就绪');
      if(type==='image'){
        const img=new Image();
        img.src=url=URL.createObjectURL(file);
        await img.decode();
        if(token!==gen)return;
        const data=models.detect(img,performance.now(),{...enabled,nodOnly:nodOnly(),switchAxis:activeAxis()});
        const {rows}=engine.update(data,0,enabled,+$('duration').value,gestureOptions());
        displayRows(rows);draw(data,img);
        show('screenLabel','单帧检测 · 不触发指令');
        if(nodOnly()){
          setDecision(data.head?'已检测到人脸':'未检测到人脸','单帧预览');
          setHint('单张图片无法判断点头，请使用摄像头或视频。');return;
        }
        const found=Object.values(rows).filter(r=>commandAction(r?.name));
        setDecision(found.map(r=>r.name).join(' + ')||'未发现静态指令','单帧预览');
        setHint('手部关键点 '+(data.points?.length||0)+' 个。图片不参与时序判断。');
        return;
      }
      if(!nodOnly() && +$('duration').value===850 && (target===null||canSocial))models.warmThumb();
      if(type==='camera'){
        setHint('请允许本窗口使用摄像头');
        showCamera('正在连接…');
        const s=await openCamera();
        if(token!==gen){s.getTracks().forEach(t=>t.stop());return}
        stream=s;video.srcObject=s;
        showCamera(s.getVideoTracks()[0].label||'相机已连接');
        s.getVideoTracks()[0].onended=()=>{if(token===gen)stop('摄像头已断开')};
      } else video.src=url=URL.createObjectURL(file);
      await video.play();if(token!==gen)return;
      show('screenLabel','本地识别');setHint(type==='camera'?(isExtension?'当前仅模拟，可连接视频页。':'本地预览中，控制网页请用扩展。'):'本地视频仅模拟，播放完毕后自动停止。');
    }else{
      setHint(nodOnly()?'模拟点头一次切换。未启用摄像头。':'轮播所选食指指向、张掌、握拳、竖拇指、比 V 和拇指朝下。未启用模型。');
      show('screenLabel','模拟信号 · 非实测');
    }
    let last=-1000,vt=-1,frames=0,begin=performance.now(),fpsAt=begin,cost=0;
    const frameSync=type!=='demo'&&typeof video.requestVideoFrameCallback==='function';
    if(type==='file')video.onended=()=>{if(token===gen)stop('视频识别已结束，可查看或导出指令记录。')};
    function loop(){
      if(token!==gen)return;
      const t=performance.now();
      if(video.ended && type==='file'){stop('视频识别已结束，可查看或导出指令记录。');return}
      if(type==='demo'?t-last>48:(video.readyState>=2 && (frameSync||vt!==video.currentTime))){
        vt=video.currentTime;last=t;
        try{
          const autoPause=!nodOnly() && type==='camera' && $('autoPause').checked && !locked;
          const frame=type==='demo'?demoFrame(t-begin):models.detect(video,t,{nodOnly:nodOnly(),hand:true,thumbRecovery:target===null||canSocial,roiHold:+$('duration').value,mediaMs:type==='file'?vt*1000:t,playbackAssist:$('playbackAssist').checked,attention:autoPause,switchAxis:activeAxis()});
          cost+=performance.now()-t;
          draw(frame);
          {
            const waiting=engine.arming;
            const state=engine.update(frame,type==='file'?vt*1000:t,enabled,+$('duration').value,
              {...gestureOptions(),autoPause,allowSocial:target===null||canSocial,allowNotInterested:target===null||canOK});
            displayRows(state.rows);
            if(!locked)renderDecision(state,t,waiting);
          }
          frames++;
          if(t-fpsAt>=1000){
            show('fps',Math.round(1000*frames/(t-fpsAt))+' FPS');
            if(type!=='demo')show('timing',models.delegate+' · 平均推理 '+(cost/frames).toFixed(1)+' ms');
            frames=0;cost=0;fpsAt=t;
          }
        }catch(e){console.error(e);stop('识别失败，请检查模型与视频格式。');return}
      }
      if(frameSync)vfc=video.requestVideoFrameCallback(loop);
      else raf=requestAnimationFrame(loop);
    }
    if(frameSync)vfc=video.requestVideoFrameCallback(loop);
    else loop();
  }catch(e){
    if(token!==gen)return;
    if(!models)modelPromise=null;
    console.error(e);
    stop((type==='camera'&&cameraHelp(e.name))||(e.name==='NotSupportedError'?'当前视频格式无法解码，请尝试 MP4 或 WebM。':'初始化失败，请检查本地资源或浏览器权限。'));
  }
}
$('camera').onclick=()=>mirror?controlQuick('stop'):kind?stop():start('camera');
$('demo').onclick=()=>start('demo');
$('file').onclick=()=>$('upload').click();
$('upload').onchange=e=>{const file=e.target.files[0];if(file)start(file.type.startsWith('image/')?'image':'file',file);e.target.value=''};
window.addEventListener('pagehide',()=>{endPreview();stop();models?.close()});
showMode();

function controlQuick(op){
  if(mirror)return vfAPI.runtime.sendMessage({channel:'vf-control',op,session:mirror.id});
}
function requestPreview(){
  previewChannel?.postMessage({op:document.hidden?'hide':'watch'});
}
function endPreview(){
  if(!mirror)return;
  clearInterval(heartbeat);
  previewChannel.postMessage({op:'hide'});
  previewChannel.close();previewChannel=null;mirror=null;
  $('file').disabled=$('demo').disabled=false;
  $('quickOK').hidden=$('quickSocial').hidden=true;
  document.body.classList.remove('mirroring');
}
function showQuick(run){
  if(!run){
    if(mirror){endPreview();stop('后台识别已停止。')}
    return;
  }
  if(run.id!==mirror?.id){
    endPreview();stop();kind='mirror';mirror=run;site=run.site;showGestureSettings();
    document.body.classList.add('live','mirroring');
    show('source','后台摄像头');show('screenLabel','正在连接预览…');
    showCamera('正在连接…');
    show('camera','停止后台');$('camera').classList.add('stop');
    show('mode','已连接'+site.name);show('connect','收起控制台');
    $('quickOK').hidden=$('quickSocial').hidden=!site.social;
    $('file').disabled=$('demo').disabled=$('backend').disabled=true;
    setHint('调整后自动生效。收起或关闭小窗，后台识别会继续运行。');
    previewChannel=new BroadcastChannel('vf-panel-'+run.id);
    previewChannel.onmessage=({data})=>{
      if(data.op==='result'){resolve(data.result,data.status);return}
      if(data.op!=='frame')return;
      try{
        draw(data.frame,data.image);
        showCamera(data.cameraLabel||'相机已连接');
        show('screenLabel','后台识别 · 实时预览');
        show('fps',data.fps?data.fps+' FPS':'预热中');
        show('timing',data.delegate+' · 推理 '+data.cost+' ms');
        displayRows(data.state.rows);
        // The offscreen engine alone dispatches actions. This view only renders progress.
        renderDecision({...data.state,result:null,denied:[]},performance.now(),false);
      }finally{data.image.close()}
    };
    requestPreview();heartbeat=setInterval(requestPreview,600);
  }
  mirror=run;canSocial=!nodOnly() && run.social;canOK=!nodOnly() && !!run.allowOK;
  show('target',targetLabel());
  show('quickOK',canOK?'关闭不感兴趣':'开启不感兴趣');
  show('quickSocial',canSocial?'关闭点赞收藏':'开启点赞收藏');
}
if(panelOnly){
  setHint('兼容模式 · 开启摄像头后点击“连接视频页”。使用时请保留此小窗。');
  vfAPI.tabs.onRemoved.addListener(id=>{if(target===id)stop('视频页已关闭。')});
  vfAPI.tabs.onUpdated.addListener((id,change)=>{
    if(target===id && (change.status==='loading'||(change.url && vfSite(change.url)?.name!==site.name)))stop('视频页已变更，请重新连接。');
  });
  vfAPI.tabs.onActivated.addListener(async()=>{
    const id=target;
    if(id===null)return;
    const tab=await vfAPI.tabs.get(id).catch(()=>null);
    if(target===id && !tab?.active)stop('视频页已切换。');
  });
}else if(isExtension){
  $('quickOK').onclick=()=>controlQuick('toggleOK');
  $('quickSocial').onclick=()=>controlQuick('social');
  document.addEventListener('visibilitychange',requestPreview);
  vfAPI.storage.session.onChanged.addListener(changes=>{
    if(changes.camera)showQuick(changes.camera.newValue);
  });
  setHint(new URLSearchParams(location.search).get('hint')||'在支持的视频页点击视动图标可启动后台识别。');
  showQuick((await vfAPI.storage.session.get('camera')).camera);
}
