// All times are in ms. Model coefficients are signals, not calibrated intent probabilities.
export const actions = {like:'点赞', next:'下一条', pause:'暂停', play:'播放', save:'收藏', clearSocial:'取消点赞和收藏', prev:'上一条'};
export const isSocial=action=>['like','save','clearSocial'].includes(action);
export const commands = [
  ['hand','食指向右','next'],['hand','食指向左','prev'],
  ['hand','竖起拇指','like'],['hand','举起手掌','pause'],
  ['hand','握拳','play'],['hand','比 V','save'],['hand','拇指朝下','clearSocial']
];
const index = new Map(commands.map(([mode,name,action])=>[name,{mode,name,action}]));
const mean = (a=0,b=0)=>(a+b)/2;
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
const pointDurations={standard:250,sensitive:120,light:100};
export function fingerSettings(holdMs=850,level){
  const duration=pointDurations[level]||pointDurations.sensitive;
  return {pointMs:Math.max(100,Math.round(holdMs*duration/850))};
}
const isDirection=name=>name==='食指向右'||name==='食指向左';
const hands = {Thumb_Up:'竖起拇指',Thumb_Down:'拇指朝下',Open_Palm:'举起手掌',Closed_Fist:'握拳',Victory:'比 V'};
// Preserve an older opt-out of face processing until the user chooses otherwise.
export function guardSettings(prefs={}){
  return {
    controlHand:['left','right'].includes(prefs.controlHand)?prefs.controlHand:'any',
    mouthGuard:prefs.mouthGuard??(prefs.autoPause!==false),
    motionGuard:prefs.motionGuard!==false
  };
}
export function mouthRegion(p){
  if(!p?.[454])return;
  const x=mean(p[13].x,p[14].x),y=mean(p[13].y,p[14].y);
  const rx=Math.max(Math.abs(p[454].x-p[234].x)*.43,Math.abs(p[291].x-p[61].x)*.95);
  const ry=Math.max(Math.abs(p[152].y-p[1].y)*.62,Math.abs(p[152].y-p[10].y)*.25);
  if(rx>0 && ry>0)return {x,y,rx,ry};
}
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const zoneDistance=(p,z)=>Math.hypot((p.x-z.x)/z.rx,(p.y-z.y)/z.ry);
const hasPose=h=>h.direction || h.pointing || h.open || h.victory || (hands[h.label] && h.score>=.45);
function guardHand(track,{hand:h,points},zone,t,motionGuard){
  const path=track.path;
  while(path.length && t-path[0].t>(path.length===1?450:220))path.shift();
  const near=zone && (zoneDistance(h,zone)<=1 ||
    points?.some((p,i)=>i>0 && zoneDistance(p,zone)<=1));
  if(near){
    track.blocked=true;
    track.relaxed=null;
  }
  if(track.blocked){
    path.length=0;
    if(near || hasPose(h))track.relaxed=null;
    else track.relaxed??=t;
    if(track.relaxed==null || t-track.relaxed<300)
      return near?'靠近嘴部 · 已忽略':'请放下手或放松 0.3 秒';
    track.blocked=false;
  }
  if(motionGuard){
    // Follow the palm, not the fingertip. Extending a finger in place stays fast.
    for(const p of path){
      const dt=t-p.t,travel=distance(h,p);
      if(dt<45 || travel<.035)continue;
      const toward=zone && zoneDistance(h,zone)<2.6 && distance(p,zone)-distance(h,zone)>travel*.65;
      if(travel*1000/dt>(toward ? .28 : .72)){
        track.settle=t+160;
        break;
      }
    }
    path.push({x:h.x,y:h.y,t});
    if(t<track.settle)return '手在移动 · 请停稳';
  }
}

// Match by palm position before choosing a controller. The detector may reorder
// its results on every frame. Each hand keeps its own mouth lock and motion history.
export class HandTracker {
  constructor(){this.tracks=[]}
  select(candidates,faceZone,t,options){
    const {mouthGuard,motionGuard,controlHand}=guardSettings(options);
    if(this.mouthGuard!==mouthGuard || this.motionGuard!==motionGuard || this.controlHand!==controlHand){
      this.tracks=[];this.active=null;
      this.mouthGuard=mouthGuard;this.motionGuard=motionGuard;this.controlHand=controlHand;
    }
    if(!mouthGuard || t<this.last || t-this.last>1000)this.zone=null;
    if(mouthGuard && faceZone){this.zone=faceZone;this.seen=t}
    if(t-this.seen>1000)this.zone=null;
    // At low frame rates consecutive samples can be over 300 ms apart.
    // Require a missing observation before treating that gap as a release.
    this.tracks=this.tracks.filter(tr=>t>=tr.t && (tr.t===this.last?t-tr.t<=450:t-tr.t<300));
    this.last=t;
    const eligible=candidates.filter(({hand:h})=>controlHand==='any' ||
      (h.side===controlHand && h.sideScore>=.65));
    const matches=new Map(),used=new Set(),pairs=[];
    for(const c of eligible)for(const tr of this.tracks){
      const sameSide=tr.hand.side===c.hand.side;
      const cost=distance(c.hand,tr.hand)+(sameSide?0:.15);
      if(cost<.42 || (tr.blocked && sameSide))pairs.push({c,tr,cost});
    }
    for(const {c,tr} of pairs.sort((a,b)=>a.cost-b.cost)){
      if(!used.has(tr) && !matches.has(c)){used.add(tr);matches.set(c,tr)}
    }
    const choices=eligible.map(c=>{
      let tr=matches.get(c);
      if(!tr){tr={path:[]};this.tracks.push(tr)}
      tr.hand=c.hand;tr.t=t;
      const guard=guardHand(tr,c,this.zone,t,motionGuard);
      return {c,tr,guard};
    });
    const out={zone:this.zone};
    const current=choices.find(v=>v.tr===this.active);
    const ready=choices.filter(v=>!v.guard);
    const chosen=ready.find(v=>v===current && hasPose(v.c.hand)) ||
      ready.find(v=>hasPose(v.c.hand)) || ready.find(v=>v===current) || ready[0] || current || choices[0];
    if(chosen){
      out.switched=!!this.active && chosen.tr!==this.active;
      this.active=chosen.tr;
      Object.assign(out,chosen.c,{guard:chosen.guard});
    }else if(candidates.length){
      out.guard=controlHand==='left'?'仅接受左手':'仅接受右手';
    }
    return out;
  }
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
    this.tracks={hand:[]}; this.latches={}; this.pending=[];
    this.awaySince=null;this.autoPaused=false;this.relaxedSince=null;this.releaseDirection=false;
    this.until=0; this.cooldown=1400; this.last=-1; this.arming=false; this.armStart=null; this.initial=new Map(); this.lastFinger=-Infinity;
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
    const {allowSocial=true}=options;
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
        const result=this.autoPaused?undefined:{action:'pause',events:[{name:'离屏 10 秒',action:'pause',mode:'attention',t}]};
        this.autoPaused=true;this.pending=[];this.latches={};this.tracks={hand:[]};
        return {rows,denied,arming:false,pending:[],wait:0,result,away:true};
      }
    }else{
      this.awaySince=null;
      if(this.autoPaused){this.arm();this.last=t;this.armStart=t}
    }
    if(frame.guard || frame.switched){
      this.pending=[];this.tracks.hand=[];this.latches={};this.lastFinger=-Infinity;
      if(frame.guard){
        rows.hand={name:frame.guard};
        return {rows,guard:frame.guard,denied,arming:this.arming,pending:[],wait:0};
      }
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
    if(!rows.hand && h) rows.hand={name:suppressPalm?'手掌请停稳':moving?'请停稳':h.pointing?'请指向左或右':'跟踪中'};
    let result;
    const fingerOnly=this.pending.length && this.pending.every(e=>isDirection(e.name));
    if(fingerOnly || (this.pending.length && t-this.pending[0].t>=360)){
      const events=this.pending;this.pending=[];
      const kinds=new Set(events.map(e=>e.action));
      result={action:kinds.size===1?events[0].action:'conflict',events};
      this.cooldown=fingerOnly?600:1400;
      this.until=t+this.cooldown;
      this.tracks={hand:[]};
    }
    return {rows,result,denied,arming:this.arming,pending:this.pending,wait:Math.max(0,this.until-t),cooldown:this.cooldown};
  }
}
