import {patchExtractor} from './hog.mjs';
import {playbackWeights} from './models/playback-svm.mjs';

// Training order: palm, fist, like, dislike, peace.
const playbackClasses=5,planeCount=playbackClasses*(playbackClasses-1)/2;
let playbackPlanes;
export function predictHand(feature){
  if(!playbackPlanes){
    const bytes=Uint8Array.from(atob(playbackWeights),c=>c.charCodeAt(0));
    if(bytes.length!==planeCount*1765*4)throw new Error('Unexpected playback model shape');
    const view=new DataView(bytes.buffer);
    playbackPlanes=Float32Array.from({length:planeCount*1765},(_,i)=>view.getFloat32(i*4,true));
  }
  if(feature.length!==1764)throw new RangeError('Unexpected HOG dimension');
  const votes=new Uint8Array(playbackClasses);
  let p=0;
  for(let i=0;i<playbackClasses;i++)for(let j=i+1;j<playbackClasses;j++){
    let margin=0;
    for(let k=0;k<1764;k++)margin+=feature[k]*playbackPlanes[p++];
    votes[margin+playbackPlanes[p++]>0?i:j]++;
  }
  return votes.indexOf(Math.max(...votes));
}

function handBox(points,width,height){
  if(points?.length!==21)return;
  const xs=points.map(p=>p.x*width),ys=points.map(p=>p.y*height);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  const side=Math.round(1.6*Math.max(right-left,bottom-top));
  if(!Number.isFinite(side)||side<8||side>2*Math.max(width,height))return;
  return {x:Math.round((left+right-side)/2),y:Math.round((top+bottom-side)/2),side};
}

// Supplement only an undecided frame. Never create geometry or account gestures.
export class PlaybackAssist {
  constructor(predict){
    this.predict=predict||((image,box)=>predictHand((this.extract??=patchExtractor())(image,box)));
    this.reset();
  }
  reset(){
    this.box=null;this.seen=-Infinity;this.last=-Infinity;this.streak=0;this.candidate=null;
  }
  update(source,t,frame){
    const width=source.videoWidth||source.naturalWidth||source.width;
    const height=source.videoHeight||source.naturalHeight||source.height;
    if(t<=this.last||t-this.last>180||width!==this.width||height!==this.height)this.reset();
    this.last=t;this.width=width;this.height=height;
    const h=frame.hand;
    if(h){
      if(h.direction||h.pointing||h.victory||h.open||h.label!=='None'||!(h.score<.85)){
        this.reset();return;
      }
      this.box=handBox(frame.points,width,height);
      this.seen=t;
    }else if(t-this.seen>180||this.streak<3){
      // A stale crop may sustain an already confirmed candidate, never start one.
      this.reset();return;
    }
    if(!this.box){this.reset();return}
    const id=this.predict(source,this.box);
    const action=id===0?'pause':id===1?'play':null;
    if(!action||(!h && action!==this.candidate)){this.reset();return {id}}
    this.streak=action===this.candidate?this.streak+1:1;
    this.candidate=action;
    return {id,action:this.streak>=3?action:null,tracked:!h};
  }
}
