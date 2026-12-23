import {indexTip,poseEvidence} from './engine.mjs';

// Only a new, independently recognised thumb can fill a gap in the VIDEO stream.
// Keep the full-frame tracker and the playback classifier on the original image.
export class ThumbRecovery {
  constructor(recognizer){
    this.recognizer=recognizer;
    this.reset();
  }
  reset(){
    this.ratio=.5;
    this.next=-Infinity;
    this.last=-Infinity;
  }
  update(source,t,primary,axis){
    const width=source.videoWidth||source.naturalWidth||source.width;
    const height=source.videoHeight||source.naturalHeight||source.height;
    if(t<=this.last||t-this.last>450||width!==this.width||height!==this.height)this.reset();
    this.last=t;this.width=width;this.height=height;
    const h=primary.hand;
    if(!width||!height||t<this.next||
        (h&&(h.label!=='None'||h.direction||h.open||h.victory||poseEvidence(primary.points)?.ok)))return;
    const ratio=this.ratio;
    this.next=t+260;
    // The third pass checks the whole image in the opposite handedness.
    this.ratio=ratio===.5?.7:ratio===.7?1:.5;
    const crop=this.recognizer(source,width,height,ratio,axis);
    if(!validThumb(primary,crop))return;
    // Retest the successful crop on every eligible frame. No cached votes.
    this.ratio=ratio;this.next=t;
    return {...crop,recovered:ratio};
  }
}

export function validThumb(primary,crop){
  const h=crop?.hand;
  if(!h||!(h.score>=.65)||h.direction||h.open||h.victory)return false;
  const points=crop.points,shape=poseEvidence(points);
  if(!shape||!((h.label==='Thumb_Up'&&shape.up)||(h.label==='Thumb_Down'&&shape.down)))return false;
  if(!primary.hand)return true;
  const other=primary.points?.[9];
  if(!other)return false;
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  return dist(other,points[9])<=Math.max(dist(points[0],points[9]),dist(points[5],points[17]));
}

export function thumbCrop(model){
  let canvas,ctx;
  return (source,width,height,ratio,axis)=>{
    if(!canvas){
      canvas=document.createElement('canvas');
      ctx=canvas.getContext('2d',{alpha:false});
    }
    const w=Math.round(width*ratio),h=Math.round(height*ratio);
    if(w<8||h<8)return;
    if(canvas.width!==w)canvas.width=w;
    if(canvas.height!==h)canvas.height=h;
    const x=Math.floor((width-w)/2),y=Math.floor((height-h)/2);
    const mirror=ratio===1;
    ctx.setTransform(mirror?-1:1,0,0,1,mirror?w:0,0);
    ctx.drawImage(source,-x,-y);
    const r=model.recognize(canvas),g=r.gestures[0]?.[0],p=r.landmarks[0];
    if(!p||!g||!['Thumb_Up','Thumb_Down'].includes(g.categoryName))return;
    const points=p.map(q=>({...q,x:(x+(mirror?1-q.x:q.x)*w)/width,y:(y+q.y*h)/height,z:q.z*w/width}));
    const pose=indexTip(points,g.categoryName,g.score,r.worldLandmarks?.[0],axis);
    return {points,hand:{...pose,label:g.categoryName,score:g.score,x:points[9].x,y:points[9].y}};
  };
}
