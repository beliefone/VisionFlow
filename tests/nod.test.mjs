import test from 'node:test';
import assert from 'node:assert/strict';
import {Fusion,controlSettings} from '../extension/engine.mjs';

const nod={controlMode:'nod',autoPause:true,allowSocial:true};
const pose=(pitch=0,yaw=0)=>({head:{pitch,yaw}});
const pulse=t=>Math.max(0,13-Math.abs(t-1000)*.045);
function replay(frame,dt=50,end=3500){
  const engine=new Fusion(),results=[];
  engine.arm();
  for(let t=0;t<=end;t+=dt){
    const state=engine.update(frame(t),t,undefined,850,nod);
    assert.ok(state.rows.head && !state.rows.hand && !state.denied.length && !state.pending.length);
    if(state.result)results.push(state.result);
  }
  return results;
}
test('默认保留手势版，只有明确选择纯享懒人版才用点头',()=>{
  assert.equal(controlSettings().controlMode,'hand');
  assert.equal(controlSettings({controlMode:'nod'}).controlMode,'nod');
  assert.equal(controlSettings({controlMode:'invalid'}).controlMode,'hand');
  const engine=new Fusion();
  for(let t=0;t<3000;t+=50)assert.ok(!engine.update(pose(pulse(t)),t).result);
});
test('从不同坐姿自然点头，只在回正后发一次 next',()=>{
  for(const dt of [33,50,100,160,200])for(const rest of [-12,0,14]){
    const results=replay(t=>pose(rest+pulse(t),6),dt);
    assert.deepEqual(results.map(r=>r.action),['next']);
    assert.equal(results[0].events[0].mode,'head');
    assert.ok(results[0].events[0].t>1000);
  }
});
test('保持低头、上仰、抖动、转头、短暂丢脸和单帧突变都不触发',()=>{
  for(const frame of [
    t=>pose(t>=700 && t<2400?14:0),t=>pose(-pulse(t)),
    t=>pose(Math.sin(t/100)*3),t=>pose(pulse(t),pulse(t)*2),
    t=>t>=1000 && t<=1100?{}:pose(pulse(t)),t=>pose(t===950?14:0),
    t=>pose(t<650?14:0),t=>pose(t>700?13:0)
  ])assert.deepEqual(replay(frame),[]);
});
test('连续点头不连跳，稳定后可以再点一次',()=>{
  const results=replay(t=>pose(pulse(t)+pulse(t-600)+pulse(t-2600)),50,5000);
  assert.deepEqual(results.map(r=>r.action),['next','next']);
});
test('轻微晃动中夹杂单帧角度突变时不切换',()=>{
  for(const dt of [33,50,100,160]){
    for(const spike of [6,14,25]){
      const frames=[2.6,2.8,spike,2.7,0];
      assert.deepEqual(replay(t=>pose(frames[t/dt-20]??0),dt,4800),[]);
    }
  }
});
test('懒人版屏蔽手势、账号操作和离屏暂停，模式切换清空旧动作',()=>{
  for(const label of ['Open_Palm','Closed_Fist','Thumb_Up','Victory','Thumb_Down']){
    assert.deepEqual(replay(()=>({hand:{x:.5,label,score:.99}}),100,12000),[]);
  }
  const e=new Fusion(),hand={hand:{direction:'食指向右',pointing:true,x:.5}};
  e.update(hand,0);e.update(hand,100);
  for(let t=150;t<=1200;t+=50)assert.ok(!e.update({...pose(pulse(t)),...hand},t,undefined,850,nod).result);
  for(let t=1250;t<3000;t+=50)assert.ok(!e.update(hand,t).result);
});
test('约 5 度的小幅点头可以触发，回正前没有指令',()=>{
  for(const dt of [33,40,50,66,80,100])for(const angle of [-8,0,11]){
    const results=replay(t=>pose(angle+Math.max(0,5.2-Math.abs(t-1000)*.016)),dt);
    assert.deepEqual(results.map(r=>r.action),['next']);
    assert.ok(results[0].events[0].t>1100);
  }
});
test('3 度以内的波动、单帧小幅突变和低头看手机都不切换',()=>{
  for(const dt of [16,33,50,66,100]){
    for(const get of [t=>pose(3*Math.sin(t/80)),t=>pose(3*Math.sin(t/120)),t=>pose(t===1000?6:0),
      t=>pose(t>700 && t<2200?6:0),t=>pose(t>700?5.5:0)]){
      assert.deepEqual(replay(get,dt),[]);
    }
  }
});
