// All times are in ms. Model coefficients are signals, not calibrated intent probabilities.
export const actions = {like:'点赞', next:'下一条', pause:'暂停', play:'播放', save:'收藏', clearSocial:'取消点赞和收藏', prev:'上一条'};
export const isSocial=action=>['like','save','clearSocial'].includes(action);
export const modes = {face:'表情', head:'头部', hand:'手势'};
export const commands = [
  ['face','持续微笑','like'],['face','嘴角下撇','next'],
  ['head','连续点头','like'],['head','连续摇头','next'],
  ['hand','食指向右','next'],['hand','食指向左','prev'],
  ['hand','竖起拇指','like'],['hand','举起手掌','pause'],
  ['hand','握拳','play'],['hand','比 V','save'],['hand','拇指朝下','clearSocial']
];
const index = new Map(commands.map(([mode,name,action])=>[name,{mode,name,action}]));
const mean = (a=0,b=0)=>(a+b)/2;
const smileLevels={
  standard:{min:.55,rise:.18,reduce:0},
  sensitive:{min:.35,rise:.12,reduce:300},
  light:{min:.25,rise:.10,reduce:350}
};
const nodLevels={
  standard:{angle:10,window:1700},
  sensitive:{angle:6,window:2100},
  light:{angle:4,window:2200}
};
export function likeSettings(holdMs=850,{smileLevel,nodLevel,baseline}={}){
  const smile=smileLevels[smileLevel]||smileLevels.sensitive;
  return {
    threshold:Math.max(smile.min,(baseline?.['持续微笑']||0)+smile.rise),
    smileMs:Math.max(450,holdMs-smile.reduce),
    nod:nodLevels[nodLevel]||nodLevels.sensitive
  };
}
function expression(f,baseline={},smiling=false,threshold) {
  const signals = [
    ['持续微笑',mean(f.mouthSmileLeft,f.mouthSmileRight),threshold],
    ['嘴角下撇',mean(f.mouthFrownLeft,f.mouthFrownRight),.4]
  ];
  return signals.filter(([name,score,min])=>{
    if(name==='持续微笑')return score>=min-(smiling?Math.min(.08,min*.16):0);
    return score>=Math.max(min,(baseline[name]||0)+.18);
  }).sort((a,b)=>b[1]-a[1])[0];
}
// A relative threshold suppresses expressions already present in a neutral pose.
export function neutralProfile(samples){
  const profile={};
  for(const [name,key] of [['持续微笑','mouthSmile'],['嘴角下撇','mouthFrown']]){
    const values=samples.map(f=>mean(f[key+'Left'],f[key+'Right'])).sort((a,b)=>a-b);
    if(!values.length || values[Math.floor(values.length*.9)]-values[Math.floor(values.length*.1)]>.22)
      return null;
    const median=values[Math.floor(values.length/2)];
    if(median>.75)return null;
    profile[name]=median;
  }
  return profile;
}

// Camera frames are unmirrored. A decreasing x points to the user's right.
export function indexTip(points,label,score,world){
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
  const dx=points[8].x-points[5].x;
  const straight=depth?first:dist(8,5)>1.45*dist(6,5) && dist(8,5)>.55*dist(0,9);
  const pointing=(!middle && !ring && !pinky && (first || straight)) ||
    (label==='Pointing_Up' && score>=.5 && !middle && !(ring && pinky) && !victory);
  // Ignore height. A small dead zone around the knuckle prevents a
  // nearly vertical finger from flipping between left and right.
  const side=straight && !middle && !ring && !pinky && Math.abs(dx)>=.04;
  const direction=side?(dx<0?'食指向右':'食指向左'):null;
  const fingers=[first,middle,ring,pinky].filter(Boolean).length;
  return {tipX:points[8].x,tipY:points[8].y,pointing,direction,open,fingers,victory,depth:!!depth};
}
const pointDurations={standard:250,sensitive:150,light:100};
export function fingerSettings(holdMs=850,level){
  const duration=pointDurations[level]||pointDurations.sensitive;
  return {pointMs:Math.max(100,Math.round(holdMs*duration/850))};
}
const isDirection=name=>name==='食指向右'||name==='食指向左';
const hands = {Thumb_Up:'竖起拇指',Thumb_Down:'拇指朝下',Open_Palm:'举起手掌',Closed_Fist:'握拳',Victory:'比 V'};
function turns(data,key,limit) {
  // Count alternating excursions, ignoring small reversals.
  let anchor=data[0]?.[key], dir=0, count=0;
  for(const item of data) {
    const x=item[key], dx=x-anchor;
    if(Math.abs(dx)>=limit && Math.sign(dx)!==dir) {
      dir=Math.sign(dx); count++; anchor=x;
    } else if(dir*dx>0) anchor=x;
  }
  return count;
}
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
export class Fusion {
  constructor(){this.reset()}
  reset(){
    this.tracks={head:[],hand:[]}; this.latches={}; this.pending=[];
    this.awaySince=null;this.autoPaused=false;this.relaxedSince=null;this.releaseDirection=false;
    this.until=0; this.cooldown=1400; this.last=-1; this.blocked={}; this.arming=false; this.armStart=null; this.initial=new Map(); this.lastFinger=-Infinity;
  }
  arm(){
    this.reset();
    this.arming=true;
  }
  headMotion(sample,t,nodConfig) {
    const a=this.tracks.head;
    if(!sample){
      if(nodConfig.angle<10 && t-a.at(-1)?.t<=120)return;
      this.tracks.head=[];
      return;
    }
    if(t<this.blocked.head)return;
    a.push({...sample,t});
    while(t-a[0].t>nodConfig.window)a.shift();
    if(t-a[0].t<350)return;
    let name;
    const recent=nodConfig.window===1700?a:a.filter(p=>t-p.t<=1700);
    const shake=turns(recent,'yaw',14)>=4;
    const nod=turns(a,'pitch',nodConfig.angle)>=4;
    // Keep a side-to-side shake from becoming a like due to incidental pitch.
    if(shake){
      if(turns(recent,'pitch',10)<4)name='连续摇头';
    }else if(nod && (nodConfig.angle===10 || turns(recent,'yaw',14)<2)){
      name='连续点头';
    }
    if(name){
      this.blocked.head=t+1450;this.tracks.head=[];
      return name;
    }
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
  update(frame,t,enabled={face:true,head:true,hand:true},holdMs=850,options={}){
    const {baseline,allowSocial=true}=options;
    const {threshold,smileMs,nod}=likeSettings(holdMs,options);
    const filter=name=>allowSocial || !isSocial(index.get(name)?.action);
    if(this.last>=0 && (t-this.last>450 || t<this.last)){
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
      if(t-this.awaySince>=10000){
        const result=this.autoPaused?undefined:{action:'pause',events:[{name:'离屏 10 秒',action:'pause',mode:'head',t}]};
        this.autoPaused=true;this.pending=[];this.latches={};this.tracks={head:[],hand:[]};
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
    if(enabled.face && frame.face){
      const signal=expression(frame.face,baseline,this.latches.face?.name==='持续微笑',threshold);
      rows.face=this.hold('face',signal,t,signal?.[0]==='持续微笑'?smileMs:holdMs,emit)||{name:'自然表情',
        smile:mean(frame.face.mouthSmileLeft,frame.face.mouthSmileRight),
        threshold};
    }else this.hold('face',null,t);
    const pose=enabled.head && frame.head;
    const head=this.headMotion(this.arming?null:pose,t,nod);
    if(head) emit(head);
    if(pose) rows.head={name:head||'跟踪中',value:Math.round(pose.pitch)+'° / '+Math.round(pose.yaw)+'°'};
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
    const duration=direction?pointMs:open?Math.max(500,holdMs-200):holdMs;
    const ready=gesture && !moving && !suppressPalm && !(direction && this.releaseDirection);
    if(isDirection(this.latches.hand?.name) && (!direction || moving))delete this.latches.hand;
    rows.hand=this.hold('hand',ready?[gesture,confidence]:null,t,duration,name=>{
      if(isDirection(name))this.releaseDirection=true;
      emit(name);
    });
    if(direction && this.releaseDirection)rows.hand={name:direction,release:true};
    if(!rows.hand && h) rows.hand={name:suppressPalm?'手掌请停稳':moving?'请停稳':h.pointing?'请指向左或右':'跟踪中'};
    let result;
    const fingerOnly=this.pending.length && this.pending.every(e=>isDirection(e.name));
    if(fingerOnly || (this.pending.length && t-this.pending[0].t>=360)){
      const events=this.pending;this.pending=[];
      const kinds=new Set(events.map(e=>e.action));
      result={action:kinds.size===1?events[0].action:'conflict',events};
      this.cooldown=fingerOnly?600:1400;
      this.until=t+this.cooldown;
      this.tracks={head:[],hand:[]};
    }
    return {rows,result,denied,arming:this.arming,pending:this.pending,wait:Math.max(0,this.until-t),cooldown:this.cooldown};
  }
}
