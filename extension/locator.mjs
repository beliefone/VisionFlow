// One-to-one YOLOv10n output. Never turn a box or its class into a command.
export function roiSquare(box,w,h,padding=1.65){
  const [x,y,u,v,score]=box;
  if(![x,y,u,v,score,w,h].every(Number.isFinite)||score<.02||u-x<5||v-y<5||w<=0||h<=0)return;
  const s=160/Math.max(w,h),a=Math.round(w*s),b=Math.round(h*s);
  const cx=((x+u)/2-Math.floor((160-a)/2))*w/a;
  const cy=((y+v)/2-Math.floor((160-b)/2))*h/b;
  if(cx<0||cx>w||cy<0||cy>h)return;
  const side=padding*Math.max((u-x)*w/a,(v-y)*h/b);
  return [cx-side/2,cy-side/2,side];
}
export function remapLandmarks(points,[x,y,side],w,h){
  return points.map(p=>({...p,x:(x+side*p.x)/w,y:(y+side*p.y)/h,z:p.z*side/w}));
}
export async function createLocator(){
  const ort=await import('./vendor/ort.wasm.min.mjs');
  ort.env.wasm.numThreads=1;
  ort.env.wasm.proxy=false;
  const session=await ort.InferenceSession.create(new URL('models/roi.onnx',import.meta.url).href,{executionProviders:['wasm']});
  const canvas=new OffscreenCanvas(160,160);
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  const data=new Float32Array(3*25600);
  return {
    close:()=>session.release(),
    async locate(src,w,h){
      const scale=160/Math.max(w,h),a=Math.round(w*scale),b=Math.round(h*scale);
      ctx.fillStyle='#727272';ctx.fillRect(0,0,160,160);
      ctx.drawImage(src,Math.floor((160-a)/2),Math.floor((160-b)/2),a,b);
      const rgb=ctx.getImageData(0,0,160,160).data;
      for(let i=0;i<25600;i++){
        data[i]=rgb[i*4]/255;data[i+25600]=rgb[i*4+1]/255;data[i+51200]=rgb[i*4+2]/255;
      }
      const result=await session.run({image:new ort.Tensor('float32',data,[1,3,160,160])});
      return Array.from(result.top.data);
    }
  };
}
export function makeCropReader(model){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=224;
  const ctx=canvas.getContext('2d',{alpha:false});
  return (src,w,h,box,padding)=>{
    const square=roiSquare(box,w,h,padding);
    if(!square)return;
    const [x,y,side]=square;
    ctx.fillStyle='#727272';ctx.fillRect(0,0,224,224);
    ctx.drawImage(src,x,y,side,side,0,0,224,224);
    const r=model.recognize(canvas),p=r.landmarks[0],g=r.gestures[0]?.[0];
    if(p&&g)return {points:remapLandmarks(p,square,w,h),world:r.worldLandmarks[0],label:g.categoryName,score:g.score};
  };
}

// Direct access to the landmark stage avoids a second palm-detection gate.
export async function createLandmarks(){
  const ort=await import('./vendor/ort.wasm.min.mjs');
  ort.env.wasm.numThreads=1;
  const net=await ort.InferenceSession.create(new URL('models/roi-landmarks.onnx',import.meta.url).href,{executionProviders:['wasm']});
  const canvas=new OffscreenCanvas(224,224),ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  const n=224*224,values=new Float32Array(3*n);
  return {
    close:()=>net.release(),
    async read(src,w,h,box,turn=0,padding=1.8){
      const square=roiSquare(box,w,h,padding);
      if(!square)return;
      const [x,y,side]=square;
      ctx.setTransform(...[[1,0,0,1,0,0],[0,1,-1,0,224,0],[-1,0,0,-1,224,224],[0,-1,1,0,0,224]][turn]);
      ctx.fillStyle='#727272';ctx.fillRect(0,0,224,224);
      ctx.drawImage(src,x,y,side,side,0,0,224,224);
      const pixels=ctx.getImageData(0,0,224,224).data;
      for(let i=0;i<n;i++){
        values[i]=pixels[4*i]/255;values[i+n]=pixels[4*i+1]/255;values[i+n*2]=pixels[4*i+2]/255;
      }
      const result=await net.run({v0:new ort.Tensor('float32',values,[1,3,224,224])});
      const score=result.v164.data[0],p=result.v165.data;
      if(score<.3)return;
      const unit=Array.from({length:21},(_,i)=>{
        const a=p[i*3]/224,b=p[i*3+1]/224;
        const [x,y]=[[a,b],[b,1-a],[1-a,1-b],[1-b,a]][turn];
        return {x,y,z:p[i*3+2]/(224*.4)};
      });
      return {score,points:remapLandmarks(unit,square,w,h)};
    }
  };
}

export async function readThumbBox(net,src,w,h,box,turns=[0,1,2,3]){
  if(![0,3].includes(box[5]) || !roiSquare(box,w,h))return [];
  const results=[];
  for(const turn of turns)results.push(await net.read(src,w,h,box,turn));
  return results;
}
