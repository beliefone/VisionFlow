import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Fusion,controlSettings} from '../extension/engine.mjs';
import {PlaybackAssist,predictHand} from '../extension/playback.mjs';
import {hog64} from '../extension/hog.mjs';

const image={width:320,height:240};
const frame=(props={})=>({hand:{label:'None',score:.5,x:.5,y:.5,...props},
  points:Array.from({length:21},(_,i)=>({x:.4+.01*i,y:.3+.02*i}))});

// A collinear array suffices for the crop tests above. Decision tests use
// different hand shapes so they exercise the landmark checks as well.
function pose(label,score=.95){
  const p=Array.from({length:21},()=>({x:.5,y:.6}));
  p[0]={x:.5,y:.85};
  for(const [j,i] of [8,12,16,20].entries()){
    const x=.36+j*.09;
    p[i-3]={x,y:.6};
    p[i-2]={x,y:.5};
    const long=label==='Open_Palm'||(label==='Victory' && j<2);
    p[i]={x:long?x+(j-1.5)*.07:x,y:long?.32:.64};
  }
  p[2]={x:.34,y:.59};
  p[4]={x:.3,y:label==='Thumb_Up'?.28:label==='Thumb_Down'?.84:.58};
  return {points:p,hand:{x:.5,y:.6,label,score,open:label==='Open_Palm',victory:label==='Victory'}};
}
test('HOG dimensions, zero patch, global normalization and SVM output',()=>{
  const pix=new Uint8ClampedArray(64*64*4);
  assert.equal(hog64(pix).some(Boolean),false);
  pix.fill(255,64*32*4);
  const x=hog64(pix);
  assert.equal(x.length,1764);
  assert.ok(Math.abs(Math.hypot(...x)-1)<1e-6);
  assert.ok([0,1,2,3,4].includes(predictHand(x)));
});
test('Playback assist is opt-in and only a boolean can enable it',()=>{
  for(const value of [undefined,false,1,'true',null])assert.equal(controlSettings({playbackAssist:value}).playbackAssist,false);
  assert.equal(controlSettings({playbackAssist:true}).playbackAssist,true);
});
test('Existing gestures and high scoring non-targets bypass HOG',()=>{
  const assist=new PlaybackAssist(()=>assert.fail('unexpected evaluation'));
  for(const h of [{direction:'食指向右'},{pointing:true},{open:true},{victory:true},{score:.85},
    ...['Thumb_Up','Thumb_Down','Victory','Open_Palm','Closed_Fist','Pointing_Up'].map(label=>({label}))])
    assert.equal(assist.update(image,0,frame(h)),undefined);
});
test('Only palm or fist may propose a command, after three matching frames',()=>{
  for(let i=0;i<5;i++){
    const assist=new PlaybackAssist((_,box)=>{
      assert.deepEqual(box,{x:83,y:43,side:154});return i;
    });
    for(const t of [0,50])assert.ok(!assist.update(image,t,frame()).action);
    assert.equal(assist.update(image,100,frame()).action,['pause','play'][i]);
  }
});
test('Missing points may only continue a matching prediction for 180 ms',()=>{
  let id=1;
  const assist=new PlaybackAssist(()=>id);
  assert.equal(assist.update(image,0,{}),undefined);
  assist.update(image,20,frame());
  assert.equal(assist.update(image,40,{}),undefined);
  for(const t of [60,100,140])assist.update(image,t,frame());
  assert.equal(assist.update(image,200,{}).action,'play');
  assert.equal(assist.update(image,320,{}).tracked,true);
  assert.equal(assist.update(image,321,{}),undefined);
  for(const t of [400,450,500])assist.update(image,t,frame());
  id=0;
  assert.ok(!assist.update(image,550,{}).action);
});
test('Confirmation is cleared by ambiguity, time jumps and stream changes',()=>{
  let id=1;
  const a=new PlaybackAssist(()=>id);
  for(const t of [0,50])a.update(image,t,frame());
  id=0;
  for(const t of [100,150,500,550,10,20])assert.ok(!a.update(image,t,frame()).action);
  assert.ok(!a.update({...image,width:330},30,frame()).action);
  a.reset();
  assert.equal(a.update(image,50,{}),undefined);
});
test('Supplement follows hold, conflict wait, release, and cannot issue social commands',()=>{
  for(const [action,expected] of [['pause',950],['play',1150],['like',null],['next',null]]){
    for(const playbackAssist of [true,false]){
      const f=new Fusion(),out=[];
      for(let t=0;t<=2800;t+=50){
        const result=f.update({playback:{action}},t,{hand:true},850,{playbackAssist,allowSocial:true}).result;
        if(result)out.push([result.action,t]);
      }
      assert.deepEqual(out,playbackAssist && expected?[[action,expected]]:[]);
    }
  }
});
test('Playback evidence never overrides an original command or enables a disabled channel',()=>{
  for(const mode of ['nod','hand','disabled']){
    const f=new Fusion(),out=[];
    for(let t=0;t<=2000;t+=50){
      const result=f.update({...pose('Open_Palm'),playback:{action:'play'}},t,{hand:mode!=='disabled'},850,
        {controlMode:mode,playbackAssist:true}).result;
      if(result)out.push(result.action);
    }
    assert.deepEqual(out,mode==='hand'?['pause']:[]);
  }
});

for(const [label,command,ms] of [
  ['Open_Palm','pause',950],['Closed_Fist','play',1150],
  ['Thumb_Up','like',1250],['Thumb_Down','clearSocial',1250],['Victory','save',1250]
]){
  test('Five-command mapping, timing and authorization: '+command,()=>{
    for(const playbackAssist of [false,true])for(const allowSocial of [false,true]){
      const f=new Fusion(),events=[],denied=[];
      const assist=new PlaybackAssist(()=>assert.fail('recognized gesture must bypass SVM'));
      const h=pose(label);
      for(let t=0;t<=3000;t+=50){
        if(playbackAssist)h.playback=assist.update(image,t,h);
        const state=f.update(h,t,{hand:true},850,{playbackAssist,allowSocial});
        if(state.result)events.push([state.result.action,t]);
        denied.push(...state.denied.map(e=>e.action));
      }
      const blocked=!allowSocial && !['pause','play'].includes(command);
      assert.deepEqual(events,blocked?[]:[[command,ms]]);
      assert.deepEqual(denied,blocked?[command]:[]);
    }
  });
}

function holdPose(frame,opts={}){
  const f=new Fusion(),out=[];
  for(let t=0;t<=2400;t+=50){
    const result=f.update(frame,t,{hand:true},850,{playbackAssist:true,allowSocial:true,...opts}).result;
    if(result)out.push(result.action);
  }
  return out;
}
test('Weak scores require matching thumb direction, flexion and permission',()=>{
  for(const [label,command] of [['Thumb_Up','like'],['Thumb_Down','clearSocial']]){
    const a=pose(label,.51);
    assert.deepEqual(holdPose(a),[command]);
    assert.deepEqual(holdPose(a,{allowSocial:false}),[]);
    assert.deepEqual(holdPose(pose(label,.49)),[]);
    a.points[20].y=.25;
    assert.deepEqual(holdPose(a),[]);
    const b=pose(label,.94);
    b.points[4].y=.58;
    assert.deepEqual(holdPose(b),[]);
  }
});
test('A spurious open flag cannot pause or turn a thumb candidate into play',()=>{
  const x=pose('Thumb_Up',.56);x.hand.open=true;
  assert.deepEqual(holdPose(x),['like']);
  x.hand.label='None';x.playback={action:'play'};
  assert.deepEqual(holdPose(x),[]);
});
test('A real directional gesture keeps priority, and a compact fist stays distinct',()=>{
  const x=pose('Thumb_Up',.57);x.hand.direction='食指向右';x.hand.pointing=true;
  assert.deepEqual(holdPose(x),['next']);
  assert.deepEqual(holdPose(pose('Closed_Fist',.51)),['play']);
});
test('A V needs separated fingertips and folded remaining digits',()=>{
  const v=pose('Victory',.6);
  assert.deepEqual(holdPose(v),['save']);
  v.points[12].x=v.points[8].x;
  assert.deepEqual(holdPose(v),[]);
});
test('A momentary label or a missing hand cannot trigger an account action',()=>{
  const f=new Fusion();
  for(let t=0;t<2200;t+=50)
    assert.equal(f.update(t<600?pose('Thumb_Up',.57):{},t,{hand:true},850,{allowSocial:true}).result,undefined);
});

import {ThumbRecovery, validThumb} from '../extension/thumb.mjs';

test('Two-scale scan backs off on misses and needs a fresh match on every retry',()=>{
  const calls=[];
  const model=new ThumbRecovery((src,w,h,r)=>{
    calls.push(r);
    if(calls.length===2)return pose('Thumb_Up',.7);
  });
  assert.equal(model.update(image,0,{}),undefined);
  assert.equal(model.update(image,250,{}),undefined);
  assert.equal(model.update(image,300,{}).recovered,.7);
  assert.equal(model.update(image,400,{}),undefined);
  assert.equal(model.update(image,540,{}),undefined);
  assert.deepEqual(calls,[.5,.7,.7]);
  model.reset();
  model.update(image,550,{});
  assert.equal(calls.at(-1),.5);
});
test('A full-frame label, an open hand, victory or a direction blocks the crop',()=>{
  const recovery=new ThumbRecovery(()=>assert.fail('unexpected second pass'));
  for(const h of [{label:'Closed_Fist'},{open:true},{victory:true},{direction:'食指向右'}])
    assert.equal(recovery.update(image,1,frame(h)),undefined);
});
test('Crop rejects mismatched geometry, wrong hand and weak evidence',()=>{
  const a=pose('Thumb_Up',.65);
  assert.equal(validThumb({},a),true);
  assert.equal(validThumb({},pose('Thumb_Up',.649)),false);
  assert.equal(validThumb({},pose('Closed_Fist')),false);
  assert.equal(validThumb({hand:{}},a),false);
  const other=pose('None');
  other.points[9].x=1;
  assert.equal(validThumb(other,a),false);
  a.hand.label='Thumb_Down';
  assert.equal(validThumb({},a),false);
  a.hand.label='Thumb_Up';a.hand.direction='食指向右';
  assert.equal(validThumb({},a),false);
});
test('Recovery does not bypass permission, hold time or repeat protection',()=>{
  for(const [label,action] of [['Thumb_Down','clearSocial'],['Thumb_Up','like']]){
    const model=new ThumbRecovery(()=>pose(label,.75));
    const x=model.update(image,0,{});
    assert.deepEqual(holdPose(x,{allowSocial:false}),[]);
    assert.deepEqual(holdPose(x),[action]);
    const f=new Fusion();
    for(let t=0;t<2000;t+=100)
      assert.equal(f.update(t<700?x:{},t).result,undefined);
  }
});
test('A stream gap, backward time and a resolution change reset the scan',()=>{
  const calls=[];
  const model=new ThumbRecovery((s,w,h,r)=>{calls.push(r)});
  for(const [t,width] of [[100,320],[0,320],[600,320],[610,640]])model.update({width,height:240},t,{});
  assert.deepEqual(calls,[.5,.5,.5,.5]);
});

function strongThumb(label='Thumb_Up',score=.84){
  const x=pose(label,score);
  x.hand.depth=true;
  return x;
}
function motionTrace(fn,config=()=>({}),step=100,end=2200){
  const engine=new Fusion(),events=[];
  for(let i=0;i*step<=end;i++){
    const t=i*step;
    const {result}=engine.update(fn(t),t,{hand:true},850,{allowSocial:true,...config(t)});
    if(result)events.push([t,result.action]);
  }
  return events;
}
test('Video consensus shortens only clear, stable thumbs, once per hold',()=>{
  for(const [label,action] of [['Thumb_Up','like'],['Thumb_Down','clearSocial']]){
    assert.deepEqual(motionTrace(()=>strongThumb(label)),[[700,action]]);
    assert.deepEqual(motionTrace(()=>strongThumb(label,.68)),[[1300,action]]);
    assert.deepEqual(motionTrace(()=>pose(label,.99)),[[1300,action]]);
    assert.deepEqual(motionTrace(t=>t<400?strongThumb(label):{}),[]);
    assert.deepEqual(motionTrace(t=>t===200||t>=600?{}:strongThumb(label)),[]);
    assert.deepEqual(motionTrace(t=>t>=600?{}:strongThumb(t===200?'Victory':label)),[]);
    assert.deepEqual(motionTrace(t=>t>=600?{}:strongThumb(label),()=>({}),200),[]);
  }
});
test('A hand position jump is not stable video evidence',()=>{
  assert.deepEqual(motionTrace(t=>{
    const f=strongThumb();f.hand.x=t<200?.15:.58;
    return t<600?f:{};
  }),[]);
});
test('A longer user hold takes priority over consensus; revocation cancels a queued action',()=>{
  const f=new Fusion(),events=[];
  for(let t=0;t<2400;t+=100){
    const s=f.update(strongThumb(),t,undefined,1200);
    if(s.result)events.push([t,s.result.action]);
  }
  assert.deepEqual(events,[[1600,'like']]);
  assert.deepEqual(motionTrace(()=>strongThumb(),t=>({allowSocial:t<500})),[]);
  assert.deepEqual(motionTrace(()=>strongThumb(),()=>({allowSocial:false})),[]);
});
test('Fast thumb still checks conflicts before dispatch',()=>{
  const p={hand:{pointing:true,direction:'食指向左',x:.5,y:.6,tipX:.65,tipY:.6}};
  assert.deepEqual(motionTrace(t=>t<450?strongThumb():p,()=>({}),50),[[650,'conflict']]);
});
test('Uncertain point on a spread hand cannot switch the video',()=>{
  const p=pose('Open_Palm');
  Object.assign(p.hand,{label:'None',depth:true,pointing:true,direction:'食指向右'});
  assert.deepEqual(motionTrace(()=>p),[]);
});
test('Third retry mirrors the full frame and maps it back before deciding',()=>{
  const calls=[];
  const model=new ThumbRecovery((s,w,h,r)=>{
    calls.push(r);
    if(r===1)return strongThumb();
  });
  for(const t of [0,300,600,700])model.update(image,t,{});
  assert.deepEqual(calls,[.5,.7,1,1]);
});
test('6 fps accepts four high-confidence observations over 500 ms, never a weak or broken streak',()=>{
  const step=1000/6;
  for(const label of ['Thumb_Up','Thumb_Down']){
    const high=motionTrace(t=>t<600?strongThumb(label):{},undefined,step);
    assert.equal(high.length,1);
    assert.equal(high[0][1],label==='Thumb_Up'?'like':'clearSocial');
    assert.deepEqual(motionTrace(t=>t<600?strongThumb(label,.77):{},undefined,step),[]);
    assert.deepEqual(motionTrace(t=>t<600 && t!==step?strongThumb(label):{},undefined,step),[]);
    assert.deepEqual(motionTrace(t=>t<450?strongThumb(label):{},undefined,step),[]);
  }
});
test('A stray direction cannot rearm an uninterrupted thumb; releasing it still works',()=>{
  for(const [label,action] of [['Thumb_Up','like'],['Thumb_Down','clearSocial']]){
    const out=motionTrace(t=>{
      if(t>=3100 && t<3600)return {};
      const x=strongThumb(label);
      if(t===1900)Object.assign(x.hand,{direction:'食指向右',pointing:true});
      return x;
    },undefined,100,5000);
    assert.deepEqual(out,[[700,action],[4300,action]]);
  }
});
test('A still-labelled thumb cannot turn into a point until released',()=>{
  const events=motionTrace(t=>{
    const f=strongThumb();
    if(t>1800)Object.assign(f.hand,{pointing:true,direction:'食指向左'});
    if(t>=2600)return {hand:{label:'None',pointing:true,direction:'食指向左'}};
    return f;
  },undefined,100,3400);
  assert.deepEqual(events,[[700,'like'],[2800,'prev']]);
});
