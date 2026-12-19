import {RoiStream} from './roi_stream.mjs';
import {FilesetResolver, FaceLandmarker, GestureRecognizer} from './vendor/vision_bundle.mjs';
import {indexTip} from './engine.mjs';
import {ThumbRecovery,thumbCrop} from './thumb.mjs';
import {PlaybackAssist} from './playback.mjs';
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
  const assist=new PlaybackAssist(),roi=new RoiStream();
  let still,recovery;
  try{
    still=await GestureRecognizer.createFromOptions(vision,{
      baseOptions:{delegate:'CPU',modelAssetPath:'models/gesture_recognizer.task'},
      runningMode:'IMAGE',numHands:1,minHandDetectionConfidence:.4,minHandPresenceConfidence:.4
    });
    recovery=new ThumbRecovery(thumbCrop(still));
  }catch(error){console.warn('拇指复查不可用，保留全图识别',error)}
  return {
    warmThumb(){roi.start()},
    resetAssist(){roi.reset();assist.reset();recovery?.reset()},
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
      if(enabled.playbackAssist && enabled.hand && !enabled.nodOnly){
        try{out.playback=assist.update(video,t,out)}
        catch(error){
          assist.reset();
          if(!assist.warned)console.warn('补判不可用，继续使用原识别规则',error);
          assist.warned=true;
        }
      }else assist.reset();
      if(recovery&&enabled.thumbRecovery===true&&enabled.hand&&!enabled.nodOnly){
        try{
          const thumb=recovery.update(video,t,out,enabled.switchAxis);
          if(thumb)Object.assign(out,thumb);
        }catch(error){
          recovery=null;
          console.warn('拇指复查失败，保留全图识别',error);
        }
      }else recovery?.reset();
      if(enabled.thumbRecovery && enabled.hand && !enabled.nodOnly && enabled.roiHold===850)
        roi.update(video,enabled.mediaMs??t,out);
      else roi.reset();
      return out;
    },
    close(){roi.close();still?.close();face.close();hand.close()}
  };
}
