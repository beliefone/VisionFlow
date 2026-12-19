import test from 'node:test';
import assert from 'node:assert/strict';
import {Fusion} from '../extension/engine.mjs';

function sample(dx,dy,raw,other=.62){
  const points=Array.from({length:21},()=>({x:.5,y:.50}));
  points[0].y=.70;
  points[17].x=.6;
  for(const i of [6,7,8])points[i]={x:.5+dx*(i-5)/3,y:.5+dy*(i-5)/3};
  for(const i of [12,16,20])points[i].y=other;
  return {points,hand:{x:.5,y:.5,tipX:points[8].x,tipY:points[8].y,depth:true,
    direction:raw,label:'None',pointing:!!raw,score:.8}};
}
function events(fn,switchAxis='horizontal',fingerLevel='sensitive'){
  const engine=new Fusion(),out=[];
  for(let t=0;t<=2400;t+=20){
    const state=engine.update(fn(t),t,{hand:true},850,{switchAxis,fingerLevel});
    if(state.result)out.push([state.result.action,t]);
  }
  return out;
}
test('A slight tilt must not trigger the unselected axis in 3D tracks',()=>{
  for(const sign of [1,-1]){
    assert.deepEqual(events(()=>sample(.055,sign*.25,'食指向左')),[]);
    assert.deepEqual(events(()=>sample(sign*.22,.065,'食指向下'),'vertical'),[]);
  }
});
test('Isolated side-view index needs at least 200 ms of stable projection',()=>{
  for(const sign of [1,-1]){
    const pose=sample(sign*.22,-.02,null);
    const command=sign>0?'prev':'next';
    assert.deepEqual(events(()=>pose),[[command,200]]);
    assert.deepEqual(events(()=>pose,'horizontal','standard'),[[command,260]]);
    assert.deepEqual(events(t=>t<200?pose:{}),[]);
    assert.deepEqual(events(()=>pose,'vertical'),[]);
    pose.hand.victory=true;
    assert.deepEqual(events(()=>pose),[]);
  }
});
test('An ambiguous label with uncurled fingers cannot switch when holding an object',()=>{
  assert.deepEqual(events(()=>sample(.02,-.25,'食指向上',.49),'vertical'),[]);
});
test('Turning the index across axes is not a release',()=>{
  const a=sample(.22,.03,'食指向左'),b=sample(-.22,0,'食指向右');
  const upright=sample(.046,-.24,'食指向左');
  assert.deepEqual(events(t=>t<600?a:t<1200?upright:b),[['prev',120]]);
  assert.deepEqual(events(t=>t<600?a:t<1200?{}:b),[['prev',120],['next',1320]]);
});
test('A foreshortened downward index requires separation and rejects an open palm',()=>{
  const f=sample(.01,.33,null);
  f.points[4].x=.65;f.points[12].y=.8;f.points[16].y=.71;
  assert.deepEqual(events(()=>f,'vertical'),[['next',200]]);
  assert.deepEqual(events(()=>f),[]);
  f.hand.open=true;
  assert.deepEqual(events(()=>f,'vertical'),[]);
});
test('Only a confirmed switch with an unseen face renews the ten-second inactivity timer',()=>{
  function run(head,at){
    const engine=new Fusion(),out=[];
    for(let t=0;t<20000;t+=40){
      const f=t>=at && t<at+800?sample(.22,0,'食指向左'):{};
      const s=engine.update({...f,head},t,{hand:true},850,{autoPause:true});
      if(s.result)out.push([s.result.action,t]);
    }
    return out;
  }
  assert.deepEqual(run(null,8000),[['prev',8120],['pause',18120]]);
  assert.deepEqual(run({yaw:44,pitch:0},8000),[['prev',8120],['pause',10000]]);
  assert.deepEqual(run(null,12000),[['pause',10000]]);
});

import {classifyPoint} from '../extension/models/point-mlp.mjs';
test('Point classifier keeps the screen axes after centering and uniform scaling',()=>{
  const f=sample(0,-.24,'食指向上');
  const v=classifyPoint(f.points),w=classifyPoint(f.points.map(p=>({x:.5*p.x+.17,y:.5*p.y+.13})));
  assert.equal(v.name,'食指向上');
  assert.equal(v.name,w.name);
  assert.ok(v.score>.95 && Math.abs(v.score-w.score)<1e-8);
  assert.equal(classifyPoint([]),null);
  assert.equal(classifyPoint(Array(21).fill({x:.3,y:.4})),null);
});
test('Early confirmation needs three observations, matching direction and default hold',()=>{
  const f=sample(0,-.24,'食指向上');
  function at(times,level='sensitive',ms=850,frame=f){
    const e=new Fusion();
    return times.filter(t=>e.update(frame,t,{hand:true},ms,{switchAxis:'vertical',fingerLevel:level}).result);
  }
  assert.deepEqual(at([0,40,80,120,200,2000]),[80]);
  assert.deepEqual(at([0,80]),[]);
  assert.deepEqual(at([0,40,80,120,240,260],'standard'),[260]);
  assert.deepEqual(at([0,40,80,120,160],'sensitive',900),[160]);
  assert.deepEqual(at([0,40,80,120],'sensitive',850,{...f,hand:{...f.hand,depth:false}}),[120]);
});
test('An MLP vote cannot bypass arming, selected axis, motion veto or release',()=>{
  const f=sample(.01,-.24,'食指向上'),a=new Fusion(),b=new Fusion(),c=new Fusion();
  a.arm();
  for(let t=0;t<1000;t+=40){
    assert.ok(!a.update(f,t,{hand:true},850,{switchAxis:'vertical'}).result);
    assert.ok(!b.update(f,t,{hand:true},850,{switchAxis:'horizontal'}).result);
    const moving={...f,hand:{...f.hand,tipY:.3+t*.001}};
    assert.ok(!c.update(moving,t,{hand:true},850,{switchAxis:'vertical'}).result);
  }
});
