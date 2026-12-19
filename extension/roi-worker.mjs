import {createLocator,createLandmarks,readThumbBox} from './locator.mjs';

let locator,landmarks;
self.onmessage=async({data:{image,t,epoch}})=>{
  try{
    if(!image){
      locator=await createLocator();
      landmarks=await createLandmarks();
      self.postMessage({ready:true});
      return;
    }
    const {width:w,height:h}=image;
    const box=await locator.locate(image,w,h);
    const views=await readThumbBox(landmarks,image,w,h,box,[3]);
    self.postMessage({box,views,t,epoch});
  }catch(error){self.postMessage({error:String(error)})}
  finally{image?.close()}
};
