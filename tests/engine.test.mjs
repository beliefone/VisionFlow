import test from 'node:test';
import assert from 'node:assert/strict';
import {Fusion,commands,indexTip,switchAxis,controlSettings} from '../extension/engine.mjs';
function run(fn,enabled,hold=850,duration=3000){
  const engine=new Fusion(),results=[];
  for(let t=0;t<=duration;t+=50){
    const {result}=engine.update(fn(t),t,enabled,hold);
    if(result)results.push(result.action);
  }
  return results;
}
const smile={mouthSmileLeft:.91,mouthSmileRight:.93};
const hand=(label,x=.5,score=.85)=>({label,x,score});
test('旧设置、微笑、撇嘴、点头和摇头均不再产生指令',()=>{
  assert.equal(commands.length,8);
  assert.ok(commands.every(([mode])=>mode==='hand'));
  for(const axis of ['pitch','yaw'])for(const face of [smile,{mouthFrownLeft:.9,mouthFrownRight:.9}]){
    const e=new Fusion();
    for(let t=0;t<4000;t+=50){
      const s=e.update({face,head:{pitch:0,yaw:0,[axis]:20*Math.sin(t*.009)}},t,
        {face:true,head:true,hand:true},850,{autoPause:true,allowSocial:true});
      assert.ok(!s.result && !s.rows.face && !s.rows.head && !s.denied.length);
    }
  }
});
test('竖拇指保持时只点赞一次',()=>assert.deepEqual(run(()=>({hand:hand('Thumb_Up')}),undefined,850,6000),['like']));
test('摆手不换片，静止手掌暂停',()=>{
  assert.deepEqual(run(t=>t>1550?{}:{hand:hand('Open_Palm',.5+.19*Math.sin(t*.009))}),[]);
  assert.deepEqual(run(()=>({hand:hand('Open_Palm')})),['pause']);
});
test('面部动作不干扰握拳播放',()=>assert.deepEqual(run(()=>({face:smile,hand:hand('Closed_Fist')})),['play']));
test('低分和单次点头不触发',()=>assert.deepEqual(run(t=>({hand:hand('Thumb_Up',.5,.45),head:{pitch:t<800?15*Math.sin(t*.008):0,yaw:0}})),[]));
test('手势保持后必须先释放',()=>assert.deepEqual(run(t=>t>1400&&t<3300?{}:{hand:hand('Victory')},undefined,850,5000),['save','save']));
test('食指和中指分开比 V 可补足分类漏检，并指和短暂经过不收藏',()=>{
  const points=Array.from({length:21},()=>({x:.5,y:.6}));
  points[0].y=.85;points[5].x=.45;points[17].x=.62;
  points[6]={x:.45,y:.45};points[10]={x:.51,y:.45};
  points[8]={x:.38,y:.25};points[12]={x:.59,y:.25};
  const signal=()=>({hand:{...hand('None'),...indexTip(points,'None',.9)}});
  assert.deepEqual(run(signal),['save']);
  assert.deepEqual(run(t=>t<500?signal():{}),[]);
  assert.deepEqual(run(signal,{hand:false}),[]);
  points[8].x=.45;points[12].x=.51;
  assert.deepEqual(run(signal),[]);
});
test('未授权时比 V 只提示收藏权限',()=>{
  const e=new Fusion(),denied=[];
  for(let t=0;t<2500;t+=50){
    const s=e.update({hand:hand('Victory')},t,undefined,850,{allowSocial:false});
    assert.ok(!s.result);denied.push(...s.denied);
  }
  assert.deepEqual(denied.map(d=>d.action),['save']);
});
test('拇指朝下一次取消两项，短暂出现、低分和关闭手势不触发',()=>{
  const down={hand:hand('Thumb_Down')};
  assert.deepEqual(run(()=>down,undefined,850,5000),['clearSocial']);
  assert.deepEqual(run(t=>t<800?down:{}),[]);
  assert.deepEqual(run(()=>({hand:hand('Thumb_Down',.5,.5)})),[]);
  assert.deepEqual(run(()=>down,{hand:false}),[]);
  assert.deepEqual(run(()=>({...down,face:smile})),['clearSocial']);
});
test('未开启点赞收藏时拇指朝下只提示一次',()=>{
  const e=new Fusion(),denied=[];
  for(let t=0;t<2500;t+=50){
    const s=e.update({hand:hand('Thumb_Down')},t,undefined,850,{allowSocial:false});
    assert.ok(!s.result);denied.push(...s.denied);
  }
  assert.deepEqual(denied.map(d=>d.action),['clearSocial']);
});
test('长时间断帧不沿用之前决策',()=>{
  const e=new Fusion();
  for(const t of [0,250,500,750,900,1500,1600])assert.ok(!e.update({hand:hand('Thumb_Up')},t).result);
});

const palm=(y,x=.5)=>({...hand('Open_Palm',x),y});
function slide(t,dy=-.3,dx=0,rest=250){
  const fraction=Math.min(1,Math.max(0,(t-rest)/300));
  return {hand:palm(.5+dy*fraction,.5+dx*fraction)};
}
test('手掌上下移动都不再换片，停稳后只暂停一次',()=>{
  for(const dy of [-.3,.3])assert.deepEqual(run(t=>slide(t,dy),undefined,850,5500),['pause']);
});
test('低分张掌和小范围抖动可以暂停，握拳仍播放',()=>{
  assert.deepEqual(run(t=>({hand:{...palm(.5+.04*Math.sin(t/80)),score:.5}})),['pause']);
  assert.deepEqual(run(()=>({hand:hand('Closed_Fist')})),['play']);
});
test('四指展开时静态分类不确定也能暂停',()=>{
  const points=Array.from({length:21},()=>({x:.5,y:.6}));
  points[0].y=.85;
  for(const i of [8,12,16,20]){points[i-2].y=.45;points[i].y=.25}
  const tip=indexTip(points,'None',.95);
  assert.ok(tip.open && !tip.pointing);
  assert.deepEqual(run(()=>({hand:{...tip,x:.5,y:.65,label:'None',score:.95}})),['pause']);
});
test('举掌暂停后落手不翻页，收手再张掌可再次暂停',()=>{
  assert.deepEqual(run(t=>t<1500?slide(t,.3,0,1000):t>2600?{hand:palm(.5)}:{},undefined,850,4300),['pause','pause']);
});
test('启动保护仅屏蔽旧动作直至释放',()=>{
  const e=new Fusion();e.arm();const out=[];
  for(let t=0;t<=4000;t+=50){
    const state=e.update(t<1550||t>=2250?{hand:palm(.5)}:{},t);
    assert.equal(state.arming,t<450);
    if(t<1550)assert.ok(state.rows.hand.release);
    if(state.result)out.push(state.result.action);
  }
  assert.deepEqual(out,['pause']);
});
test('恢复控制时没有手部输入也能进入就绪状态',()=>{
  const e=new Fusion();e.arm();e.update({},0);e.update({},300);
  assert.equal(e.update({},500).arming,false);
});
test('未授权点赞不阻塞正常播放，也不占用冷却',()=>{
  const e=new Fusion(),out=[];
  for(let t=0;t<=3000;t+=50){
    const state=e.update({face:smile,hand:hand('Closed_Fist')},t,undefined,850,{allowSocial:false});
    if(state.result)out.push(state.result.action);
  }
  assert.deepEqual(out,['play']);
});
// Use raw camera coordinates. The camera preview flips the x axis for the user.
function finger(dx,dy=0,axis){
  const points=Array.from({length:21},()=>({x:.5,y:.6}));
  points[0].y=.8;
  points[6]={x:.5+dx*.44,y:.6+dy*.44};
  points[8]={x:.5+dx,y:.6+dy};
  return {...indexTip(points,'None',.9,undefined,axis),label:'None',score:.9,x:.5,y:.6};
}
test('左右指向按用户左右换片，默认 120 毫秒，保持只触发一次',()=>{
  for(const [dx,action] of [[-.19,'next'],[.19,'prev']]){
    const h=finger(dx,.025);
    assert.deepEqual(run(()=>({hand:h}),undefined,850,5000),[action]);
    const e=new Fusion();
    for(let t=0;t<120;t+=10)assert.ok(!e.update({hand:h},t).result);
    assert.equal(e.update({hand:h},120).result.action,action);
    assert.deepEqual(run(t=>t<150?{hand:h}:{}),[]);
    assert.deepEqual(run(()=>({hand:h}),{hand:false}),[]);
  }
});
test('不同速度、方向及帧率下滑动均不产生指向事件',()=>{
  for(const fps of [10,15,25,30])for(const sign of [-1,1])for(const ms of [80,200,400,800]){
    const e=new Fusion();
    for(let i=0;i<fps*3;i++){
      const t=i*1000/fps,dx=sign*.22*Math.max(0,1-Math.abs(t-1000)/ms);
      const h={...finger(0,-.2),tipX:.5+dx,x:.5+dx};
      const state=e.update({hand:h},t);
      assert.ok(!state.result && !state.pending.length);
    }
  }
});
test('指向与手所在位置无关，抖动可容忍，横向扫过无效',()=>{
  for(const [dx,expected] of [[-.19,'next'],[.19,'prev']]){
    const h=finger(dx);
    assert.deepEqual(run(t=>({hand:{...h,tipX:.5-dx+.006*Math.sin(t/25)}})),[expected]);
    assert.deepEqual(run(t=>t<900?{hand:{...h,tipX:.25+t*.0005}}:{}),[]);
  }
});
test('斜向上和斜向下指都按左右方向切换，接近竖直时不触发',()=>{
  for(const dy of [-.2,.2]){
    assert.deepEqual(run(()=>({hand:finger(-.09,dy)})),['next']);
    assert.deepEqual(run(()=>({hand:finger(.09,dy)})),['prev']);
    assert.deepEqual(run(t=>({hand:finger(.03*Math.sin(t/100),dy)})),[]);
  }
});
test('中途转向或收回食指不累计保持时间',()=>{
  assert.deepEqual(run(t=>({hand:finger(Math.floor(t/150)%2 ? .18 : -.18)})),[]);
  assert.deepEqual(run(t=>t>=350?{}:{hand:t===150?finger(0,-.2):finger(.18)}),[]);
});
test('指向独立触发无额外等待，保持时间按档位调整',()=>{
  for(const [fingerLevel,minMs] of [['standard',250],['sensitive',120],['light',100]]){
    const e=new Fusion();
    for(let t=0;t<=minMs;t+=10){
      const state=e.update({hand:finger(-.12,.18)},t,undefined,850,{fingerLevel});
      assert.equal(state.result?.action,t===minMs?'next':undefined);
    }
  }
});
test('竖指过渡到张掌时不会立刻暂停，张开且停稳才暂停',()=>{
  assert.deepEqual(run(t=>t<200?{hand:finger(0,-.2)}:t<1050?{hand:palm(.5)}:{}),[]);
  assert.deepEqual(run(t=>t<200?{hand:finger(0,-.2)}:{hand:palm(.5)}),['pause']);
});
test('侧手投影缩短时用三维指节识别指向，弯曲食指不换片',()=>{
  for(const sign of [-1,1]){
    const image=Array.from({length:21},()=>({x:.5,y:.55}));
    image[0].y=.75;image[6].x+=sign*.026;image[8].x+=sign*.06;
    const world=Array.from({length:21},()=>({x:0,y:0,z:0}));
    world[0].y=.09;
    for(let i=1;i<=3;i++)world[5+i]={x:sign*i*.01,y:0,z:-.022*i};
    const pose=()=>({...indexTip(image,'None',.95,world),x:.5,y:.55});
    assert.equal(indexTip(image,'None',.95).direction,null);
    const expected=sign<0?'next':'prev';
    assert.deepEqual(run(()=>({hand:pose()})),[expected]);
    assert.deepEqual(run(t=>({hand:{...pose(),tipX:.5+sign*Math.min(t,250)*.0004}})),[expected]);
    world[8]={x:0,y:.01,z:0};
    assert.deepEqual(run(()=>({hand:pose()})),[]);
  }
});
test('手指上下滑、短暂伸指或持续移动不切换',()=>{
  for(const d of [-1,1]){
    assert.deepEqual(run(t=>({hand:{...finger(0,-.2),tipY:.5+d*Math.min(t,300)*.0006}})),[]);
    assert.deepEqual(run(t=>t<150?{hand:finger(.19*d)}:{}),[]);
    assert.deepEqual(run(t=>({hand:{...finger(.19*d),tipY:.5+.1*Math.sin(t*.02)}})),[]);
  }
});
test('直接换方向或短暂丢帧不重复，放松后可反向切换',()=>{
  const a={hand:finger(-.19)},b={hand:finger(.19)};
  assert.deepEqual(run(t=>t<2000?a:t===2000?{}:b,undefined,850,5000),['next']);
  assert.deepEqual(run(t=>t<2000?a:t<2400?{}:b,undefined,850,5000),['next','prev']);
  assert.deepEqual(run(()=>a,{hand:false}),[]);
});
test('启动时已指向屏幕先放松才能切换',()=>{
  const e=new Fusion(),out=[];e.arm();
  for(let t=0;t<4400;t+=50){
    const {result}=e.update(t>=2000 && t<2400?{}:{hand:finger(-.19)},t);
    if(result)out.push([result.action,t]);
  }
  assert.equal(out.length,1);assert.equal(out[0][0],'next');assert.equal(out[0][1],2550);
});
test('静态分类不确定时用关节判断食指伸直，排除 V 和握拳',()=>{
  const points=Array.from({length:21},()=>({x:.5,y:.6}));
  points[0].y=.85;points[6].y=.45;points[8].y=.25;
  assert.ok(indexTip(points,'None',.5).pointing);
  points[10].y=.45;points[12].y=.25;
  assert.ok(!indexTip(points,'None',.5).pointing);
  points[8].y=.61;
  assert.ok(!indexTip(points,'Closed_Fist',.9).pointing);
});
test('持续嘟嘴不会阻止新的食指指令',()=>{
  const e=new Fusion();e.arm();const out=[];
  for(let t=0;t<=2700;t+=50){
    const state=e.update({face:{mouthPucker:.82},hand:t<700?null:finger(-.2)},t);
    if(state.result)out.push(state.result.action);
  }
  assert.deepEqual(out,['next']);
});
test('点赞未授权时返回一次提示，无执行指令',()=>{
  const e=new Fusion(),denied=[];
  for(let t=0;t<=2600;t+=50){
    const state=e.update({hand:hand('Thumb_Up')},t,undefined,850,{allowSocial:false});
    assert.ok(!state.result);denied.push(...state.denied);
  }
  assert.deepEqual(denied.map(d=>d.action),['like']);
});

const watching={head:{pitch:3,yaw:5},face:{}};
function attentionRun(getFrame,autoPause=true,duration=22000){
  const e=new Fusion(),events=[];
  for(let t=0;t<=duration;t+=100){
    const {result}=e.update(getFrame(t),t,undefined,850,{autoPause});
    if(result)events.push([t,result.action]);
  }
  return events;
}
test('离开满十秒仅暂停一次，回来不自动播放',()=>{
  assert.deepEqual(attentionRun(t=>t<500||t>=16000?watching:{}),[[10500,'pause']]);
});
test('短暂回看重计时，下一次离开可重新触发',()=>{
  assert.deepEqual(attentionRun(t=>t===9900||t===21000?watching:{} ,true,32000),[[20000,'pause'],[31100,'pause']]);
});
test('转头、眼睛持续看向一侧可以暂停，正视与关闭检测不暂停',()=>{
  for(const frame of [{head:{pitch:0,yaw:-38}},{face:{eyeLookInRight:.82,eyeLookOutLeft:.8}}])
    assert.deepEqual(attentionRun(()=>frame),[[10000,'pause']]);
  assert.deepEqual(attentionRun(()=>watching),[]);
  assert.deepEqual(attentionRun(()=>({}),false),[]);
});
test('上下换片只按食指纵向判断，上为上一条，下为下一条，沿用原保持时间',()=>{
  for(const [dy,action,name] of [[-.2,'prev','食指向上'],[.2,'next','食指向下']]){
    for(const dx of [0,.09,-.09]){
      const h=finger(dx,dy,'vertical');
      assert.equal(h.direction,name);
      assert.deepEqual(run(()=>({hand:h})),[action]);
      const e=new Fusion();
      for(let t=0;t<120;t+=10)assert.ok(!e.update({hand:h},t).result);
      const state=e.update({hand:h},120);
      assert.equal(state.result.action,action);
      assert.equal(state.result.events[0].name,name);
      assert.equal(state.wait,400);
    }
  }
});
test('上下模式下左右指向和持续移动不会换片，松手才能再次触发',()=>{
  const axis='vertical';
  for(const dx of [-.18,.18]){
    const hand=finger(dx,.02,axis);
    assert.deepEqual(run(()=>({hand})),[]);
    assert.equal(new Fusion().update({hand},0,undefined,850,{switchAxis:axis}).rows.hand.name,'请指向上或下');
  }
  const a={hand:finger(0,-.18,axis)},b={hand:finger(0,.18,axis)};
  assert.deepEqual(run(t=>t<1200?a:b),['prev']);
  assert.deepEqual(run(t=>t<1200?a:t<1500?{}:b),['prev','next']);
  assert.deepEqual(run(t=>t<700?{hand:{...a.hand,tipY:.3+t*.0008}}:{}),[]);
});
test('长视频固定左右调整进度，换片可选择上下，旧设置默认左右',()=>{
  for(const site of [{social:true},{notes:true},{shorts:true},null]){
    assert.equal(switchAxis('vertical',site),'vertical');
    assert.equal(switchAxis(undefined,site),'horizontal');
    assert.equal(switchAxis('horizontal',site),'horizontal');
  }
  assert.equal(switchAxis('vertical',{seek:true}),'horizontal');
  assert.equal(switchAxis('bad-value'),'horizontal');
});
test('换片冷却 400 毫秒，静态手势冷却 1 秒，冷却结束后才累计下一次保持时间',()=>{
  for(const [first,cooldown] of [[finger(-.18),400],[hand('Open_Palm'),1000],
      [hand('Closed_Fist'),1000],[hand('Victory'),1000],[hand('Thumb_Up'),1000],[hand('Thumb_Down'),1000]]){
    const e=new Fusion(),out=[];
    for(let t=0;t<=3000;t+=10){
      const frame=!out.length?{hand:first}:t<out[0]+200?{}:{hand:finger(.18)};
      const state=e.update(frame,t);
      if(!state.result)continue;
      if(!out.length)assert.equal(state.wait,cooldown);
      else assert.equal(state.result.action,'prev');
      out.push(t);
    }
    assert.equal(out.length,2);
    assert.equal(out[1]-out[0],cooldown+120);
  }
});
test('可单独设置两类冷却，0 毫秒不影响保持和松手要求',()=>{
  for(const [pointCooldown,gestureCooldown] of [[0,0],[150,750],[2000,3000]]){
    const options={pointCooldown,gestureCooldown};
    for(const [pose,delay] of [[finger(.18),pointCooldown],[hand('Closed_Fist'),gestureCooldown]]){
      const e=new Fusion(),sent=[];
      for(let t=0;t<5000;t+=10){
        const s=e.update({hand:pose},t,undefined,850,options);
        if(s.result){
          assert.equal(s.cooldown,delay);
          assert.equal(s.wait,delay);
          sent.push(t);
        }else if(sent.length)assert.equal(s.wait,Math.max(0,sent[0]+delay-t));
      }
      assert.deepEqual(sent,[pose.direction?120:1110]);
    }
  }
});
test('旧版配置沿用默认冷却，非法值回退或限制在界面范围内',()=>{
  assert.deepEqual(controlSettings(),{controlMode:'hand',hold:850,pointCooldown:400,gestureCooldown:1000,playbackAssist:false,autoPause:true,backend:'auto'});
  assert.deepEqual(controlSettings({hold:950,backend:'GPU',autoPause:false}),{
    controlMode:'hand',hold:950,pointCooldown:400,gestureCooldown:1000,playbackAssist:false,autoPause:false,backend:'GPU'
  });
  assert.equal(controlSettings({pointCooldown:0}).pointCooldown,0);
  assert.equal(controlSettings({gestureCooldown:0}).gestureCooldown,0);
  assert.equal(controlSettings({gestureCooldown:null}).gestureCooldown,1000);
  assert.equal(controlSettings({pointCooldown:-35}).pointCooldown,0);
  assert.equal(controlSettings({gestureCooldown:6000}).gestureCooldown,3000);
});
test('摄像头卡顿不会提前清空冷却，持续指向须放松后再触发',()=>{
  const e=new Fusion(),frame={hand:finger(0,.2,'vertical')};
  const step=(t,f=frame)=>e.update(f,t,undefined,850,{pointCooldown:2000});
  step(0);step(60);
  assert.equal(step(120).result.action,'next');
  assert.equal(step(650).wait,1470);
  for(let t=710;t<=3110;t+=60)assert.ok(!step(t).result);
  for(let t=3170;t<=3530;t+=60)step(t,{});
  step(3590);step(3650);
  assert.equal(step(3710).result.action,'next');
});
test('冷却设为 0 也不能在断帧后重复发送持续的手势',()=>{
  for(const hand of [finger(-.18),{label:'Thumb_Up',score:.99,x:.5}]){
    const e=new Fusion(),out=[];
    for(let t=0;t<5500;t+=50){
      if(t>1450 && t<2250)continue;
      const {result}=e.update({hand},t,undefined,850,{pointCooldown:0,gestureCooldown:0});
      if(result)out.push(result.action);
    }
    assert.deepEqual(out,[hand.direction?'next':'like']);
  }
});
test('损坏或空的偏好回退为默认设置',()=>{
  for(const invalid of [null,0,true,'{}'])assert.deepEqual(controlSettings(invalid),controlSettings());
});
test('离屏暂停后卡顿不恢复手势控制，也不重复暂停',()=>{
  const e=new Fusion(),step=(t,f={})=>e.update(f,t,undefined,850,{autoPause:true});
  for(let t=0;t<10000;t+=100)step(t);
  assert.equal(step(10000).result.action,'pause');
  for(let t=11000;t<=22100;t+=100){
    const s=step(t,t>12000?{hand:finger(.19)}:{});
    assert.ok(s.away && !s.result);
  }
  assert.ok(step(22200,watching).arming);
});
