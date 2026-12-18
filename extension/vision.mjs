import {FilesetResolver, FaceLandmarker, GestureRecognizer} from './vendor/vision_bundle.mjs';
import {indexTip,HandTracker,mouthRegion} from './engine.mjs';
export async function loadModels(preference='auto'){
  const gpu=preference==='GPU'||(preference==='auto'&&/Mac/i.test(navigator.platform));
  if(gpu){
    try{return await initialize('GPU')}
    catch(err){console.warn('GPU 初始化失败，切换到 CPU',err)}
  }
  return initialize('CPU');
}
async function initialize(delegate){
  const vision=await FilesetResolver.forVisionTasks(new URL('vendor/wasm',import.meta.url).href);
  const face=await FaceLandmarker.createFromOptions(vision,{
    baseOptions:{delegate,modelAssetPath:'models/face_landmarker.task'}, runningMode:'VIDEO',
    numFaces:1,outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true
  });
  let hand;
  try {
    hand=await GestureRecognizer.createFromOptions(vision,{
      baseOptions:{delegate,modelAssetPath:'models/gesture_recognizer.task'},runningMode:'VIDEO',numHands:2,
      minHandDetectionConfidence:.4,minHandPresenceConfidence:.4,minTrackingConfidence:.4
    });
  } catch(e){face.close();throw e}
  let tracker=new HandTracker();
  return {
    delegate,
    resetTracking(){tracker=new HandTracker()},
    detect(video,t,enabled){
      const out={};
      if(enabled.attention || enabled.mouthGuard){
        const faceData=face.detectForVideo(video,t);
        if(enabled.mouthGuard)out.zone=mouthRegion(faceData.faceLandmarks[0]);
        const m=faceData.facialTransformationMatrixes[0]?.data;
        if(enabled.attention && m){
          out.head={pitch:Math.atan2(m[6],m[10])*180/Math.PI,
            yaw:Math.atan2(-m[2], Math.hypot(m[0],m[1]))*180/Math.PI};
          out.face=Object.fromEntries(faceData.faceBlendshapes[0].categories.filter(c=>c.categoryName.startsWith('eye')).map(c=>[c.categoryName,c.score]));
        }
      }
      if(enabled.hand){
        const r=hand.recognizeForVideo(video,t);
        const candidates=r.landmarks.map((points,i)=>{
          const g=r.gestures[i]?.[0],side=r.handedness[i]?.[0];
          const pose=indexTip(points,g?.categoryName,g?.score,r.worldLandmarks?.[i]);
          // The model assumes a mirrored selfie. Only our preview is mirrored.
          return {points,hand:{...pose,label:g?.categoryName,score:g?.score||0,
            side:({Left:'right',Right:'left'})[side?.categoryName],sideScore:side?.score||0,
            x:points[9].x,y:points[9].y}};
        });
        Object.assign(out,tracker.select(candidates,out.zone,t,{...enabled,mouthGuard:!!enabled.mouthGuard}));
      }
      return out;
    },
    close(){face.close();hand.close()}
  };
}
