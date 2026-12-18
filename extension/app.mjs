import {actions, modes, commands, Fusion, neutralProfile, likeSettings, fingerSettings, isSocial} from './engine.mjs';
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
const mesh=await (await fetch('mesh.json')).json();
const engine=new Fusion(), enabled={face:true,head:true,hand:true}, logs=[];
const icons={
 face:'M4 9V5h4 M16 5h4v4 M20 15v4h-4 M8 19H4v-4 M9 10v1 M15 10v1 M9 14q3 3 6 0',
 head:'M8 21v-3q-6-4-3-11 3-6 10-4 4 1 4 6l2 4h-3v4q0 2-5 1v3 M13 9h1',
 hand:'M6 14V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v8q-1 6-6 6-4 0-6-3l-4-6q0-3 4 1'
};
let kind='', gen=0, url, stream, models, modelPromise, raf, vfc, target=null, canSocial=false;
let mirror=null,previewChannel,heartbeat;
let locked=false, baseline, calibration, revision=0, lastResult=-Infinity;
const isExtension=!!globalThis.chrome?.runtime?.id;
$('backend').onchange=()=>{
  modelPromise?.then(m=>m.close(),()=>{});
  modelPromise=models=null;
};
const labels={mirror:'后台摄像头',camera:'摄像头',file:'本地视频',demo:'模拟信号',image:'图片测试'};
const setHint=s=>$('hint').textContent=s;
const show=(id,value)=>$(id).textContent=value;
if(!isExtension)show('connect','连接说明');
const send=(id,action)=>chrome.tabs.sendMessage(id,{type:'visionflow',action});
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
  show('mode',locked?'控制已暂停':'已连接抖音');
  setDecision(locked?'控制已暂停':'请恢复自然姿态',locked?'仅预览':'准备中');
  setHint(locked?'已暂停发送指令，调整完成后点击恢复控制。':'放下手，保持自然表情片刻即可开始控制。');
}
$('lock').onclick=()=>suspend(!locked);
function saveSettings(){
  if(!isExtension)return;
  localStorage.setItem('vf-settings',JSON.stringify({enabled,hold:+$('duration').value,autoPause:$('autoPause').checked,backend:$('backend').value}));
}
if(isExtension){
  if(/^Win/i.test(navigator.platform)||navigator.userAgentData?.platform==='Windows'){
    const method=$('winNext');
    const prefs=await chrome.storage.local.get('winNext');
    method.value=prefs.winNext==='button'?'button':'key';
    method.onchange=async()=>{
      await chrome.storage.local.set({winNext:method.value});
      setHint('已保存，下次切换视频时生效。');
    };
    $('winOptions').hidden=false;
  }
  const prefs=JSON.parse(localStorage.getItem('vf-settings')||'{}');
  $('autoPause').checked=prefs.autoPause!==false;
  if(prefs.enabled)Object.assign(enabled,prefs.enabled);
  if(prefs.hold){$('duration').value=prefs.hold;show('ms',prefs.hold+' ms')}
  if(prefs.backend)$('backend').value=prefs.backend;
  $('backend').addEventListener('change',saveSettings);
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(sender.id!==chrome.runtime.id || sender.tab)return;
    if(msg.type==='vf-release'){
      if(kind==='camera')stop('已切换到后台控制，可关闭此窗口。');
      reply(true);
    }
    if(msg.type==='vf-error')setHint(new URLSearchParams(msg.query).get('hint'));
  });
}
$('autoPause').onchange=()=>settingsChanged();
function settingsChanged(){
  saveSettings();
  if(target!==null)suspend(true);
  else {engine.reset();resetDecision()}
}
function detach(){
  target=null;canSocial=false;engine.reset();locked=false;resetDecision();
  $('checks').hidden=true;$('lock').hidden=true;document.body.classList.remove('locked');
  document.body.classList.remove('live');show('mode','模拟模式');
  show('target','仅显示识别结果');show('connect',isExtension?'连接抖音':'连接说明');
}
$('connect').onclick=async()=>{
  if(mirror){window.close();return}
  if(target!==null){detach();setHint('已断开连接');return}
  if(!isExtension){setHint('用 Chrome 打开 chrome://extensions，开启开发者模式并加载解压后的 extension 文件夹。');return}
  if(kind!=='camera'||!stream){setHint('请先开启摄像头。演示和视频文件只能模拟。');return}
  const token=gen, rev=revision;
  if(calibration)return;
  try {
    const tabs=await chrome.tabs.query({url:'https://www.douyin.com/*',active:true});
    if(tabs.length!==1){setHint('请只保留一个前台抖音推荐页，再点击连接');return}
    const id=tabs[0].id;
    const status=await send(id,'probe');
    if(status!=='已连接'){setHint(status);return}
    if(gen===token && rev===revision)confirmAccess(id);
  }catch{setHint('请刷新抖音标签页后重试连接')}
};
function confirmAccess(id){
  const dialog=$('confirm'),rev=revision;
  if(dialog.open)return;
  $('social').checked=canSocial;dialog.returnValue='cancel';
  dialog.onclose=()=>{
    if(dialog.returnValue!=='ok'||rev!==revision)return;
    target=id;canSocial=$('social').checked;
    document.body.classList.add('live');
    show('target',canSocial?'允许点赞和收藏':'仅播放与切换');show('connect','断开');
    $('permissions').classList.toggle('allowed',canSocial);
    show('permissions',canSocial?'点赞收藏已开启':'点赞收藏未开启');
    $('checks').hidden=$('lock').hidden=false;suspend(false);
  };
  dialog.showModal();
}
$('permissions').onclick=()=>{
  if(target===null||calibration)return;
  suspend(true);
  confirmAccess(target);
};
for(const [id,action] of [['tryPrev','prev'],['tryNext','next']]){
  $(id).onclick=async()=>{
    if(target===null||locked||calibration||kind!=='camera')return;
    const rev=revision;
    $('tryPrev').disabled=$('tryNext').disabled=true;
    engine.reset();engine.until=performance.now()+1400;
    setDecision(actions[action],'手动测试中');
    await resolve({action,events:[{name:'手动测试'}]});
    if(rev===revision)$('tryPrev').disabled=$('tryNext').disabled=false;
  };
}
for(const [key,name] of Object.entries(modes)){
  const btn=document.createElement('button');btn.className='channel';btn.id=key;
  btn.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[key]+'"/></svg>'+name+'<span>等待输入</span><i></i><em></em>';
  btn.setAttribute('aria-pressed','true');
  btn.onclick=()=>{
    if(enabled[key] && Object.values(enabled).filter(Boolean).length===1){
      setHint('至少保留一个识别通道，或点击停止识别。');return;
    }
    enabled[key]=!enabled[key];applyChannels();
  };
  $('channels').append(btn);
}
const presets=[...document.querySelectorAll('[data-use]')];
function applyChannels(initial=false){
  if(calibration)finishCalibration('已取消校准。');
  for(const key in enabled)$(key).setAttribute('aria-pressed',enabled[key]);
  const selected=Object.keys(enabled).filter(k=>enabled[k]).join(' ');
  for(const btn of presets)btn.setAttribute('aria-pressed',btn.dataset.use===selected);
  $('calibrate').hidden=!(stream||mirror)||!enabled.face;
  if(!initial)settingsChanged();
  displayRows({});
  if(target===null && kind==='camera')setHint('通道已更新，当前仅预览识别结果。');
}
for(const btn of presets)btn.onclick=()=>{
  for(const key in enabled)enabled[key]=btn.dataset.use.split(' ').includes(key);
  applyChannels();
};
applyChannels(true);

function finishCalibration(message){
  previewChannel?.postMessage({op:'finish',baseline});
  calibration=null;
  $('permissions').disabled=false;$('connect').disabled=false;
  $('lock').disabled=false;
  $('calibrate').classList.toggle('done',!!baseline);
  show('calibrate',baseline?'已校准 · 重置':'校准表情');
  settingsChanged();
  setHint(message+(target!==null?' 点击恢复控制后生效。':''));
}
$('calibrate').onclick=()=>{
  if(calibration){finishCalibration('校准已取消。');return}
  if(baseline){baseline=undefined;finishCalibration('已恢复默认表情阈值。');return}
  settingsChanged();
  previewChannel?.postMessage({op:'calibrate'});
  calibration={start:performance.now(),samples:[]};
  $('permissions').disabled=$('connect').disabled=$('lock').disabled=true;
  show('calibrate','取消校准');
  setHint('请正视镜头，放松面部并保持两秒。');
};
function collectNeutral(face,t){
  const c=calibration;
  if(t-c.start>9000){finishCalibration('校准超时，请检查光线和面部位置后重试。');return}
  if(!face || t-c.last>350){c.samples=[];c.since=null}
  if(!face){setDecision('请正视镜头','未检测到人脸');return}
  c.since??=t;c.last=t;c.samples.push(face);
  setDecision('保持自然表情',Math.max(0,(2000-t+c.since)/1000).toFixed(1)+' 秒');
  if(t-c.since>=2000 && c.samples.length>=10){
    baseline=neutralProfile(c.samples)||undefined;
    finishCalibration(baseline?'已按自然表情调整阈值，本次摄像头会话有效。':'表情变化较大，请放松后重试。');
  }
}
for(const [mode,name,action] of commands){
  const row=document.createElement('div');row.innerHTML='<span>'+modes[mode]+' · '+name+'</span><b>'+actions[action]+'</b>';
  $('mapping').append(row);
}
$('guide').onclick=()=>$('help').showModal();
const gestureOptions=()=>({smileLevel:$('smileLevel').value,nodLevel:$('nodLevel').value,fingerLevel:$('fingerLevel').value});
function showGestureSettings(){
  const {smileMs,nod}=likeSettings(+$('duration').value,gestureOptions());
  show('likeParams',smileMs+' ms / '+nod.angle+'°');
  const {pointMs}=fingerSettings(+$('duration').value,$('fingerLevel').value);
  show('fingerParams','左右指向 · 保持 '+pointMs+' ms');
}
for(const id of ['smileLevel','nodLevel','fingerLevel']){
  const el=$(id);
  try{
    const saved=localStorage.getItem('vf-'+id);
    if([...el.options].some(o=>o.value===saved))el.value=saved;
  }catch{}
  el.onchange=()=>{
    try{localStorage.setItem('vf-'+id,el.value)}catch{}
    showGestureSettings();settingsChanged();
  };
}
showGestureSettings();
$('duration').oninput=()=>{show('ms',$('duration').value+' ms');showGestureSettings();settingsChanged()};
function displayRows(rows){
  for(const key in enabled){
    const r=rows[key],value=r?.value;
    $(key).querySelector('span').textContent=!enabled[key]?'已关闭':r?
      r.name+(value!==undefined?'  '+(typeof value==='number'?Math.round(value*100)+'%':value):''):kind?'未检测到':'等待输入';
    if(enabled[key] && r?.release)$(key).querySelector('span').textContent=r.name+' · 请先放松';
    if(enabled[key] && r?.smile!==undefined)$(key).querySelector('span').textContent=
      '微笑 '+Math.round(r.smile*100)+'% / 门槛 '+Math.round(r.threshold*100)+'%';
    $(key).querySelector('em').style.width=(r?.progress||0)*100+'%';
  }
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
  const csv=[['本地时间','信号来源','动作','决策','结果','基础保持时间ms','开启通道','微笑保持时间ms','微笑门槛%','点头幅度°'],...logs]
    .map(row=>row.join(',')).join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'}));
  a.download='VisionFlow-'+Date.now()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
async function resolve({action,events},reported){
  const rev=revision;lastResult=performance.now();
  const name=actions[action]||'指令冲突', symbols={like:'♡',next:'↓',prev:'↑',save:'☆',clearSocial:'↶',play:'▷',pause:'Ⅱ'};
  const entry=[new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,-1),
    labels[kind],events.map(e=>e.name).join(' + '),name,'仅模拟',$('duration').value,
    Object.keys(enabled).filter(k=>enabled[k]).map(k=>modes[k]).join('+')];
  const cfg=likeSettings(+$('duration').value,{...gestureOptions(),baseline});
  entry.push(cfg.smileMs,Math.round(cfg.threshold*100),cfg.nod.angle);
  logs.push(entry);
  if(reported!==undefined)entry[4]=reported;
  else if(action==='conflict')entry[4]='未执行';
  else if(kind==='camera'&&target!==null){
    if(isSocial(action)&&!canSocial)entry[4]='未授权，点“点赞收藏未开启”';
    else {
      const token=gen,id=target;entry[4]='发送中';log();
      try{entry[4]=await send(id,action)||'未收到反馈'}
      catch{entry[4]='连接断开';if(id===target && rev===revision){detach();setHint('连接已断开，请刷新抖音推荐页后重连。')}}
      if(token!==gen || rev!==revision){log();return}
    }
  }
  lastResult=performance.now();setDecision(name,entry[4],symbols[action]||'!');log();
}
const byName=new Map(commands.map(([,name,action])=>[name,action]));
const intent=document.querySelector('.intent');
function renderDecision(state,t,waiting){
  const {result,pending,rows,wait,arming}=state;
  intent.style.removeProperty('--progress');
  if(arming){setDecision('准备中','请先放松');return}
  if(waiting)setHint(!enabled.face?'表情已关闭，微笑不会点赞。切回全部通道后点恢复控制。':
    canSocial?'微笑保持至进度条满可点赞。食指向右指下一条，向左指上一条。':'食指向右指下一条，向左指上一条。微笑点赞需单独开启。');
  if(result){resolve(result);return}
  if(state.away){setDecision('离屏已满 10 秒','回来后请主动播放');return}
  if(state.denied.length && !pending.length && !wait){
    const denied=state.denied[0];
    resolve({action:denied.action,events:[denied]});
    return;
  }
  if(pending.length){setDecision(actions[pending[0].action],'检查动作冲突…');return}
  if(wait>0){
    intent.style.setProperty('--progress',100*wait/state.cooldown+'%');
    return;
  }
  const candidate=Object.values(rows).filter(r=>r?.progress>0 && r.progress<1 &&
    ((!mirror && target===null) || canSocial || !isSocial(byName.get(r.name))))
    .sort((a,b)=>b.progress-a.progress)[0];
  if(candidate){
    intent.style.setProperty('--progress',candidate.progress*100+'%');
    setDecision(actions[byName.get(candidate.name)],candidate.name+' · 保持中');return;
  }
  if((mirror || target!==null) && !canSocial){
    const blocked=[rows.hand,rows.face].find(r=>isSocial(byName.get(r?.name)));
    if(blocked){
      setDecision('已识别'+blocked.name,mirror?'点“开启点赞收藏”授权':'点“点赞收藏未开启”授权');return;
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
    ctx.fillStyle='#8cffe6';
    for(const p of (enabled.face||enabled.head?frame.mesh:[])||[])ctx.fillRect(p.x*w+x,p.y*h+y,2,2);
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
  const angle=-.39+(frame.head?.yaw||0)*.013;
  const pts=mesh.v.map(([x,y,z])=>[442+22*(x*Math.cos(angle)+z*Math.sin(angle)),245-22*y,z]);
  ctx.lineWidth=1;
  for(const face of mesh.e){
    ctx.beginPath();
    for(const i of face)ctx.lineTo(...pts[i].slice(0,2));
    ctx.closePath();ctx.strokeStyle='rgba(89,225,200,'+Math.max(.05,pts[face[0]][2]*.045)+')';ctx.stroke();
  }
  ctx.fillStyle='#abffed';
  for(const [x,y,z] of pts)if(z>1)ctx.fillRect(x-1.4,y-1.4,2.8,2.8);
  ctx.strokeStyle='#699d99';ctx.lineWidth=2;
  for(const x of [-1,1])for(const y of [-1,1]){
    ctx.beginPath();ctx.moveTo(424+x*192,260+y*174);ctx.lineTo(424+x*192,260+y*202);
    ctx.lineTo(424+x*164,260+y*202);ctx.stroke();
  }
}
function demoFrame(ms){
  const stage=Math.floor(ms/3700)%7, u=ms%3700;
  const f={face:{},head:{pitch:0,yaw:0}};
  if(u<2150){
    if(stage===0||stage===4)f.face={mouthSmileLeft:.91,mouthSmileRight:.89};
    if(stage===1)f.head.yaw=25*Math.sin(u*.009);
    if(stage===2)f.hand={label:'Open_Palm',score:.94,x:.46};
    if(stage===3)f.hand={label:'Closed_Fist',score:.91,x:.45};
    if(stage>=5)f.hand={x:.5,y:.65,pointing:true,direction:stage===5?'食指向右':'食指向左'};
    if(stage===4)f.hand={label:'Closed_Fist',score:.91,x:.45};
  }
  return f;
}
function stop(message){
  ++gen;cancelAnimationFrame(raf);detach();kind='';
  calibration=baseline=undefined;
  $('permissions').disabled=$('connect').disabled=$('lock').disabled=false;
  $('calibrate').hidden=true;$('calibrate').classList.remove('done');show('calibrate','校准表情');
  if(vfc!=null)video.cancelVideoFrameCallback(vfc);
  vfc=null;$('backend').disabled=false;show('timing','停止识别后可切换');
  stream?.getTracks().forEach(t=>t.stop());stream=null;
  showCamera();
  video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
  if(url)URL.revokeObjectURL(url);url=null;
  show('camera','开启摄像头');$('camera').classList.remove('stop');
  show('source','待机');show('fps','— FPS');show('screenLabel','面部网格示意');
  setDecision('等待输入');displayRows({});draw();setHint(message||'识别在本机完成，画面不会上传或保存。');
}
async function start(type,file){
  stop();kind=type;const token=gen;
  show('camera','停止识别');$('camera').classList.add('stop');show('source',labels[type]);
  try{
    if(type==='camera' && isExtension){
      await chrome.runtime.sendMessage({channel:'vf-control',op:'studio'});
      if(token!==gen)return;
    }
    if(type!=='demo'){
      setHint('正在加载本地 MediaPipe 模型…');
      $('backend').disabled=true;
      models=await (modelPromise??=loadModels($('backend').value));
      if(token!==gen)return;
      show('timing',models.delegate+' · 已就绪');
      if(type==='image'){
        const img=new Image();
        img.src=url=URL.createObjectURL(file);
        await img.decode();
        if(token!==gen)return;
        const data=models.detect(img,performance.now(),enabled);
        const {rows}=engine.update(data,0,enabled,+$('duration').value,gestureOptions());
        displayRows(rows);draw(data,img);
        show('screenLabel','单帧检测 · 不触发指令');
        const found=Object.values(rows).filter(r=>byName.has(r?.name));
        setDecision(found.map(r=>r.name).join(' + ')||'未发现静态指令','单帧预览');
        setHint('人脸关键点 '+(data.mesh?.length||0)+' 个，手部关键点 '+(data.points?.length||0)+' 个。图片不参与时序判断。');
        return;
      }
      if(type==='camera'){
        setHint('请允许本窗口使用摄像头');
        showCamera('正在连接…');
        const s=await openCamera();
        if(token!==gen){s.getTracks().forEach(t=>t.stop());return}
        stream=s;video.srcObject=s;$('calibrate').hidden=!enabled.face;
        showCamera(s.getVideoTracks()[0].label||'相机已连接');
        s.getVideoTracks()[0].onended=()=>{if(token===gen)stop('摄像头已断开')};
      } else video.src=url=URL.createObjectURL(file);
      await video.play();if(token!==gen)return;
      show('screenLabel','本地识别');setHint(type==='camera'?(isExtension?'当前仅模拟，可连接抖音推荐页。':'本地预览中，控制抖音请用扩展。'):'本地视频仅模拟，播放完毕后自动停止。');
    }else{
      setHint('使用合成信号轮播微笑、摇头、举掌、握拳、冲突和食指左右指向。未启用模型。');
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
          const autoPause=type==='camera' && $('autoPause').checked && !locked;
          const frame=type==='demo'?demoFrame(t-begin):models.detect(video,t,autoPause?{...enabled,head:true}:enabled);
          cost+=performance.now()-t;
          draw(frame);
          if(calibration)collectNeutral(frame.face,t);
          else {
            const waiting=engine.arming;
            const state=engine.update(frame,type==='file'?vt*1000:t,enabled,+$('duration').value,
              {...gestureOptions(),baseline,autoPause,allowSocial:target===null||canSocial});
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
draw();

function controlQuick(op){
  if(mirror)return chrome.runtime.sendMessage({channel:'vf-control',op,session:mirror.id});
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
  $('quickSocial').hidden=true;
  document.body.classList.remove('mirroring');
}
function showQuick(run){
  if(!run){
    if(mirror){endPreview();stop('后台识别已停止。')}
    return;
  }
  if(run.id!==mirror?.id){
    endPreview();stop();kind='mirror';mirror=run;
    document.body.classList.add('live','mirroring');
    show('source','后台摄像头');show('screenLabel','正在连接预览…');
    showCamera('正在连接…');
    show('camera','停止后台');$('camera').classList.add('stop');
    show('mode','已连接抖音');show('connect','收起控制台');
    $('quickSocial').hidden=false;
    $('file').disabled=$('demo').disabled=$('backend').disabled=true;
    $('calibrate').hidden=!enabled.face;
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
        if(calibration){collectNeutral(data.frame.face,performance.now());return}
        if(!data.state)return;
        baseline=data.baseline;
        $('calibrate').classList.toggle('done',!!baseline);
        show('calibrate',baseline?'已校准 · 重置':'校准表情');
        displayRows(data.state.rows);
        // The offscreen engine alone dispatches actions. This view only renders progress.
        renderDecision({...data.state,result:null,denied:[]},performance.now(),false);
      }finally{data.image.close()}
    };
    requestPreview();heartbeat=setInterval(requestPreview,600);
  }
  mirror=run;canSocial=run.social;
  show('target',canSocial?'允许点赞和收藏':'仅播放与切换');
  show('quickSocial',canSocial?'关闭点赞收藏':'开启点赞收藏');
}
if(isExtension){
  $('quickSocial').onclick=()=>controlQuick('social');
  document.addEventListener('visibilitychange',requestPreview);
  chrome.storage.session.onChanged.addListener(changes=>{
    if(changes.camera)showQuick(changes.camera.newValue);
  });
  setHint(new URLSearchParams(location.search).get('hint')||'在抖音页点击视动图标可启动后台识别。');
  showQuick((await chrome.storage.session.get('camera')).camera);
}
