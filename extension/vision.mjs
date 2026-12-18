import {FilesetResolver, FaceLandmarker, GestureRecognizer} from './vendor/vision_bundle.mjs';
import {indexTip} from './engine.mjs';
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
      baseOptions:{delegate,modelAssetPath:'models/gesture_recognizer.task'},runningMode:'VIDEO',numHands:1,
      minHandDetectionConfidence:.4,minHandPresenceConfidence:.4,minTrackingConfidence:.4
    });
  } catch(e){face.close();throw e}
  return {
    delegate,
    detect(video,t,enabled){
      const out={};
      if(enabled.nodOnly || enabled.attention){
        const faceData=face.detectForVideo(video,t);
        const m=faceData.facialTransformationMatrixes[0]?.data;
        if(m){
          out.head={pitch:Math.atan2(m[6],m[10])*180/Math.PI,
            yaw:Math.atan2(-m[2], Math.hypot(m[0],m[1]))*180/Math.PI};
          if(!enabled.nodOnly)out.face=Object.fromEntries(faceData.faceBlendshapes[0].categories.filter(c=>c.categoryName.startsWith('eye')).map(c=>[c.categoryName,c.score]));
        }
      }
      if(enabled.hand && !enabled.nodOnly){
        const r=hand.recognizeForVideo(video,t), g=r.gestures[0]?.[0];
        if(r.landmarks[0]){
          out.points=r.landmarks[0];
          const pose=indexTip(out.points,g?.categoryName,g?.score,r.worldLandmarks?.[0],enabled.switchAxis);
          out.hand={...pose,label:g?.categoryName,score:g?.score||0,x:out.points[9].x,y:out.points[9].y};
        }
      }
      return out;
    },
    close(){face.close();hand.close()}
  };
}
