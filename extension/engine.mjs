import {ThumbVotes} from './roi_vote.mjs';
import {classifyPoint} from './models/point-mlp.mjs';
import {classifyAux} from './models/aux-mlp.mjs';
import {AuxWindow} from './aux_window.mjs';
// All times are in ms. Model coefficients are signals, not calibrated intent probabilities.
export const actions = {notInterested:'不感兴趣', like:'点赞', next:'下一条', pause:'暂停', play:'播放', save:'收藏', clearSocial:'取消点赞和收藏', prev:'上一条'};
export const isSocial=action=>['like','save','clearSocial','notInterested'].includes(action);
export const commands = [
  ['hand','食指向右','next'],['hand','食指向左','prev'],
  ['hand','竖起拇指','like'],['hand','举起手掌','pause'],
  ['hand','握拳','play'],['hand','比 V','save'],['hand','拇指朝下','clearSocial'],
  ['hand','OK 手势','notInterested']
];
const verticalCommands=[['hand','食指向下','next'],['hand','食指向上','prev']];
export function switchAxis(value,site){
  return value==='vertical' && !site?.seek?'vertical':'horizontal';
}
export function commandsForAxis(axis){
  return axis==='vertical'?[...verticalCommands,...commands.slice(2)]:commands;
}
const index = new Map([...commands,...verticalCommands].map(([mode,name,action])=>[name,{mode,name,action}]));
export const commandAction=name=>index.get(name)?.action;
const mean = (a=0,b=0)=>(a+b)/2;
// Camera frames are unmirrored. A decreasing x points to the user's right.
export function indexTip(points,label,score,world,axis='horizontal'){
  // Measure finger curl in 3D so a side view doesn't shorten the finger.
  // Keep direction and motion in image space even when depth is available.
  const depth=world?.length===21 && world.every(p=>Number.isFinite(p.x+p.y+p.z));
  const joints=depth?world:points;
  const dist=(a,b)=>Math.hypot(joints[a].x-joints[b].x,joints[a].y-joints[b].y,
    depth?joints[a].z-joints[b].z:0);
  const straightFinger=i=>{
    const reach=dist(i,i-3);
    const length=dist(i,i-1)+dist(i-1,i-2)+dist(i-2,i-3);
    const index=i===8;
    return reach>length*(index ? .84 : .89) && reach>dist(i-2,i-3)*(index?1.25:1.35) &&
      reach>dist(0,9)*.42;
  };
  const extended=i=>depth?straightFinger(i):
    dist(0,i)>dist(0,i-2)*1.17 && dist(i,i-3)>dist(i-2,i-3)*1.45;
  const [first,middle,ring,pinky]=[8,12,16,20].map(extended);
  const open=first && middle && ring && pinky;
  // Require a widening gap from the knuckles to the fingertips for a V.
  const victory=first && middle && !ring && !pinky &&
    dist(8,12)>Math.max(dist(6,10)*1.25,dist(5,17)*.45);
  const vertical=axis==='vertical';
  const offset=vertical?points[8].y-points[5].y:points[8].x-points[5].x;
  const straight=depth?first:dist(8,5)>1.45*dist(6,5) && dist(8,5)>.55*dist(0,9);
  const pointing=(!middle && !ring && !pinky && (first || straight)) ||
    (label==='Pointing_Up' && score>=.5 && !middle && !(ring && pinky) && !victory);
  // Only the selected axis counts. The preview mirrors x, never y.
  const directed=straight && !middle && !ring && !pinky && Math.abs(offset)>=.04;
  const direction=!directed?null:vertical?(offset<0?'食指向上':'食指向下'):
    (offset<0?'食指向右':'食指向左');
  const fingers=[first,middle,ring,pinky].filter(Boolean).length;
  return {tipX:points[8].x,tipY:points[8].y,pointing,direction,open,fingers,victory,depth:!!depth};
}
// A zero cooldown is intentional. Keep the release and conflict checks independent.
const pointCooldown=400,gestureCooldown=1000;
function cooldownMs(value,fallback,limit){
  return Number.isFinite(value)?Math.max(0,Math.min(limit,Math.round(value/50)*50)):fallback;
}
export function readControlSettings(){
  try{return controlSettings(JSON.parse(localStorage.getItem('vf-settings')||'{}'))}
  catch{return controlSettings()}
}
export function controlSettings(prefs={}){
  if(!prefs || typeof prefs!=='object')prefs={};
  return {
    controlMode:prefs.controlMode==='nod'?'nod':'hand',
    hold:Number.isFinite(prefs.hold)?Math.max(450,Math.min(1600,Math.round(prefs.hold/50)*50)):850,
    pointCooldown:cooldownMs(prefs.pointCooldown,pointCooldown,2000),
    gestureCooldown:cooldownMs(prefs.gestureCooldown,gestureCooldown,3000),
    playbackAssist:prefs.playbackAssist===true,
    autoPause:prefs.autoPause!==false,
    backend:['GPU','CPU'].includes(prefs.backend)?prefs.backend:'auto'
  };
}
const pointDurations={standard:250,sensitive:120,light:100};
export function fingerSettings(holdMs=850,level){
  const duration=pointDurations[level]||pointDurations.sensitive;
  return {pointMs:Math.max(100,Math.round(holdMs*duration/850))};
}
const isDirection=name=>['next','prev'].includes(commandAction(name));
const hands = {Thumb_Up:'竖起拇指',Thumb_Down:'拇指朝下',Open_Palm:'举起手掌',Closed_Fist:'握拳',Victory:'比 V'};
// Head pose and paired eye coefficients are a proxy, not screen gaze coordinates.
function lookingAway(frame){
  const head=frame.head,f=frame.face;
  if(!head && !f)return true;
  if(head && (Math.abs(head.yaw)>=32 || Math.abs(head.pitch)>=27))return true;
  if(!f || f.eyeBlinkLeft>.5 || f.eyeBlinkRight>.5)return false;
  return Math.max(
    mean(f.eyeLookInLeft,f.eyeLookOutRight),mean(f.eyeLookOutLeft,f.eyeLookInRight),
    mean(f.eyeLookDownLeft,f.eyeLookDownRight),mean(f.eyeLookUpLeft,f.eyeLookUpRight)
  )>=.72;
}
// Use pitch relative to the viewer's resting position. Only a down-and-back
// movement is a command. Never join samples across a lost face or camera stall.
const nodThreshold=4.25;
class NodDetector {
  constructor(){this.until=0}
  update(head,t){
    const state=name=>({rows:{head:{name}},denied:[],pending:[],arming:false,
      wait:Math.max(0,this.until-t),cooldown:950});
    const dt=t-this.last;
    if(t<this.last)this.until=0;
    if(t<this.last || t-this.last>450)this.rest=null;
    this.last=t;
    if(t<this.until)return state('已点头 · 请稍候');
    if(!head || !Number.isFinite(head.pitch+head.yaw) || Math.abs(head.yaw)>32 || Math.abs(head.pitch)>45){
      this.rest=null;
      return state(head?'请面向屏幕':'未检测到人脸');
    }
    const {pitch,yaw}=head;
    const rest=this.rest;
    if(!rest || Math.abs(yaw-rest.yaw)>12 || (!rest.ready && Math.abs(pitch-rest.pitch)>4)){
      this.rest={pitch,yaw,t,count:1};
      return state('请自然平视');
    }
    const delta=pitch-rest.pitch;
    if(!rest.ready){
      rest.pitch+=delta/++rest.count;
      rest.trend=rest.pitch;
      if(t-rest.t<350)return state('请自然平视');
      rest.ready=true;
    }
    if(delta< -7 || delta>30 || t-rest.start>1100){
      this.rest=null;
      return state('请自然平视');
    }
    // Track both halves of small oscillations without moving the reference
    // during a nod. Time-based smoothing works across camera frame rates.
    rest.trend+=(pitch-rest.trend)*(1-Math.exp(-dt/1600));
    if(delta>=2.4)rest.start??=t;
    if(rest.start!=null){
      rest.peak=Math.max(rest.peak||0,delta);
      // Require a second frame above the jitter range, even if one frame
      // jumps far past the threshold. Keep the lower edge of a gentle nod.
      if(delta>=3.1)rest.samples=(rest.samples||0)+1;
      const returned=Math.min(3.5,Math.max(2,rest.peak*.4));
      if(delta>returned){
        return state(rest.peak>=nodThreshold?'请抬头回正':'已就绪 · 请点头');
      }
      if(rest.peak>=nodThreshold && rest.samples>=2 && t-rest.start>=80){
        this.rest=null;
        this.until=t+950;
        return {...state('已点头'),result:{action:'next',events:[{name:'点头',mode:'head',action:'next',t}]}};
      }
      delete rest.start;delete rest.peak;delete rest.samples;
    }
    rest.pitch=rest.trend;
    rest.yaw+=(yaw-rest.yaw)*.08;
    return state('已就绪 · 请点头');
  }
}
// Require consistent image-space shape before accepting weaker model scores.
// Distances are ratios in the same normalized image space used by indexTip.
export function poseEvidence(p){
  if(p?.length!==21 || !p.every(q=>Number.isFinite(q?.x)&&Number.isFinite(q?.y)))return null;
  const dist=(i,j)=>Math.hypot(p[i].x-p[j].x,p[i].y-p[j].y);
  const scale=Math.max(dist(0,9),dist(5,17));
  if(scale<1e-4)return null;
  const tips=[8,12,16,20];
  const reach=tips.map(i=>dist(i,0)/Math.max(1e-6,dist(i-2,0)));
  const spread=tips.map(i=>dist(i,i-3)/scale);
  const extended=reach.map((r,i)=>r>1.1 && spread[i]>.38);
  const closed=reach.every(r=>r<1.05) && spread.every(r=>r<.65);
  const gaps=tips.flatMap(i=>[p[i].y-p[4].y,p[i-2].y-p[4].y]);
  const rise=(p[2].y-p[4].y)/scale;
  const up=closed && rise>.20 && Math.min(...gaps)>.25*scale;
  const down=closed && rise<-.20 && Math.max(...gaps)<-.25*scale;
  const dx=p[8].x-p[5].x,dy=p[8].y-p[5].y;
  const length=dist(5,6)+dist(6,7)+dist(7,8);
  return {
    // Thumb and bent index form a loop. Require all three remaining
    // fingers to extend away from it, even if the model calls this a palm.
    ok:dist(4,8)<.26*scale && dist(5,8)<.93*length && dist(6,4)>.18*scale &&
      dist(4,2)>.3*scale && tips.slice(1).every((tip,i)=>extended[i+1] &&
        dist(tip,8)>.52*scale && dist(tip,tip-3)>1.35*dist(tip-2,tip-3)),
    dx,dy,curled:reach[1]<1 && reach[2]<1,
    // A downward pointing hand can hide the wrist behind the knuckles.
    // The middle fingertip can then project against the index.
    foldedWrist:p[0].y-p[9].y>.25*scale && dy>1.4*scale && dist(5,8)>.96*length &&
      p[8].y>=p[12].y && p[8].y-Math.max(p[16].y,p[20].y)>.25*scale &&
      Math.abs(p[4].x-p[8].x)>.38*scale,
    // The model can count curled fingers in a side view. Require the
    // projected index to be straight and separate from three folded fingers.
    single:spread[0]>.60 && dist(5,8)>.93*length && dist(8,12)>.58*scale &&
      reach.slice(1).every(r=>r<.96) && reach[0]>1.15,
    // Foreshortening may put curled fingertips far from the knuckles.
    // Accept that projection only for a strongly separated, vertical thumb.
    clearUp:rise>.4 && Math.min(...gaps)>.4*scale,
    clearDown:rise<-.4 && Math.max(...gaps)<-.4*scale,
    tucked:reach.every(r=>r<.95) && spread.every(r=>r<.82),
    isolated:spread[0]>.68 && dist(8,12)>.38*scale && !extended[1] && !extended[2],
    up,down,fist:closed&&!up&&!down,
    palm:extended.every(Boolean),
    fan:dist(8,12)>.20*scale && dist(8,20)>.40*scale,
    victory:extended[0] && extended[1] && reach[2]<1.05 && reach[3]<1.05 &&
      dist(8,12)>Math.max(.22*scale,1.10*dist(6,10)),
    fingers:extended.filter(Boolean).length
  };
}

function pointDirection(h,shape,axis){
  if(!h)return null;
  if(!h.depth || !shape)return h.direction;
  // A small lateral offset on a nearly vertical finger is not a side command.
  // Keep a dead zone between axes. Neither motion nor the wrist picks a sign.
  const {dx,dy}=shape;
  const vertical=axis==='vertical';
  const along=vertical?dy:dx,across=vertical?dx:dy;
  if(Math.abs(along)<Math.max(.04,Math.abs(across)*(vertical?1.1:.80)))return null;
  if(h.direction && (h.label!=='None'||(shape.isolated && shape.curled)))return h.direction;
  if(vertical && shape.foldedWrist && h.label==='None' && !h.open && !h.victory)return '食指向下';
  if(!shape.single || h.open || h.victory || !['None','Pointing_Up'].includes(h.label))return null;
  return vertical?(dy<0?'食指向上':'食指向下'):(dx<0?'食指向右':'食指向左');
}

export class Fusion {
  constructor(){this.reset()}
  predictAux(points){return classifyAux(points)}
  reset(){
    this.aux=new AuxWindow();
    this.roiVotes=new ThumbVotes();this.roiAfter=-Infinity;
    this.likeSeen=null;
    this.nod=null;this.thumbWindow=[];this.sentThumb=null;
    this.tracks={hand:[]}; this.latches={}; this.pending=[];
    this.awaySince=null;this.autoPaused=false;this.relaxedSince=null;this.releaseDirection=false;
    this.until=0; this.cooldown=gestureCooldown; this.last=-1; this.arming=false; this.armStart=null; this.initial=new Map(); this.lastFinger=-Infinity;
  }
  startCooldown(t,point,options={}){
    this.cooldown=point?cooldownMs(options.pointCooldown,pointCooldown,2000):
      cooldownMs(options.gestureCooldown,gestureCooldown,3000);
    this.until=t+this.cooldown;
  }
  arm(){
    this.reset();
    this.arming=true;
  }
  hold(mode,signal,t,ms,emit){
    const name=signal?.[0], old=this.latches[mode];
    if(!name){
      if(old && t-old.last>200)delete this.latches[mode];
      return;
    }
    // Ignore poses present at connection and already-sent OK gestures until release.
    if(this.arming || t-this.initial.get(name)<=300){
      this.initial.set(name,t);
      delete this.latches[mode];
      return {name,value:signal[1],release:true};
    }
    if(!old || name!==old.name)this.latches[mode]={name,start:Math.max(t,this.until),last:t};
    const latch=this.latches[mode]; latch.last=t;
    if(!latch.sent && t-latch.start>=ms){
      latch.sent=true; emit(name);
    }
    return {name,progress:Math.max(0,Math.min(1,ms?(t-latch.start)/ms:1)),value:signal[1]};
  }
  update(frame,t,enabled={hand:true},holdMs=850,options={}){
    if(options.controlMode==='nod'){
      if(!this.nod){this.reset();this.nod=new NodDetector()}
      return this.nod.update(frame.head,t);
    }
    if(this.nod)this.arm();
    const {allowSocial=true}=options;
    // Previews simulate all gestures. Live sessions pass the Douyin setting separately.
    const allowNotInterested=options.allowNotInterested??(options.allowSocial===undefined);
    const allowed=action=>action==='notInterested'?allowNotInterested:allowSocial || !isSocial(action);
    if(this.last>=0 && t-this.last>450){
      // Discard partial gestures across a stall. A held gesture must be
      // released on resumption, even if its cooldown expired during the gap.
      const {until,cooldown,autoPaused}=this;
      this.arm();
      this.until=until;this.cooldown=cooldown;this.autoPaused=autoPaused;
    }else if(this.last>=0 && t<this.last){
      if(this.arming)this.arm();else this.reset();
    }
    this.last=t;
    if(this.arming){
      this.armStart??=t;
      if(t-this.armStart>=450)this.arming=false;
    }
    const rows={},denied=[];
    if(options.autoPause && lookingAway(frame)){
      this.awaySince??=t;
      if(this.autoPaused || t-this.awaySince>=10000){
        const result=this.autoPaused?undefined:{action:'pause',events:[{name:'离屏 10 秒',action:'pause',mode:'attention',t}]};
        this.roiVotes.clear();this.autoPaused=true;this.pending=[];this.latches={};this.tracks={hand:[]};
        return {rows,denied,arming:false,pending:[],wait:0,result,away:true};
      }
    }else{
      this.awaySince=null;
      if(this.autoPaused){this.arm();this.last=t;this.armStart=t}
    }
    const emit=name=>{
      if(!allowed(commandAction(name))){
        if(!this.arming)denied.push({...index.get(name),t});
        return;
      }
      if(!this.arming && t>=this.until && !this.pending.some(e=>e.name===name))
        this.pending.push({...index.get(name),t});
    };
    const h=enabled.hand && frame.hand;
    // A stray pointing flag can replace the shared hand latch for one frame.
    // A thumb that has never left the model output has not been released.
    if(this.sentThumb && hands[h?.label]!==this.sentThumb)this.sentThumb=null;
    const shape=h && poseEvidence(frame.points);
    // Two lost labels at 12 fps need not mean a release. This latch
    // affects likes only, so the direction detector remains independent.
    if(this.likeSeen!==null){
      if(t-this.likeSeen>300)this.likeSeen=null;
      else if(h?.label==='Thumb_Up' || (h?.label==='None' && shape?.clearUp))this.likeSeen=t;
    }
    // Covering the mouth or touching the face can resemble an index point in 3D.
    const rawDirection=shape?.ok || this.sentThumb?null:pointDirection(h,shape,options.switchAxis);
    // In a downward point, a bent wrist can resemble a downward thumb.
    // Never override a closed thumb pose, a V or an open hand.
    const folded=!this.sentThumb && options.switchAxis==='vertical' && shape?.foldedWrist &&
      h.label==='Thumb_Down' && !shape.down && !shape.tucked && !h.open && !h.victory &&
      shape.dy>1.1*Math.abs(shape.dx);
    const vote=(rawDirection || folded) && h.depth && shape && classifyPoint(frame.points);
    const direction=rawDirection || (folded && vote?.name==='食指向下' && vote.score>=.95?'食指向下':null);
    if(shape?.ok || direction || h?.pointing || h?.open || h?.victory || h?.label==='Closed_Fist')
      this.pending=this.pending.filter(e=>!e.roi);
    const settings=fingerSettings(holdMs,options.fingerLevel);
    const inferred=direction && (!rawDirection || direction!==h.direction || (h.label==='None' && shape && !(shape.isolated && shape.curled)));
    const pointMs=inferred?Math.max(200,settings.pointMs):settings.pointMs;
    // A held point fires once. Changing directly to the other side does
    // not rearm it; lower the hand or leave the pointing pose first.
    if(direction || (h?.depth && (h.pointing || shape?.single))){
      this.relaxedSince=null;
      if(this.arming)this.releaseDirection=true;
    }else{
      this.relaxedSince??=t;
      if(t-this.relaxedSince>=150)this.releaseDirection=false;
    }
    const track=this.tracks.hand;
    if(!h)track.length=0;
    else track.push({...h,direction,t});
    while(track.length && t-track[0].t>Math.max(220,pointMs))track.shift();
    const recent=track.filter(p=>t-p.t<=220);
    const span=(samples,key)=>{
      const values=samples.map(s=>s[key]).filter(Number.isFinite);
      return values.length?Math.max(...values)-Math.min(...values):0;
    };
    const open=h && !shape?.ok && !h.pointing && !h.victory && (shape ?
      shape.palm && ((h.open && shape.fan) || (h.label==='Open_Palm' && h.score>=.45)) :
      h.open || (h.label==='Open_Palm' && h.score>=.45 && (h.fingers??4)>=3));
    if(h?.pointing || (open && (span(recent,'tipX')>.055 || span(recent,'x')>.065)))this.lastFinger=t;
    const suppressPalm=open && t-this.lastFinger<450;
    if((h?.pointing || suppressPalm) && this.latches.hand?.name==='举起手掌')delete this.latches.hand;
    // Movement only vetoes a point. It can never choose a direction.
    const held=direction?track.filter(p=>p.direction===direction && t-p.t<=pointMs):[];
    // Once an independent classifier agrees on consecutive frames, only
    // the recent steady part of the gesture needs to pass the motion veto.
    // The release requirement applies even on early confirmation.
    const agree=!!direction && vote?.name===direction && vote?.score>=.85;
    const previous=track.at(-2);
    if(h){
      const last=track.at(-1);
      last.agrees=agree;
      last.strong=agree && vote.score>=.95;
      last.across=shape && (options.switchAxis==='vertical'?shape.dx:shape.dy);
    }
    const confirmed=agree && previous?.agrees && previous.direction===direction &&
      t>previous.t && t-previous.t<=100 && holdMs<=850 && options.fingerLevel!=='standard';
    const motion=confirmed?recent.filter(p=>t-p.t<=120):recent;
    const moving=span(motion,'x')>.11 || span(motion,'y')>.13 ||
      (direction && (span(held,'tipX')>.045 || span(held,'tipY')>.06));
    const minScore=.50;
    const verticalThumb=shape && ((h.label==='Thumb_Up' && shape.clearUp) ||
      (h.label==='Thumb_Down' && shape.clearDown));
    const projected=verticalThumb && h.depth && shape.tucked && h.score>=.8;
    const matched=projected || shape && ((h.label==='Thumb_Up' && shape.up) ||
      (h.label==='Thumb_Down' && shape.down) || (h.label==='Closed_Fist' && shape.fist) ||
      (h.label==='Victory' && shape.victory));
    // A bent index can produce a pointing flag. A genuine direction still wins.
    const classified=h && h.label!=='Open_Palm' &&
      (shape ? matched && h.score>=minScore : !h.pointing && h.score>=.65) && hands[h.label];
    const hint=enabled.hand && options.playbackAssist===true && frame.playback?.action;
    const supplement=hint==='play' && (!shape||shape.fist)?'握拳':
      hint==='pause' && (!shape||shape.palm && shape.fan)?'举起手掌':null;
    const victory=h?.victory && (!shape || shape.victory);
    // Only accelerate tracked hands at the default hold. Never use a
    // playback hint alone as evidence for a social action.
    const tracked=!shape?.ok && holdMs===850 && h?.depth && shape && Number.isFinite(h.tipX+h.tipY) &&
      !direction && !this.arming && t>=this.until;
    const prediction=tracked?this.predictAux(frame.points):null;
    const aux=this.aux.update(t,h,shape,prediction,allowSocial);
    const corroborated=aux?.stable && aux.strong && aux.n>=3;
    const supportedLike=allowSocial && corroborated && aux.key===0 && !open && !victory &&
      !this.sentThumb && !shape.single;
    const gesture=shape?.ok?'OK 手势':direction || (open?'举起手掌':victory?'比 V':classified || (supportedLike?'竖起拇指':null)) || supplement;
    const confidence=gesture && hands[h?.label]===gesture?h.score:undefined;
    // Only the default sensitive setting can confirm a point one frame
    // earlier. Require three successive, stationary, agreeing observations.
    const trio=confirmed?track.slice(-3):[];
    const quick=confirmed && !inferred && holdMs===850 &&
      (options.fingerLevel??'sensitive')==='sensitive' && held.length>=3 &&
      trio.every(p=>p.strong && p.direction===direction) &&
      span(trio,'across')<=.025 && span(trio,'x')<=.03 && span(trio,'y')<=.04 &&
      span(held,'tipX')<=.03 && span(held,'tipY')<=.04;
    let duration=direction?(quick?80:pointMs):gesture==='举起手掌'?Math.max(450,holdMs-300):
      gesture==='握拳'?Math.max(450,holdMs-100):holdMs;
    if(tracked && gesture===hands[h.label]){
      if(gesture==='竖起拇指' && allowSocial)duration=600;
      if(aux?.steady && (gesture==='握拳' || gesture==='比 V' && allowSocial))duration=500;
    }
    const matching=corroborated && ['竖起拇指','握拳','比 V','拇指朝下','举起手掌'][aux.key]===gesture &&
      (allowSocial || aux.key===1 || aux.key===4);
    // This window already measures the hold. Do not start another
    // countdown after the last corroborating frame has arrived.
    // A moving palm is common during zoom. Its original hold still applies.
    const rapid=matching && aux.key!==4 && aux.n>=4 &&
      (aux.key!==1 && aux.key!==2 || aux.steady) && aux.ms>=[300,360,400,400][aux.key];
    if(rapid)duration=0;
    const ready=gesture && (!moving || supportedLike && aux.ms>=200) && !suppressPalm && !(direction && this.releaseDirection);
    if(this.latches.hand?.name==='OK 手势' && !this.latches.hand.sent && (!shape?.ok || !ready))
      delete this.latches.hand;
    if(isDirection(this.latches.hand?.name) && (!direction || moving))delete this.latches.hand;
    // A geometry-only palm must remain continuous. Do not bridge a run
    // of uncertain observations when the model never settled on a palm.
    if(!gesture && h?.label==='None' && this.latches.hand?.name==='举起手掌' &&
        !this.latches.hand.sent)delete this.latches.hand;
    const fast=ready && allowSocial && !this.arming && t>=this.until &&
      holdMs<=850 && verticalThumb && h.depth && gesture===hands[h.label] && h.score>=.60;
    const window=this.thumbWindow;
    if(!fast || (window.length && (window.at(-1).name!==gesture ||
        t<=window.at(-1).t || t-window.at(-1).t>180)))window.length=0;
    if(fast)window.push({name:gesture,t,score:h.score,x:h.x,y:h.y});
    while(window.length && t-window[0].t>560)window.shift();
    // At 6 fps four observations span half a second. Require a higher
    // mean score and a longer span when the fifth one cannot fit.
    const sparse=window.length===4 && t-window[0].t>=450;
    const consensus=(sparse || window.length>=5) && t-window[0].t>=400 &&
      span(window,'x')<=.10 && span(window,'y')<=.12 &&
      window.reduce((sum,q)=>sum+q.score,0)>=(sparse ? .80 : .72)*window.length;
    rows.hand=this.hold('hand',ready?[gesture,confidence]:null,t,consensus && !rapid?400:duration,name=>{
      // A single palm frame can replace the shared latch while the hand
      // stays up. Don't submit feedback again on the next video.
      if(name==='OK 手势')this.initial.set(name,t);
      if(isDirection(name))this.releaseDirection=true;
      if(frame.roiEnabled && this.roiVotes.held?.key===(name==='竖起拇指'?0:name==='拇指朝下'?3:-1) &&
         t-this.roiVotes.held.t<=550)return;
      if(name===this.sentThumb || (name==='竖起拇指' && this.likeSeen!==null))return;
      emit(name);
      if((consensus || rapid && (aux.key===0 || aux.key===3)) && this.pending[0]?.name===name)this.pending[0].early=true;
    });
    if(direction && this.releaseDirection)rows.hand={name:direction,release:true};
    const prompt=options.switchAxis==='vertical'?'请指向上或下':'请指向左或右';
    if(!rows.hand && h) rows.hand={name:suppressPalm?'手掌请停稳':moving?'请停稳':h.pointing?prompt:'跟踪中'};
    // The asynchronous branch may propose only a thumb. Keep all other
    // cues and their timestamps owned by the full-frame tracker.
    const roi=this.roiVotes;
    const blocked=t<this.roiAfter || !allowSocial || !enabled.hand || holdMs!==850 || direction || open || victory ||
      h?.pointing || shape?.single || gesture && !['竖起拇指','拇指朝下'].includes(gesture);
    if(blocked)roi.q.length=0;
    if(!allowSocial || !enabled.hand || holdMs!==850)roi.clear();
    if(roi.held && frame.roiEnabled && h?.label===(roi.held.key===0?'Thumb_Up':'Thumb_Down') &&
       t-roi.held.t<=550)roi.held.t=t;
    const proposal=roi.observe(t,blocked?null:frame.roi,this.arming);
    if(t<this.until)roi.q.length=0;
    if(proposal && !this.arming && t>=this.until && !this.pending.length && !this.sentThumb &&
        (!gesture || gesture===proposal) && (proposal!=='竖起拇指' || this.likeSeen===null) &&
        !(t-this.initial.get(proposal)<=300) && !this.latches.hand?.sent){
      emit(proposal);
      if(this.pending.length){
        this.pending[0].early=true;this.pending[0].roi=true;
        rows.hand={name:proposal,progress:1};
      }
    }
    if(!allowSocial || !allowNotInterested)this.pending=this.pending.filter(e=>allowed(e.action));
    let result;
    const fingerOnly=this.pending.length && this.pending.every(e=>isDirection(e.name));
    if(fingerOnly || (this.pending.length && t-this.pending[0].t>=(this.pending[0].early?230:360))){
      const events=this.pending;this.pending=[];
      const kinds=new Set(events.map(e=>e.action));
      result={action:kinds.size===1?events[0].action:'conflict',events};
      if(result.action==='like'||result.action==='clearSocial'){
        roi.held={key:result.action==='like'?0:3,t};roi.q=[];
      }
      if(result.action==='like' && holdMs===850 && h?.depth)this.likeSeen=t;
      if((result.action==='like'||result.action==='clearSocial') &&
          hands[h?.label]===events[0].name)this.sentThumb=events[0].name;
      // A confirmed switch is active input even if a close-up hand hides
      // the face. Never override a detected gaze away or an existing pause.
      if(fingerOnly && options.autoPause && h?.depth && !frame.head && !frame.face &&
          (result.action==='prev' || result.action==='next'))this.awaySince=t;
      if(fingerOnly)this.roiAfter=t+1000;
      this.startCooldown(t,fingerOnly,options);
      this.tracks={hand:[]};
    }
    return {rows,result,denied,arming:this.arming,pending:this.pending,wait:Math.max(0,this.until-t),cooldown:this.cooldown};
  }
}
