import {classifyAux} from './models/aux-mlp.mjs';
import {poseEvidence} from './engine.mjs';

// A rotation is another view of the SAME observation. At most one vote per image.
export function thumbVote(points,confidence,expected){
  const shape=poseEvidence(points);
  if(!shape || shape.single || !(confidence>=.55))return;
  const up=shape.up||shape.clearUp, down=shape.down||shape.clearDown;
  if(!up&&!down)return;
  const key=up?0:3,p=points[9];
  if(p.x<0||p.x>1||p.y<0||p.y>1)return;
  const mlp=classifyAux(points);
  const agrees=mlp?.key===key && mlp.score>=.80;
  if(!agrees && !(expected===key && confidence>=.85 && (shape.up||shape.down)))return;
  return {key,x:p.x,y:p.y,quality:confidence,agrees};
}
export function bestThumb(box,views){
  if(!box || box[4]<.02 || ![0,3].includes(box[5]))return;
  let best;
  for(const v of views){
    const vote=v && thumbVote(v.points,v.score,box[5]);
    if(!vote || vote.key!==box[5] && (!vote.agrees || v.score<.85))continue;
    if(best&&best.key!==vote.key)return;
    if(!best||vote.quality>best.quality)best=vote;
  }
  return best;
}
export class ThumbVotes{
  constructor(){this.clear()}
  clear(){this.q=[];this.last=-Infinity;this.held=null}
  observe(t,v,arming){
    if(this.held && t-this.held.t>550)this.held=null;
    if(!v || v.t>t || t-v.t>180 || v.t<=this.last || !Number.isFinite(v.t+v.x+v.y+v.quality))return;
    this.last=v.t;
    // Exclude entry/exit at an image boundary, where the hand may be clipped.
    if(v.x<.08 || v.x>.92 || v.y<.08 || v.y>.92){this.q=[];return}
    if(arming || this.held?.key===v.key){
      this.held={key:v.key,t};this.q=[];return;
    }
    const q=this.q,last=q.at(-1);
    if(last && (last.key!==v.key || v.t-last.t>340))q.length=0;
    q.push(v);
    while(v.t-q[0].t>650)q.shift();
    const spread=k=>Math.max(...q.map(p=>p[k]))-Math.min(...q.map(p=>p[k]));
    // Judge the steady tail after the hand has moved into position.
    while(q.length>=5 && (spread('x')>.12 || spread('y')>.14))q.shift();
    if(q.length>=4 && v.t-q[0].t>=300 && spread('x')<=.12 && spread('y')<=.14 &&
       q.filter(p=>p.quality>=.8).length>=3 && q.filter(p=>p.agrees).length>=2)
      return v.key===0?'竖起拇指':'拇指朝下';
  }
}
