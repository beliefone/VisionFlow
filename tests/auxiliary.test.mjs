import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Fusion} from '../extension/engine.mjs';
import {AuxWindow} from '../extension/aux_window.mjs';
import {classifyAux} from '../extension/models/aux-mlp.mjs';

// Rounded development-frame landmarks. Repeating them tests the state
// machine only; none of these repetitions count as videos in the report.
const cases=JSON.parse(fs.readFileSync(new URL('./aux-samples.json',import.meta.url)));
function trace(fn,{step=50,hold=850,allow=()=>true,axis='horizontal',arm=false}={}){
  const e=new Fusion(), events=[];
  if(arm)e.arm();
  for(let t=0;t<3000;t+=step){
    const {result}=e.update(fn(t),t,{hand:true},hold,{allowSocial:allow(t),switchAxis:axis});
    if(result)events.push([t,result.action]);
  }
  return events;
}
for(const [key,[action,time]] of Object.entries([['like',550],['play',800],['save',800],['clearSocial',650],['pause',950]])){
  test('Auxiliary classification and one action per hold: '+action,()=>{
    const f=cases[action].frame;
    assert.equal(classifyAux(f.points).key,Number(key));
    for(const axis of ['horizontal','vertical']){
      assert.deepEqual(trace(()=>f,{axis}),[[time,action]]);
      assert.deepEqual(trace(t=>t<250?f:{},{axis}),[]);
      assert.deepEqual(trace(()=>f,{axis,arm:true}),[]);
    }
  });
}
test('No social action when permission is missing or withdrawn before dispatch',()=>{
  for(const k of ['like','clearSocial','save']){
    const f=cases[k].frame;
    assert.deepEqual(trace(()=>f,{allow:()=>false}),[]);
    assert.deepEqual(trace(t=>t<600?f:{},{allow:t=>t<450}),[]);
  }
});
test('Custom long holds override the auxiliary classifier',()=>{
  for(const k of ['play','save','like','clearSocial']){
    const f=cases[k].frame;
    assert.deepEqual(trace(t=>t<1000?f:{},{hold:1200}),[]);
    assert.ok(trace(()=>f,{hold:1200})[0][0]>=1400);
  }
});
test('A missing observation, stall, pointing flag or permission change clears fast evidence',()=>{
  const h=cases.like.frame.hand, v={key:0,score:.91};
  const next=(w,t,hand=h,vote=v,allow=true)=>w.update(t,hand,{up:true},vote,allow);
  for(const interrupt of [w=>next(w,200,h,null),w=>next(w,200,{...h,pointing:true}),w=>next(w,200,h,v,false),w=>next(w,200,h,{key:0,score:.35})]){
    const w=new AuxWindow();
    next(w,0);next(w,100);interrupt(w);
    assert.equal(next(w,300).n,1);
    assert.equal(next(w,500).n,1);
  }
});
test('No fast evidence from motion or a sequence without independent labels',()=>{
  const h=cases.like.frame.hand, v={key:0,score:.96};
  for(const mode of ['move','unlabelled']){
    const w=new AuxWindow();let result;
    for(let t=0;t<=400;t+=100)result=w.update(t,mode==='move'?{...h,x:t/1000}:{...h,label:'None'},{up:true},v);
    assert.ok(!result.stable || !result.strong);
  }
});
test('Invalid observations do not result in an auxiliary command',()=>{
  assert.equal(classifyAux(null),null);
  assert.equal(classifyAux(Array(21).fill({x:.45,y:.2})),null);
  assert.equal(classifyAux(Array(20).fill({x:.45,y:.2})),null);
});
test('A brief missing thumb label cannot cause a second like',()=>{
  const f=cases.like.frame;
  const out=trace(t=>t>=900 && t<1150?{...f,hand:{...f.hand,label:'None'}}:f);
  assert.deepEqual(out,[[550,'like']]);
  assert.deepEqual(trace(t=>t>=900 && t<1550?{}:f).map(x=>x[1]),['like','like']);
});
test('Pushing two fingers cannot accelerate a save without independent, steady support',()=>{
  const vote={key:2,score:.99};
  const p={victory:true},h=cases.save.frame.hand;
  for(const mode of ['move','missing']){
    const window=new AuxWindow();
    let s;
    for(let i=0;i<6;i++){
      const hand=mode==='move'?{...h,x:.4+.02*i}:i%2?{...h,label:'None'}:h;
      s=window.update(i*80,hand,p,vote);
    }
    assert.ok(s.strong && !s.steady);
  }
});
