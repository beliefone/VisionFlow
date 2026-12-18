import test from 'node:test';
import assert from 'node:assert/strict';
import {Fusion,HandTracker,guardSettings,mouthRegion} from '../extension/engine.mjs';

const zone={x:.5,y:.5,rx:.10,ry:.12};
function pose(x=.78,label='None',side='left',extra={}){
  return {hand:{x,y:.5,label,score:.95,side,sideScore:.95,...extra}};
}
const point=(x,side)=>pose(x,'None',side,{direction:'食指向右',pointing:true});
function stream(options={}){
  const tracker=new HandTracker(),engine=new Fusion(),results=[];
  function step(t,candidates,face=zone){
    const frame=tracker.select(candidates,face,t,options);
    const state=engine.update(frame,t,undefined,850,options);
    if(state.result)results.push([t,state.result.action]);
    return {state,frame};
  }
  return {step,results};
}
test('新装默认启用防误触，升级时尊重旧版人脸检测偏好',()=>{
  assert.deepEqual(guardSettings(),{controlHand:'any',mouthGuard:true,motionGuard:true});
  assert.equal(guardSettings({autoPause:false}).mouthGuard,false);
  assert.equal(guardSettings({autoPause:false,mouthGuard:true}).mouthGuard,true);
  assert.equal(guardSettings({autoPause:true,mouthGuard:false}).mouthGuard,false);
});
test('保护区跟随嘴唇中心及脸部尺寸',()=>{
  const p=Array.from({length:478},()=>({x:.3,y:.4}));
  p[13].y=.38;p[14].y=.42;p[454].x=.5;p[152].y=.6;
  const a=mouthRegion(p),b=mouthRegion(p.map(({x,y})=>({x:x/2,y:y/2})));
  assert.ok(Math.abs(a.x-.3)<.001 && Math.abs(a.y-.4)<.001);
  assert.ok(a.rx>0 && a.ry>0 && b.rx===a.rx/2 && b.ry===a.ry/2);
  assert.equal(mouthRegion([]),undefined);
});
test('嘴边全部七种指令都拦截，短暂遮脸后仍检查指尖',()=>{
  for(const c of [point(.75),pose(.75,'None','left',{direction:'食指向左'}),
    ...['Thumb_Up','Thumb_Down','Closed_Fist','Open_Palm','Victory'].map(l=>pose(.75,l))]){
    const {step,results}=stream();
    step(0,[]);
    c.points=Array.from({length:21},()=>({x:.75,y:.5}));
    c.points[8]={x:.52,y:.53};
    for(let t=50;t<=2200;t+=50){
      const {state}=step(t,[c],t<800?null:zone);
      assert.match(state.guard,/靠近嘴部/);
      assert.deepEqual(state.pending,[]);
    }
    assert.deepEqual(results,[]);
  }
});
test('嘴边移开后不能沿用原手势，放松 300 ms 后再指只需 120 ms',()=>{
  const {step,results}=stream();
  step(0,[point(.5)]);
  for(let t=40;t<800;t+=40)step(t,[point(.8)],null);
  assert.deepEqual(results,[]);
  for(let t=800;t<1100;t+=50)assert.ok(step(t,[pose()]).state.guard);
  assert.ok(!step(1100,[pose()]).state.guard);
  for(let t=1140;t<=1300;t+=40)step(t,[point(.78)]);
  assert.deepEqual(results,[[1260,'next']]);
});
test('移出镜头满 300 ms 后可重新操作，短暂丢手不能解锁',()=>{
  const {step,results}=stream();
  step(0,[point(.5)]);step(80,[]);
  assert.ok(step(160,[point(.77)]).state.guard);
  step(240,[]);step(360,[]);step(460,[point(.77)]);step(580,[point(.77)]);
  assert.deepEqual(results,[[580,'next']]);
});
test('嘴边和快速移动都能撤销确认中的账号动作',()=>{
  for(const x of [.5,.68]){
    const {step,results}=stream();
    for(let t=0;t<850;t+=50)step(t,[pose(.8,'Thumb_Down')]);
    assert.equal(step(850,[pose(.8,'Thumb_Down')]).state.pending.length,1);
    assert.ok(step(900,[pose(x,'Thumb_Down')]).state.guard);
    for(let t=950;t<=1800;t+=50)step(t,[]);
    assert.deepEqual(results,[]);
  }
});
test('指定控制手按本人左右，另一只手吃东西不影响，低置信度不通过',()=>{
  for(const side of ['left','right']){
    const {step,results}=stream({controlHand:side});
    const other=side==='left'?'right':'left';
    for(let t=0;t<600;t+=40){
      const weak=point(.2,side);weak.hand.sideScore=.55;
      assert.ok(step(t,[point(.82,other),weak]).state.guard);
    }
    for(let t=600;t<1500;t+=40){
      const pair=[point(.2,side),pose(.5,'Closed_Fist',other)];
      const {frame}=step(t,t%80?pair:pair.reverse());
      assert.equal(frame.hand.side,side);
    }
    assert.deepEqual(results,[[720,'next']]);
  }
});
test('双手换序不拼接计时，嘴边的手不会锁住另一只手',()=>{
  const {step,results}=stream();
  step(0,[point(.8,'left')]);step(80,[point(.8,'left')]);
  const a=point(.5,'left'),b=point(.2,'right');
  for(let t=120;t<600;t+=40){
    const {frame}=step(t,t%80?[a,b]:[b,a]);
    assert.equal(frame.hand.side,'right');
  }
  assert.deepEqual(results,[[240,'next']]);
});
test('接近嘴部的慢动作、快速拿取和普通指向分开处理',()=>{
  for(const [x,dx] of [[.78,-.016],[.15,.04]]){
    const {step,results}=stream();
    for(let t=0;t<=240;t+=40)step(t,[point(x+dx*t/40)]);
    assert.deepEqual(results,[]);
    for(let t=280;t<1200;t+=40)step(t,[point(x+dx*6)]);
    assert.equal(results.length,1);
  }
  const {step,results}=stream();
  for(let t=0;t<=200;t+=40)step(t,[point(.8+t*.00003)]);
  assert.deepEqual(results,[[120,'next']]);
});
test('手部过滤不干扰离屏自动暂停，关闭防护后仍可单独操作',()=>{
  const away=stream({autoPause:true});
  for(let t=0;t<12000;t+=100)away.step(t,[point(.5)]);
  assert.deepEqual(away.results,[[10000,'pause']]);
  const plain=stream({mouthGuard:false,motionGuard:false});
  plain.step(0,[point(.5)]);plain.step(120,[point(.5)]);
  assert.deepEqual(plain.results,[[120,'next']]);
});
test('双手均可时，空闲手不会挡住另一只手的明确指向',()=>{
  const {step,results}=stream();
  step(0,[pose()]);
  for(let t=40;t<=280;t+=40)step(t,[pose(),point(.2,'right')]);
  assert.deepEqual(results,[[160,'next']]);
});
test('低帧率连续有手时保留计时和嘴边保护，不把慢帧当作放下手',()=>{
  const {step,results}=stream();
  for(let t=0;t<=1980;t+=330)step(t,[point(.8)]);
  assert.deepEqual(results,[[330,'next']]);
  const locked=stream();
  locked.step(0,[point(.5)]);
  for(let t=330;t<=1980;t+=330)assert.ok(locked.step(t,[point(.8)]).state.guard);
  assert.deepEqual(locked.results,[]);
});
