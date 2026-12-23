import {loadModels} from './vision.mjs';
import {Fusion,switchAxis,readControlSettings} from './engine.mjs';
import {openCamera,cameraHelp} from './camera.mjs';

// Only the extension worker starts capture. A visible extension popup can request a local preview.
let site,session,frames=0,social=false,allowOK=false,track;
const engine=new Fusion();
const notify=(op,data={})=>chrome.runtime.sendMessage({channel:'vf-worker',op,session,...data});
function settings(){
  return {
    ...readControlSettings(),
    switchAxis:switchAxis(localStorage.getItem('vf-switchAxis'),site),
    fingerLevel:localStorage.getItem('vf-fingerLevel')||'sensitive'
  };
}
let activeModels;
let config=settings(),preview,watchUntil=0,lastPreview=-Infinity;
function livePreview(){
  const channel=new BroadcastChannel('vf-panel-'+session);
  channel.onmessage=({data})=>{
    if(data.op==='watch')watchUntil=performance.now()+1600;
    if(data.op==='hide')watchUntil=0;
  };
  return channel;
}
function publish(canvas,frame,state,t,delegate,fps,cost){
  if(t>=watchUntil || t-lastPreview<90)return;
  lastPreview=t;
  // A preview is a copy, never a second camera or a second command source.
  createImageBitmap(canvas).then(image=>{
    try{preview.postMessage({op:'frame',image,frame:{hand:frame.hand,points:frame.points},state,delegate,fps,cost,cameraLabel:track.label})}
    finally{image.close()}
  }).catch(()=>{});
}
function report(result,status){
  if(performance.now()<watchUntil)preview.postMessage({op:'result',result,status});
}
// Send text only when the cue changes. No camera data leaves this document
// unless the user explicitly opens the local preview.
function handCue(state){
  if(!state || state.away || state.arming)return '';
  if(state.rows.head)return state.rows.head.name==='请抬头回正'?'点头 · 请抬头回正':'';
  if(state.result?.action==='conflict')return '动作冲突，请重试';
  if(state.wait>0)return state.rows.hand?'冷却中 · 请稍候':'';
  const hand=state.rows.hand;
  if(!hand)return '';
  if(hand.release)return '请先放松手势';
  if(hand.name==='食指向下' || hand.name==='食指向上'){
    const target=hand.name==='食指向下'?'向下 ↓ 下一条':'向上 ↑ 上一条';
    return target+' · '+Math.round(hand.progress*100)+'%';
  }
  if(hand.name==='食指向右' || hand.name==='食指向左'){
    const target=hand.name==='食指向右'?(site?.seek?'向右 → 快进 10 秒':'向右 → 下一条'):(site?.seek?'向左 ← 后退 10 秒':'向左 ← 上一条');
    return target+' · '+Math.round(hand.progress*100)+'%';
  }
  if(hand.name==='OK 手势')return !site?.social?'':allowOK?
    'OK · 不感兴趣 · '+Math.round(hand.progress*100)+'%':'OK · 请先开启不感兴趣';
  if(hand.name==='举起手掌')return '张掌 · 保持暂停';
  if(hand.name==='跟踪中')return '已看到手 · 请伸出食指';
  if(!site?.social && ['比 V','竖起拇指','拇指朝下'].includes(hand.name))return '';
  return hand.name;
}

window.addEventListener('storage',()=>{
  const previous=config.controlMode;
  config=settings();activeModels?.resetAssist();engine.arm();
  if(session && previous!==config.controlMode){
    social=allowOK=false;
    notify('mode',{nodOnly:config.controlMode==='nod'}).catch(()=>{});
  }
});
function fatal(reason){
  if(track){track.onended=null;track.stop()}
  notify('failure',{reason}).catch(()=>window.close());
}
async function start(id,deviceId){
  session=id;preview=livePreview();
  let stream;
  try{stream=await openCamera(deviceId)}
  catch(e){return {error:e.name,cameraError:true,detail:cameraHelp(e.name)||'无法启动摄像头，请检查相机设置。'}}
  [track]=stream.getVideoTracks();
  const models=await loadModels(config.backend);
  activeModels=models;
  // Pull actual camera frames. Rendering callbacks stop in a hidden document.
  const reader=new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader();
  // A stream can open without delivering video. Only report ON after a frame.
  // The worker bounds this wait and opens the recovery picker on timeout.
  const first=await reader.read().catch(()=>null);
  if(!first || first.done)return {cameraError:true,error:'NotReadableError',detail:cameraHelp('NotReadableError')};
  first.value.close();
  track.onended=()=>fatal('摄像头已断开');
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false});
  let last=-Infinity,startTime=performance.now(),count=0,fps=0;
  let lastCue='',cueTime=-Infinity;
  engine.arm();
  async function loop(){
    for(;;){
      const {done,value}=await reader.read();
      if(done)throw Error('摄像头已断开');
      const t=performance.now();
      try{
        if(t-last<32)continue;
        last=t;
        if(canvas.width!==value.displayWidth || canvas.height!==value.displayHeight){
          canvas.width=value.displayWidth;canvas.height=value.displayHeight;
        }
        ctx.drawImage(value,0,0);
      }finally{value.close()}
      const frame=models.detect(canvas,t,{nodOnly:config.controlMode==='nod',hand:true,thumbRecovery:social,roiHold:config.hold,playbackAssist:config.playbackAssist,attention:config.autoPause,switchAxis:config.switchAxis});
      frames++;count++;
      if(t-startTime>=1000){fps=Math.round(1000*count/(t-startTime));count=0;startTime=t}
      const state=engine.update(frame,t,undefined,config.hold,{...config,allowSocial:social,allowNotInterested:allowOK});
      publish(canvas,frame,state,t,models.delegate,fps,Math.round(performance.now()-t));
      const cue=handCue(state);
      if(cue!==lastCue && (state?.pending.length || state?.result?.action==='conflict' || t-cueTime>=(cue?70:240))){
        lastCue=cue;cueTime=t;
        notify('handCue',{cue}).catch(()=>{});
      }
      if(!state)continue;
      if(state.result){
        const result=state.result;
        if(result.action==='conflict')report(result,'未执行');
        else notify('action',{action:result.action,nodOnly:config.controlMode==='nod',away:!!state.away})
          .then(status=>report(result,typeof status==='string'?status:'未执行')).catch(()=>track.stop());
      }else if(site?.social && state.denied.length){
        report({action:state.denied[0].action,events:state.denied},'未授权');
        notify('denied',{action:state.denied[0].action}).catch(()=>track.stop());
      }
    }
  }
  loop().catch(()=>fatal('摄像头或识别中断'));
  return {ok:true,nodOnly:config.controlMode==='nod'};
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m.channel!=='vf-camera'||sender.id!==chrome.runtime.id||sender.tab)return;
  if(m.op==='start' && !session){
    site=m.site;config=settings();
    allowOK=m.allowOK===true && config.controlMode!=='nod' && !!site?.social;
    start(m.session,m.deviceId).then(reply,e=>reply({error:e.name,detail:e.message}));
    return true;
  }
  if(session!==m.session)return;
  if(m.op==='social'){
    social=m.allow===true && config.controlMode!=='nod';
    allowOK=m.allowOK===true && config.controlMode!=='nod' && !!site?.social;
    activeModels?.resetAssist();engine.arm();
  }
  reply({ok:true,frames,social,allowOK,...config,previewing:performance.now()<watchUntil});
});
