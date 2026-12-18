// Visible, user-operated controller for browsers without offscreen documents.
const api=globalThis.browser??globalThis.chrome;
api.action.onClicked.addListener(async tab=>{
  const base=api.runtime.getURL('index.html');
  const existing=(await api.tabs.query({})).find(t=>t.url?.startsWith(base+'?tab='));
  if(existing){
    await api.windows.update(existing.windowId,{focused:true});
    return;
  }
  await api.windows.create({type:'popup',width:490,height:860,url:base+'?tab='+tab.id});
});
