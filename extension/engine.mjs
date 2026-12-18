// All times are in ms. Model coefficients are signals, not calibrated intent probabilities.
export const actions = {like:'点赞', next:'下一条', pause:'暂停', play:'播放', save:'收藏', clearSocial:'取消点赞和收藏', prev:'上一条'};
export const isSocial=action=>['like','save','clearSocial'].includes(action);
export const commands = [
  ['hand','食指向右','next'],['hand','食指向左','prev'],
  ['hand','竖起拇指','like'],['hand','举起手掌','pause'],
  ['hand','握拳','play'],['hand','比 V','save'],['hand','拇指朝下','clearSocial']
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
export class Fusion {
  constructor(){this.reset()}
  reset(){
    this.nod=null;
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
    // Ignore each pose already present at connection until that pose is released.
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
    return {name,progress:Math.max(0,Math.min(1,(t-latch.start)/ms)),value:signal[1]};
  }
  update(frame,t,enabled={hand:true},holdMs=850,options={}){
    if(options.controlMode==='nod'){
      if(!this.nod){this.reset();this.nod=new NodDetector()}
      return this.nod.update(frame.head,t);
    }
    if(this.nod)this.arm();
    const {allowSocial=true}=options;
    const filter=name=>allowSocial || !isSocial(index.get(name)?.action);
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
        this.autoPaused=true;this.pending=[];this.latches={};this.tracks={hand:[]};
        return {rows,denied,arming:false,pending:[],wait:0,result,away:true};
      }
    }else{
      this.awaySince=null;
      if(this.autoPaused){this.arm();this.last=t;this.armStart=t}
    }
    const emit=name=>{
      if(!filter(name)){
        if(!this.arming)denied.push({...index.get(name),t});
        return;
      }
      if(!this.arming && t>=this.until && !this.pending.some(e=>e.name===name))
        this.pending.push({...index.get(name),t});
    };
    const h=enabled.hand && frame.hand;
    const direction=h?.direction;
    const {pointMs}=fingerSettings(holdMs,options.fingerLevel);
    // A held point fires once. Changing directly to the other side does
    // not rearm it; lower the hand or leave the pointing pose first.
    if(direction){
      this.relaxedSince=null;
      if(this.arming)this.releaseDirection=true;
    }else{
      this.relaxedSince??=t;
      if(t-this.relaxedSince>=150)this.releaseDirection=false;
    }
    const track=this.tracks.hand;
    if(!h)track.length=0;
    else track.push({...h,t});
    while(track.length && t-track[0].t>Math.max(220,pointMs))track.shift();
    const recent=track.filter(p=>t-p.t<=220);
    const span=(samples,key)=>{
      const values=samples.map(s=>s[key]).filter(Number.isFinite);
      return values.length?Math.max(...values)-Math.min(...values):0;
    };
    const open=h && !h.pointing && !h.victory && (h.open ||
      (h.label==='Open_Palm' && h.score>=.45 && (h.fingers??4)>=3));
    if(h?.pointing || (open && (span(recent,'tipX')>.055 || span(recent,'x')>.065)))this.lastFinger=t;
    const suppressPalm=open && t-this.lastFinger<450;
    if((h?.pointing || suppressPalm) && this.latches.hand?.name==='举起手掌')delete this.latches.hand;
    // Movement only vetoes a point. It can never choose a direction.
    const held=direction?track.filter(p=>p.direction===direction && t-p.t<=pointMs):[];
    const moving=span(recent,'x')>.11 || span(recent,'y')>.13 ||
      (direction && (span(held,'tipX')>.045 || span(held,'tipY')>.06));
    const classified=h && !h.pointing && h.label!=='Open_Palm' && h.score>=.65 && hands[h.label];
    const gesture=direction || (open?'举起手掌':h?.victory?'比 V':classified);
    const confidence=gesture && hands[h.label]===gesture?h.score:undefined;
    const duration=direction?pointMs:open?Math.max(450,holdMs-300):
      gesture==='握拳'?Math.max(450,holdMs-100):holdMs;
    const ready=gesture && !moving && !suppressPalm && !(direction && this.releaseDirection);
    if(isDirection(this.latches.hand?.name) && (!direction || moving))delete this.latches.hand;
    rows.hand=this.hold('hand',ready?[gesture,confidence]:null,t,duration,name=>{
      if(isDirection(name))this.releaseDirection=true;
      emit(name);
    });
    if(direction && this.releaseDirection)rows.hand={name:direction,release:true};
    const prompt=options.switchAxis==='vertical'?'请指向上或下':'请指向左或右';
    if(!rows.hand && h) rows.hand={name:suppressPalm?'手掌请停稳':moving?'请停稳':h.pointing?prompt:'跟踪中'};
    let result;
    const fingerOnly=this.pending.length && this.pending.every(e=>isDirection(e.name));
    if(fingerOnly || (this.pending.length && t-this.pending[0].t>=360)){
      const events=this.pending;this.pending=[];
      const kinds=new Set(events.map(e=>e.action));
      result={action:kinds.size===1?events[0].action:'conflict',events};
      this.startCooldown(t,fingerOnly,options);
      this.tracks={hand:[]};
    }
    return {rows,result,denied,arming:this.arming,pending:this.pending,wait:Math.max(0,this.until-t),cooldown:this.cooldown};
  }
}
