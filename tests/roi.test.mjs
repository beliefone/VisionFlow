import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Fusion} from '../extension/engine.mjs';
import {roiSquare,remapLandmarks,readThumbBox} from '../extension/locator.mjs';
import {bestThumb,ThumbVotes} from '../extension/roi_vote.mjs';
import {RoiStream} from '../extension/roi_stream.mjs';
const fixtures=JSON.parse(readFileSync(new URL('./aux-samples.json',import.meta.url)));
const vote=(t,key=0)=>({x:.3,y:.4,t,key,quality:.95,agrees:true});
test('YOLO letterboxing and padded crop preserve global landmark coordinates',()=>{
  for(const [w,h] of [[320,240],[240,320],[176,100]]){
    const box=roiSquare([50,50,110,110,.7,0],w,h,2);
    const [p]=remapLandmarks([{x:.5,y:.5,z:.1}],box,w,h);
    assert.equal(p.x,.5);assert.equal(p.y,w===176?46/91:.5);assert.ok(p.z>0);
  }
  assert.equal(roiSquare([20,20,20,30,.9],120,130),undefined);
  assert.equal(roiSquare([0,20,50,30,.001],120,130),undefined);
});
test('Only real thumb candidates use the landmark model; four rotations give one vote',async()=>{
  const net={read:async()=>({points:fixtures.like.frame.points,score:.99})};
  const box=[20,20,60,60,.15,0];
  const views=await readThumbBox(net,null,120,120,box);
  assert.equal(views.length,4);
  assert.equal(bestThumb(box,views).key,0);
  assert.equal(bestThumb(box,[]),undefined);
  assert.equal(bestThumb(box,[...views,{points:fixtures.clearSocial.frame.points,score:.99}]),undefined);
  assert.deepEqual(await readThumbBox(net,null,120,120,[20,20,60,60,.9,1]),[]);
});
test('Duplicate, stale, future, incomplete or moving samples cannot form a hold',()=>{
  for(const kind of ['same','stale','ahead','motion','weak','few']){
    const w=new ThumbVotes();
    for(let t=0;t<900;t+=80){
      const v=vote(kind==='same'?0:kind==='stale'?t-200:kind==='ahead'?t+1:t);
      if(kind==='motion')v.x=t/900;
      if(kind==='weak')v.agrees=false;
      if(kind==='few'&&t>160)continue;
      assert.equal(w.observe(t,v,false),undefined);
    }
  }
});
function run(fn,options={}){
  const e=new Fusion(),out=[];
  if(options.arm)e.arm();
  for(let t=0;t<=3400;t+=80){
    const f=fn(t),s=e.update(f,t,{hand:true},options.hold??850,{allowSocial:t<(options.revoke??Infinity)});
    if(s.result)out.push(s.result.action);
  }
  return out;
}
for(const [key,action] of [[0,'like'],[3,'clearSocial']]){
  const f=t=>({roiEnabled:true,roi:vote(t-80,key)});
  test('ROI recovers '+action+' once and respects release',()=>{
    assert.deepEqual(run(f),[action]);
    assert.deepEqual(run(t=>t>=880&&t<1840?{}:f(t)),[action,action]);
    assert.deepEqual(run(t=>t<960?f(t):{...f(t),...fixtures[action].frame}),[action]);
  });
  test('ROI respects arming, custom hold and permission for '+action,()=>{
    for(const o of [{arm:true},{hold:900},{revoke:0},{revoke:480}])assert.deepEqual(run(f,o),[]);
  });
  test('Other original commands take precedence over '+action,()=>{
    for(const label of ['save','play','pause']){
      assert.deepEqual(run(t=>({...f(t),...fixtures[label].frame})),[label]);
    }
  });
}
test('Direction cancels an uncommitted ROI proposal and keeps original timing',()=>{
  const p={hand:{pointing:true,direction:'食指向左',tipX:.3,tipY:.3,x:.4,y:.4}};
  const old=new Fusion(),next=new Fusion();
  for(let t=0;t<=1500;t+=80){
    const frame=t>=480?p:{};
    const actual=next.update({...frame,roiEnabled:true,roi:vote(t-80)},t);
    assert.deepEqual(actual.result,old.update(frame,t).result);
  }
});
test('Late worker replies and reused video timestamps are not fresh evidence',()=>{
  const stream=new RoiStream();
  stream.worker={terminate(){}};stream.busy=true;
  const src={width:200,height:150};
  stream.update(src,100,{});
  stream.latest=vote(110);
  const a={},b={};stream.update(src,160,a);stream.update(src,200,b);
  assert.ok(a.roi);assert.equal(b.roi,undefined);
  stream.latest=vote(200);
  stream.update(src,210,{hand:{pointing:true}});assert.equal(stream.latest,null);
  stream.close();
});
test('A cropped thumb at the margin cannot initiate an account action',()=>{
  for(const x of [.02,.96]){
    assert.deepEqual(run(t=>({roiEnabled:true,roi:{...vote(t-80),x}})),[]);
  }
});
test('A thumb seen immediately after a point does not operate on the next video',()=>{
  const point={hand:{direction:'食指向左',pointing:true,x:.2,y:.3,tipX:.1,tipY:.3}};
  const events=run(t=>t<320?point:t<1120?{roiEnabled:true,roi:vote(t-80)}:{});
  assert.deepEqual(events,['prev']);
});
