import test from 'node:test';
import assert from 'node:assert/strict';
import {Fusion,commandsForAxis,indexTip,poseEvidence} from '../extension/engine.mjs';

const points=[
  [50,88],[42,78],[32,70],[25,62],[21,50],
  [41,59],[34,43],[25,42],[22,49],
  [50,56],[50,39],[50,27],[50,15],
  [59,58],[61,41],[63,31],[65,22],
  [67,63],[72,51],[76,44],[80,37]
].map(([x,y])=>({x:x/100,y:y/100}));
function frame(p=points){
  return {points:p,hand:{...indexTip(p,'Open_Palm',.9),label:'Open_Palm',score:.9,x:p[9].x,y:p[9].y}};
}
function replay(signal,options=()=>({allowSocial:false,allowNotInterested:true}),arm=false){
  const e=new Fusion(),events=[],denied=[];
  if(arm)e.arm();
  for(let t=0;t<=5000;t+=50){
    const s=e.update(signal(t),t,undefined,850,{gestureCooldown:0,...options(t)});
    if(s.result)events.push([t,s.result.action]);
    denied.push(...s.denied.map(d=>d.action));
  }
  return {events,denied};
}
test('OK 在两种方向下都对应不感兴趣，左右手、不同大小均可触发一次',()=>{
  for(const axis of ['horizontal','vertical']){
    assert.ok(commandsForAxis(axis).some(([,name,action])=>name==='OK 手势' && action==='notInterested'));
    for(const p of [points,points.map(({x,y})=>({x:1-x*.55,y:y*.55}))]){
      assert.deepEqual(replay(()=>frame(p),()=>({switchAxis:axis,allowNotInterested:true})).events,[[1250,'notInterested']]);
    }
  }
});
test('OK 需要持续确认，放下手才可重做，连接时已有手势不会触发',()=>{
  assert.deepEqual(replay(t=>t<850?frame():{}).events,[]);
  assert.deepEqual(replay(t=>t<1400 && t!==700?frame():{}).events,[]);
  const stray={hand:{label:'Open_Palm',score:.98,x:.5,y:.56}};
  assert.deepEqual(replay(t=>t===1700?stray:frame()).events,[[1250,'notInterested']]);
  assert.deepEqual(replay(t=>t<1400 || t>=2000?frame():{}).events,[[1250,'notInterested'],[3250,'notInterested']]);
  assert.deepEqual(replay(()=>frame(),undefined,true).events,[]);
  assert.deepEqual(replay(()=>frame(),()=>({controlMode:'nod',allowNotInterested:true})).events,[]);
});
test('点赞收藏授权不包含 OK，撤销 OK 会丢弃等待中的指令',()=>{
  assert.deepEqual(replay(()=>frame(),()=>({allowSocial:true})),{events:[],denied:['notInterested']});
  assert.deepEqual(replay(()=>frame(),t=>({allowSocial:true,allowNotInterested:t<1000})).events,[]);
  assert.deepEqual(replay(()=>({hand:{label:'Victory',score:.95,x:.45}})),{events:[],denied:['save']});
});
test('拇指食指分开、食指伸直、其他手指弯曲均不算 OK',()=>{
  for(const [i,q] of [[4,points[2]],[8,{x:.27,y:.27}],[12,points[10]],[16,points[14]],[20,points[18]]]){
    const p=points.slice();p[i]=q;
    assert.equal(poseEvidence(p).ok,false);
    assert.ok(!replay(()=>frame(p)).events.some(([,action])=>action==='notInterested'));
  }
});
