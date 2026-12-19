// Portable builds only. Read public release metadata, never load remote code.
var vfUpdates=vfAPI?.runtime?.id && (()=>{
  const repo='https://github.com/beliefone/VisionFlow/releases';
  const latest='https://api.github.com/repos/beliefone/VisionFlow/releases/latest';
  const manifest=vfAPI.runtime.getManifest();
  const firefox=!!manifest.browser_specific_settings?.gecko || !manifest.permissions.includes('offscreen');
  const browser=firefox?'Firefox':'Chromium';
  const key='vfRelease', setting='vfCheckUpdates';
  const storage=vfAPI.storage.local;
  function parts(version){
    if(typeof version!=='string'||!/^\d+(\.\d+){2}$/.test(version))return;
    const numbers=version.split('.').map(Number);
    if(numbers.every(n=>n<=65535)&&numbers.join('.')===version)return numbers;
  }
  function newer(version){
    const a=parts(version),b=parts(manifest.version);
    return !!(a&&b&&(a[0]-b[0]||a[1]-b[1]||a[2]-b[2])>0);
  }
  function release(data){
    const version=data?.tag_name?.slice(1);
    if(!parts(version)||data.tag_name!=='v'+version||data.draft!==false||data.prerelease!==false)
      throw Error('Invalid release');
    const name='VisionFlow-'+browser+'-'+version+'.zip';
    if(!data.assets?.some(asset=>asset.name===name&&asset.state==='uploaded'))
      throw Error('Missing package');
    return version;
  }
  let pending;
  async function check(manual=false){
    const prefs=await storage.get([key,setting]);
    const last=prefs[key]||{};
    const age=Date.now()-last.time;
    if(!manual && (prefs[setting]===false || (age>=0 && age<(last.failed?3600000:86400000))))return last;
    if(pending)return pending;
    pending=(async()=>{
      let result;
      try{
        const response=await fetch(latest,{credentials:'omit',referrerPolicy:'no-referrer',
          redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
        if(!response.ok)throw Error('Release unavailable');
        result={version:release(await response.json()),time:Date.now()};
      }catch{
        result={version:last.version||'',time:Date.now(),failed:true};
      }
      await storage.set({[key]:result});
      return result;
    })().finally(()=>{pending=null});
    return pending;
  }
  async function available(){
    const prefs=await storage.get([key,setting]);
    return prefs[setting]!==false && newer(prefs[key]?.version);
  }
  return {check,available,newer,repo,browser,key,setting};
})();
