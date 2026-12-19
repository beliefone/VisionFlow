import {bestThumb} from './roi_vote.mjs';

// Never block VIDEO inference. There is no frame queue and every vote expires.
export class RoiStream {
  constructor(){this.epoch=0;this.reset()}
  reset(){
    this.epoch++;this.latest=null;this.last=-Infinity;this.next=-Infinity;
  }
  close(){
    this.reset();this.worker?.terminate();this.worker=null;this.busy=false;
  }
  fail(error){
    this.close();this.failed=true;
    console.warn('手框复查不可用，继续全图识别',error);
  }
  start(){
    if(this.failed || this.worker)return;
    try{
      const worker=this.worker=new Worker(new URL('./roi-worker.mjs',import.meta.url),{type:'module'});
      this.busy=true;
      worker.onerror=e=>{if(this.worker===worker)this.fail(e.message)};
      worker.onmessage=({data})=>{
        if(this.worker!==worker)return;
        this.busy=false;
        if(data.error)return this.fail(data.error);
        if(data.ready || data.epoch!==this.epoch)return;
        const vote=bestThumb(data.box,data.views);
        if(vote)this.latest={...vote,t:data.t};
      };
      worker.postMessage({});
    }catch(e){this.fail(e)}
  }
  update(src,t,out){
    if(this.failed)return;
    const w=src.videoWidth||src.width,h=src.videoHeight||src.height;
    if(!w||!h)return;
    if(t<this.last||t-this.last>450||w!==this.width||h!==this.height)this.reset();
    this.last=t;this.width=w;this.height=h;
    const hand=out.hand;
    if(hand?.pointing||hand?.direction||hand?.open||hand?.victory||
       ['Closed_Fist','Victory','Open_Palm','Pointing_Up'].includes(hand?.label)){
      this.reset();return;
    }
    this.start();
    if(!this.worker)return;
    out.roiEnabled=true;
    if(this.latest && t>this.latest.t && t-this.latest.t<=180)out.roi=this.latest;
    this.latest=null;
    if(this.busy||t<this.next)return;
    this.next=t+60;
    this.busy=true;
    const {epoch,worker}=this;
    try{
      createImageBitmap(src).then(image=>{
        if(this.worker!==worker || this.epoch!==epoch){
          image.close();if(this.worker===worker)this.busy=false;return;
        }
        worker.postMessage({image,t,epoch},[image]);
      }).catch(e=>{if(this.worker===worker)this.fail(e)});
    }catch(e){this.fail(e)}
  }
}
