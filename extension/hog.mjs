// Shared by the trainer and the browser. Unsigned gradient, 8x8 cells,
// 9 orientation bins, overlapping 2x2 blocks, L2-Hys then global L2.
export function hog64(rgba){
  if(rgba.length!==64*64*4)throw new RangeError('Expected a 64x64 RGBA patch');
  const gray=new Float32Array(4096),cells=new Float32Array(8*8*9);
  for(let i=0;i<gray.length;i++)
    gray[i]=.299*rgba[4*i]+.587*rgba[4*i+1]+.114*rgba[4*i+2];
  for(let y=1;y<63;y++)for(let x=1;x<63;x++){
    const i=y*64+x,dx=gray[i+1]-gray[i-1],dy=gray[i+64]-gray[i-64];
    const mag=Math.sqrt(dx*dx+dy*dy);
    if(!mag)continue;
    const angle=(Math.atan2(dy,dx)*9/Math.PI+9)%9;
    const bin=Math.floor(angle),frac=angle-bin;
    const u=(x+.5)/8-.5,v=(y+.5)/8-.5,c=Math.floor(u),r=Math.floor(v);
    for(let j=r;j<=r+1;j++)for(let k=c;k<=c+1;k++){
      if(j<0||k<0||j>=8||k>=8)continue;
      const weight=mag*(1-Math.abs(j-v))*(1-Math.abs(k-u)),base=(8*j+k)*9;
      cells[base+bin]+=weight*(1-frac);
      cells[base+(bin+1)%9]+=weight*frac;
    }
  }
  const out=new Float32Array(49*36);
  let p=0,total=1e-12;
  for(let r=0;r<7;r++)for(let c=0;c<7;c++){
    const start=p,offset=(r*8+c)*9;
    let length=1e-12;
    for(let dy=0;dy<2;dy++)for(let i=0;i<18;i++){
      const value=cells[offset+dy*72+i];
      length+=value*value;out[p++]=value;
    }
    let clipped=1e-12;
    const norm=Math.sqrt(length);
    for(let i=start;i<p;i++){
      out[i]=Math.min(.2,out[i]/norm);clipped+=out[i]*out[i];
    }
    const scale=Math.sqrt(clipped);
    for(let i=start;i<p;i++){out[i]/=scale;total+=out[i]*out[i]}
  }
  const norm=Math.sqrt(total);
  for(let i=0;i<p;i++)out[i]/=norm;
  return out;
}

export function patchExtractor(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
  ctx.imageSmoothingQuality='high';
  return (source,{x,y,side})=>{
    ctx.fillStyle='black';ctx.fillRect(0,0,64,64);
    ctx.drawImage(source,x,y,side,side,0,0,64,64);
    return hog64(ctx.getImageData(0,0,64,64).data);
  };
}
