// Isolated content script. No account APIs, global keypresses or background tabs.
(() => {
  const visible = el => {
    if(!el?.isConnected || el.closest('[hidden],[aria-hidden=true]')) return false;
    const r=el.getBoundingClientRect();
    return r.width>0 && r.height>0 && r.top<innerHeight && r.bottom>0 && r.left<innerWidth && r.right>0 &&
      getComputedStyle(el).visibility!=='hidden';
  };
  const find=(root,selectors)=>[...root.querySelectorAll(selectors)].find(visible);
  const feed=()=>find(document,'[data-e2e="feed-active-video"]');
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function currentVideo(root){
    const list=[...root.querySelectorAll('video')].filter(visible);
    if(list.length<2)return list[0];
    // Exclude slivers of adjacent clips and thumbnail previews, refuse split views.
    const area=el=>{
      const r=el.getBoundingClientRect();
      return (Math.min(innerHeight,r.bottom)-Math.max(0,r.top))*
        (Math.min(innerWidth,r.right)-Math.max(0,r.left));
    };
    list.sort((a,b)=>area(b)-area(a));
    return area(list[0])>4*area(list[1]) && area(list[0])>innerHeight*innerWidth*.1?list[0]:null;
  }
  const windows=/^Win/i.test(navigator.platform)||navigator.userAgentData?.platform==='Windows';
  let winNext='key';
  if(windows && vfSite(location.href)?.social){
    const selectMethod=value=>{winNext=value==='button'?'button':'key'};
    vfAPI.storage.local.get('winNext').then(prefs=>selectMethod(prefs.winNext));
    vfAPI.storage.local.onChanged.addListener(changes=>{
      if(changes.winNext)selectMethod(changes.winNext.newValue);
    });
  }
  let notice,timer,overlayMode;
  const names={notInterested:'不感兴趣',quick:'提示',next:'下一条',prev:'上一条',play:'播放',pause:'暂停',like:'点赞',save:'收藏',clearSocial:'取消点赞和收藏'};
  function feedback(action,status){
    if(overlayMode!=='all' || !names[action] || document.visibilityState!=='visible')return;
    if(!notice?.isConnected){
      notice=document.createElement('div');
      notice.setAttribute('role','status');
      notice.style.cssText='all:initial;position:fixed;z-index:2147483647;left:50%;top:12%;transform:translateX(-50%);background:#091b20eb;color:#9bf7e2;padding:9px 16px;border-radius:18px;font:500 14px/1.5 system-ui;pointer-events:none;white-space:nowrap;box-shadow:0 3px 16px #0003';
      (document.fullscreenElement||document.body).append(notice);
    }
    const method=windows && action==='next' && route.next?(route.next==='key'?' · ↓ 键':' · 页面按钮'):'';
    notice.textContent='视动 · '+vfAction(vfSite(location.href),action,names[action])+method+'　'+status;
    clearTimeout(timer);
    timer=setTimeout(()=>notice.remove(),1500);
  }
  const icons={
    like:'[data-e2e="feed-like-icon"],[data-e2e="feed-digg-icon"],[data-e2e="video-player-like"],[data-e2e="video-player-digg"]',
    save:'[data-e2e="feed-collect-icon"],[data-e2e="feed-favorite-icon"],[data-e2e="video-player-collect"],[data-e2e="video-player-favorite"],[data-e2e="feed-collect"],[data-e2e="feed-favorite"]'
  };
  const labels={
    like:'[aria-label^="点赞"],[aria-label^="取消点赞"],[aria-label="已点赞"],[title="点赞"],[title="已点赞"],[title="取消点赞"]',
    save:['收藏','收藏视频','收藏作品','点击收藏','已收藏','取消收藏','未收藏']
      .flatMap(name=>['title','aria-label'].map(attr=>'['+attr+'="'+name+'"]')).join(',')
  };
  // Some controls expose only a painted heart or star. Decorative SVGs may
  // be hidden from accessibility tools while still visible on screen.
  function iconState(el,action){
    if(!el.matches(icons[action]) && !(action==='save' && el.matches(labels.save)))return null;
    let white=false;
    for(const shape of el.querySelectorAll('svg path,svg use,svg polygon,svg rect')){
      if(shape.closest('defs,mask,clipPath') || !shape.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))continue;
      const rect=shape.getBoundingClientRect();
      if(rect.width<6 || rect.height<6)continue;
      const style=getComputedStyle(shape);
      for(const paint of action==='save'?['fill','stroke']:['fill']){
        const rgb=style[paint].match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
        if(!rgb)continue;
        const [,r,g,b,alpha=1]=rgb.map(Number);
        if(alpha*style[paint+'Opacity']<.45)continue;
        if(action==='save'?r>180 && g>105 && r>=g-10 && g-b>45:r>175 && r-g>65 && r-b>30)return true;
        if(Math.min(r,g,b)>=215 && Math.max(r,g,b)-Math.min(r,g,b)<20)white=true;
      }
    }
    return white?false:null;
  }
  let strip,handHint,lastCue='';
  function renderCue(){
    if(!handHint)return;
    const text=overlayMode==='all'?lastCue:'';
    handHint.textContent=text;
    handHint.hidden=!text;
    strip.setAttribute('aria-description',text);
  }
  function placeStrip(){
    if(!strip)return;
    if(!overlayMode || overlayMode==='hidden'){strip.remove();return}
    const host=document.fullscreenElement||document.body;
    if(strip.parentNode!==host)host.append(strip);
  }
  vfWatchOverlay(mode=>{
    overlayMode=mode;
    if(mode!=='all'){
      clearTimeout(timer);
      notice?.remove();
    }
    renderCue();
    placeStrip();
  });
  function quickStatus({status,social,allowOK,nodOnly,deniedAction,cue}){
    if(status==='hand'){
      lastCue=cue||'';
      renderCue();
      return;
    }
    if(status==='denied'){
      feedback(deniedAction,deniedAction==='notInterested'?'请点“开启不感兴趣”，放松后再试':'请点“开启点赞收藏”，放松后再试');return;
    }
    if(status!=='on' || !allowOK)feedbackEpoch++;
    strip?.remove();
    strip=handHint=null;lastCue='';
    if(status==='off'){watching=false;trail.length=0;position=-1;backUntil=0;manualInput++;return}
    if(status!=='on' && status!=='loading'){feedback('quick',status);return}
    strip=document.createElement('div');strip.setAttribute('aria-label','视动后台控制');
    strip.style.cssText='all:initial;position:fixed;z-index:2147483646;top:76px;right:16px';
    const shadow=strip.attachShadow({mode:'closed'});
    const panel=document.createElement('div');
    panel.style.cssText='display:flex;align-items:center;gap:9px;padding:6px 9px;border-radius:12px;background:#0a171eee;color:#88f6d8;font:12px system-ui;box-shadow:0 3px 10px #0003';
    panel.textContent=status==='loading'?'视动 · 启动中':nodOnly?(vfSite(location.href)?.seek?'● 点头快进':'● 点头换片'):'● 视动';
    const control=(text,op)=>{
      const b=document.createElement('button');
      b.textContent=text;
      b.style.cssText='cursor:pointer;background:#263942;border:0;border-radius:7px;padding:5px 7px;color:#f3fbff;font:12px system-ui';
      b.onclick=e=>{
        if(!e.isTrusted)return;
        e.stopPropagation();
        vfAPI.runtime.sendMessage({channel:'vf-control',op}).catch(()=>strip.remove());
      };
      panel.append(b);
    };
    if(status==='on')control('控制台','panel');
    if(status==='on' && !nodOnly && vfSite(location.href)?.social){
      control(social?'关闭点赞收藏':'开启点赞收藏','social');
      control(allowOK?'关闭不感兴趣':'开启不感兴趣','toggleOK');
    }
    control('停止','stop');
    handHint=document.createElement('div');
    handHint.hidden=true;
    handHint.style.cssText='position:absolute;right:0;top:calc(100% + 5px);background:#0a171eee;padding:6px 10px;color:#88f6d8;border-radius:8px;white-space:nowrap;font:12px system-ui;pointer-events:none';
    shadow.append(panel,handHint);
    placeStrip();
  }
  document.addEventListener('fullscreenchange',placeStrip);
  const state=(el,action)=>{
    const toggle=el.closest('[aria-pressed],[aria-checked]')||el.querySelector('[aria-pressed],[aria-checked]');
    const val=toggle?.getAttribute('aria-pressed')??toggle?.getAttribute('aria-checked');
    const label=[el,el.closest('button,[role=button],[aria-label],[title]'),el.querySelector('[aria-label],[title]')]
      .filter(Boolean).map(n=>[n.getAttribute('title'),n.getAttribute('aria-label'),n.innerText].join(' ')).join(' ');
    const attrs=action==='like'?['data-liked','data-digged']:
      ['data-collected','data-is-collected','data-favorited','data-is-favorited','data-collect-status'];
    const meta=[el,el.parentElement,el.closest('button,[role=button]'),
      ...el.querySelectorAll([...attrs,'data-e2e-state'].map(a=>'['+a+']').join(','))].filter(Boolean);
    const flags=meta.flatMap(n=>attrs.map(a=>n.getAttribute(a)));
    const tags=meta.map(n=>n.getAttribute('data-e2e-state')||'');
    const like=action==='like';
    const yes=val==='true' || (like?/取消点赞|已点赞|已喜欢|取消喜欢/:/取消收藏|已收藏/).test(label) ||
      flags.some(v=>v==='true'||v==='1') || tags.some(v=>(like?/^(liked|digged)$/i:/^(collected|favorited)$/i).test(v));
    const no=val==='false' || (like?/未点赞|点击点赞/:/未收藏|点击收藏/).test(label) ||
      flags.some(v=>v==='false'||v==='0') || tags.some(v=>(like?/^(not[-_]?|un)(liked|digged)$/i:/^(not[-_]?|un)(collected|favorited)$/i).test(v));
    const painted=iconState(el,action);
    if((yes && no) || (no && painted===true) || (yes && painted===false))return null;
    return yes?true:no?false:painted;
  };
  const inFlight=new WeakMap();
  function videoId(el){
    for(const attr of ['data-aweme-id','data-e2e-vid','data-video-id','data-e2e-video-id','data-item-id']){
      const id=el.getAttribute(attr);
      if(id && /^\d+$/.test(id))return id;
    }
  }
  const clipKey=(root,video)=>{
    if(root===document)return video && videoId(video);
    const id=videoId(root)||(video && videoId(video));
    if(id)return id;
    const link=root.querySelector('a[href*="aweme_id="],a[href*="/video/"]');
    return link?.href.match(/(?:[?&]aweme_id=|\/video\/)(\d+)/)?.[1];
  };
  // This tab only. Store clip identities, not DOM nodes, and forget them on reload.
  const trail=[],nodeIds=new WeakMap(),route={};
  let position=-1,serial=0,navigating=false,watching=false,playTimer;
  let manualInput=0,backUntil=0,feedbackEpoch=0,choosingFeedback=false;
  for(const type of ['keydown','wheel','pointerdown','touchstart','visibilitychange']){
    document.addEventListener(type,e=>{
      if(!e.isTrusted)return;
      if(navigating || choosingFeedback)manualInput++;
      // A manual Up at the beginning of our history reveals an older clip.
      // Returning to the original clip with Next must not look like a reversal.
      if(!watching)return;
      const back=e.key==='ArrowUp'||e.deltaY<0||
        (type==='pointerdown' && switchButton(false)?.contains(e.target));
      backUntil=back?performance.now()+1500:0;
    },{capture:true,passive:true});
  }
  function snapshot(root=feed()||document,video=currentVideo(root)){
    if(!video)return;
    if(!nodeIds.has(video))nodeIds.set(video,++serial);
    return {id:clipKey(root,video),src:video.currentSrc||video.getAttribute('src'),node:nodeIds.get(video)};
  }
  function same(a,b){
    if(!a || !b)return false;
    if(a.id && b.id)return a.id===b.id;
    if(a.src && b.src)return a.src===b.src;
    return a.node===b.node;
  }
  // Keep both neighbours when reversing. After C -> B, C is the legitimate
  // next clip and A is the one a forward command should never land on.
  function remember(clip,prepend=false){
    if(!clip)return;
    if(!same(clip,trail[position])){
      if(same(clip,trail[position-1]))position--;
      else if(same(clip,trail[position+1]))position++;
      else if(prepend && position===0){
        trail.unshift(clip);
        if(trail.length>40)trail.pop();
      }else{
        position++;
        trail.splice(position);
        if(position>=40){trail.shift();position--}
      }
    }
    trail[position]=clip;
  }
  function observe(clip){
    if(!clip)return;
    if(same(clip,trail[position])){
      if(clip.id)trail[position]=clip;
      return;
    }
    remember(clip,performance.now()<backUntil);
    backUntil=0;
  }
  document.addEventListener('playing',event=>{
    if(!watching || navigating || document.visibilityState!=='visible' || !(event.target instanceof HTMLVideoElement))return;
    clearTimeout(playTimer);
    playTimer=setTimeout(()=>{
      if(!watching || navigating || document.visibilityState!=='visible')return;
      const root=feed();
      if(root && currentVideo(root)===event.target)observe(snapshot(root,event.target));
    },160);
  },true);
  const editing=()=>document.activeElement?.isContentEditable ||
    document.activeElement?.closest('input,textarea,select,[role=textbox]') ||
    [...document.querySelectorAll('dialog[open],[role=dialog],[aria-modal=true]')].some(el=>
      visible(el) && !(vfSite(location.href)?.notes &&
        (el.matches('#noteContainer,.note-container') || el.querySelector('#noteContainer,.note-container'))));
  function switchButton(down){
    const exact=down?'[data-e2e="video-switch-next-arrow"]':
      '[data-e2e="video-switch-prev-arrow"],[data-e2e="video-switch-pre-arrow"],[data-e2e="video-switch-up-arrow"],[data-e2e="video-switch-previous-arrow"]';
    const labels=down?'[aria-label="下一条"],[title="下一条"],[aria-label="下一个视频"]':
      '[aria-label="上一条"],[title="上一条"],[aria-label="上一个视频"],[title="上一个视频"]';
    const btn=find(document,exact)||find(document,labels);
    if(!btn)return;
    const control=btn.closest('button,[role=button]')||btn;
    const text=[btn,control].flatMap(el=>[el.getAttribute('aria-label'),el.title,el.innerText,el.getAttribute('data-e2e')]).join(' ');
    if((down?/上一条|上一个视频|switch-(?:pre|up)/:/下一条|下一个视频|switch-(?:next|down)/).test(text))return;
    return control;
  }
  function switchOnce(path,down,btn,video){
    if(path==='button'){
      if(typeof btn.click==='function')btn.click();
      else btn.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
    }else if(path==='wheel'){
      const r=video.getBoundingClientRect();
      video.dispatchEvent(new WheelEvent('wheel',{deltaY:320,deltaMode:0,
        clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true,cancelable:true,composed:true}));
    }else{
      const key=down?'ArrowDown':'ArrowUp';
      for(const type of ['keydown','keyup'])video.dispatchEvent(new KeyboardEvent(type,{
        key,code:key,keyCode:down?40:38,which:down?40:38,bubbles:true,cancelable:true,composed:true
      }));
    }
  }
  async function changedClip(before,settle=false){
    // Allow the outgoing player and the next video's metadata to settle.
    let candidate,stable=0;
    for(let i=0;i<(settle?16:12);i++){
      await sleep(90);
      if(document.visibilityState!=='visible' || editing())return;
      const now=snapshot();
      if(!now || same(now,before) || (before.id && !now.id)){
        candidate=null;continue;
      }
      stable=same(candidate,now)?stable+1:1;
      if(stable>=(settle?4:2))return now;
      candidate=now;
    }
  }
  // A correction may take a second step only after the first returned to
  // the original clip. Never infer a feed direction from numeric ID order.
  async function recoverDirection(down,path,origin,wrong,target,input){
    if(!origin.id || !wrong.id || (target && !target.id))return;
    let current=wrong;
    for(let i=0;i<2;i++){
      await sleep(240);
      if(manualInput!==input || document.visibilityState!=='visible' || editing())return;
      const root=feed(),video=root && currentVideo(root);
      if(!video)return;
      const here=snapshot(root,video);
      if(target && here.id===target.id)return here;
      if(here.id!==current.id)return;
      const btn=switchButton(down);
      if((path==='button' && !btn) || btn?.closest('[disabled],[aria-disabled=true]'))return;
      switchOnce(path,down,btn,video);
      current=await changedClip(here);
      if(manualInput!==input || !current?.id)return;
      if(target && current.id===target.id)return current;
      if(down && !target && i===1 && !trail.some(c=>c.id===current.id))return current;
      if(current.id!==origin.id)return;
    }
  }
  async function navigate(action,root,video){
    const down=action==='next',before=snapshot(root,video),input=manualInput;
    observe(before);
    backUntil=0;
    const previous=trail[position-1],forward=trail[position+1];
    const expected=down?forward:previous;
    // On Windows a timeout (e.g. a reused player with no clip ID) must
    // never change the next gesture into a wheel event or another input.
    const fixed=windows && down;
    const btn=fixed && winNext==='key'?null:switchButton(down);
    if(fixed){
      route.next=winNext;
      if(winNext==='button' && !btn)return '未找到下一条按钮，请在控制台选择 ↓ 键';
    }
    if(btn?.closest('[disabled],[aria-disabled=true]'))return down?'切换按钮不可用':'已经是第一条';
    // Wheel handlers can treat synthetic scrolls in either direction as next.
    // Previous is restricted to a previous button or the Up key.
    const paths=fixed?[winNext]:down?['button','wheel','key']:['button','key'];
    if(!btn && paths[0]==='button')paths.shift();
    const path=paths.includes(route[action])?route[action]:paths[0];
    feedback(action,'切换中…');
    switchOnce(path,down,btn,video);
    const after=await changedClip(before,fixed);
    if(manualInput!==input)return '已手动操作，停止核对';
    if(!after){
      if(fixed)return '未确认切换，未补发 · 可在控制台切换方式';
      route[action]=paths[(paths.indexOf(path)+1)%paths.length];
      return '已发送，未确认切换';
    }
    const backwards=down && same(after,previous) && !same(after,forward);
    if(backwards && fixed){
      remember(after);
      return '检测到回退，已停止补发，请在控制台切换方式';
    }
    if(backwards || (!down && expected && !same(after,expected))){
      const alternate=path!=='key'?'key':(btn||!down?'button':'wheel');
      route[action]=alternate;
      if(backwards && (!previous.id || !after.id || !before.id))return '疑似退回上一条，无法核对方向';
      feedback(action,down?'检测到回退，正在纠正…':'正在核对上一条…');
      const corrected=await recoverDirection(down,alternate,before,after,expected,input);
      if(manualInput!==input)return '已手动操作，停止核对';
      if(corrected){
        remember(corrected);
        return down?'已纠正回退，已切换':'已回到上一条';
      }
      return down?'检测到回退，未确认切到下一条':'未回到刚才的视频';
    }
    remember(after,!down && !expected);
    route[action]=path;
    if(!down && !expected)return '视频已变更，缺少上一条记录';
    return down?'已切换':'已回到上一条';
  }
  function player(site){
    if(site.social)return feed()||document;
    if(site.notes)return find(document,'#noteContainer,.note-detail-mask .note-container,.note-container');
    const selector=site.shorts?'ytd-reel-video-renderer[is-active],ytd-shorts [is-active]':
      '#movie_player,#bilibili-player,.bpx-player-container,#player-container,#tenvideo_player,#flashbox';
    const root=find(document,selector);
    return root && root.querySelector('video')?root:document;
  }
  async function shortStep(site,down,video){
    const before=location.pathname;
    const source=video.currentSrc;
    const selector=site.notes?(down?
      '.arrow-controller.right .btn-wrapper,.arrow-controller.down .btn-wrapper,[aria-label="下一篇笔记"],[title="下一篇笔记"]':
      '.arrow-controller.left .btn-wrapper,.arrow-controller.up .btn-wrapper,[aria-label="上一篇笔记"],[title="上一篇笔记"]'):
      down?'#navigation-button-down button,button[aria-label="Next video"],button[aria-label="下一个视频"]':
      '#navigation-button-up button,button[aria-label="Previous video"],button[aria-label="上一个视频"]';
    const button=find(document,selector);
    if(site.notes && !button)return '请在带有上下篇按钮的视频笔记中使用';
    if(button?.closest('[disabled],[aria-disabled=true]'))return '切换按钮不可用';
    switchOnce(button?'button':'key',down,button,video);
    for(let i=0;i<14;i++){
      await sleep(90);
      if(document.hidden || editing())break;
      if(vfSite(location.href)?.name!==site.name)break;
      if(location.pathname!==before || (source && video.currentSrc && source!==video.currentSrc))return '已切换';
    }
    return '已发送，未确认切换';
  }
  async function seek(video,down){
    const from=video.currentTime;
    if(!Number.isFinite(video.duration)||video.duration<=0||!Number.isFinite(from))return '直播或视频尚未就绪，无法调整进度';
    const to=Math.min(video.duration,Math.max(0,from+(down?10:-10)));
    if(to===from)return down?'已到结尾':'已到开头';
    try{video.currentTime=to}catch{return '播放器不允许调整进度'}
    await sleep(160);
    return video.isConnected && Math.abs(video.currentTime-to)<1?'已跳至 '+Math.floor(to)+' 秒':'未确认进度变化';
  }
  // Only accept an exact menu label, never a caption, comment or related
  // option such as “对作者不感兴趣”. Douyin can mount the menu outside the feed.
  const menuScope='[role="menu"],[role="menuitem"],[data-e2e*="more"],[class*="popover"],[class*="dropdown"],[class*="menu" i]';
  function feedbackOptions(root,trigger){
    const options=new Set();
    const controlled=document.getElementById(trigger?.getAttribute('aria-controls')||'');
    const add=el=>{
      if(!visible(el) || el.closest('a,input,textarea,[contenteditable=true],[role=status],[data-e2e*="comment"],[data-e2e*="desc"]'))return;
      const owner=el.closest('[data-e2e="feed-active-video"]');
      if(owner && owner!==root)return;
      const button=el.closest('[data-e2e="video-player-no-like"],button,[role=menuitem],[role=button]');
      const menu=el.closest(menuScope) || controlled?.contains(el);
      const direct=button || el.matches('[aria-label="不感兴趣"],[title="不感兴趣"]');
      if(!trigger && !(root.contains(el) && (direct || menu)))return;
      // Some menus use only plain divs. Require a nearby sibling action
      // before accepting unmarked text newly shown by the More control.
      if(!menu && !(root.contains(el) && direct)){
        let group=el.parentElement;
        for(let depth=0;depth<3 && group && !group.innerText?.includes('举报');depth++)group=group.parentElement;
        if(!group?.innerText?.includes('举报') || group.innerText.length>180 || group===document.body || group===root)return;
      }
      const target=button||el;
      const label=target.getAttribute('aria-label') || target.title || target.innerText;
      if(/^不感兴趣(?:\s*R)?$/i.test(label?.trim()) &&
          target.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))options.add(target);
    };
    for(const el of document.querySelectorAll('[data-e2e="video-player-no-like"],[aria-label="不感兴趣"],[title="不感兴趣"]'))add(el);
    const matches=document.evaluate('//body//text()[normalize-space(.)="不感兴趣"]',
      document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null);
    for(let i=0;i<matches.snapshotLength;i++)add(matches.snapshotItem(i).parentElement);
    return [...options];
  }
  async function chooseFeedback(root,sameClip){
    const input=manualInput,epoch=feedbackEpoch;
    const valid=()=>input===manualInput && epoch===feedbackEpoch && !document.hidden &&
      !editing() && !navigating && sameClip();
    const disabled=el=>el.closest('[disabled],[aria-disabled=true],[inert]');
    let options=feedbackOptions(root);
    if(!options.length){
      let more=find(root,'[data-e2e="video-play-more"],[data-e2e="video-player-more"],[data-e2e="feed-more-icon"],[data-e2e="feed-more"]');
      if(!more){
        const buttons=[...root.querySelectorAll('button,[role=button],[aria-label="更多"],[title="更多"],[aria-label="更多操作"],[title="更多操作"]')]
          .filter(el=>visible(el) && !el.closest('a,[data-e2e*="comment"],[data-e2e*="desc"]') &&
            /^更多(?:操作)?$/.test((el.getAttribute('aria-label')||el.title||el.innerText)?.trim()));
        if(buttons.length===1)more=buttons[0];
      }
      if(!more || disabled(more))return '未找到可用的更多按钮，未执行';
      const trigger=more.closest('button,[role=button]')||more;
      const before=new Set(feedbackOptions(root,trigger));
      trigger.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
      for(let i=0;i<12;i++){
        await sleep(80);
        if(!valid())return '页面或操作已变化，未执行';
        options=feedbackOptions(root,trigger).filter(el=>!before.has(el));
        if(options.length)break;
        if(i===2 && root.contains(trigger) && !disabled(trigger) && trigger.getAttribute('aria-expanded')!=='true')
          trigger.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
      }
    }
    if(options.length!==1 || disabled(options[0]) || !valid())return '无法确定不感兴趣选项，未执行';
    options[0].click();
    // Douyin normally advances automatically. Only observe, never send Next.
    for(let i=0;i<10;i++){
      await sleep(100);
      if(document.hidden || input!==manualInput || epoch!==feedbackEpoch)break;
      if(!sameClip() && feed() && currentVideo(feed()))return '已点击，视频已切换';
    }
    return '已点击，请核对页面';
  }
  async function run(action){
    if(document.visibilityState!=='visible')return '视频标签页不可见';
    if(editing())return '输入中或弹窗未关闭';
    const site=vfSite(location.href);
    if(!site)return '请打开支持的视频播放页';
    const root=player(site),video=root && currentVideo(root);
    if(!video && site.notes)return '请打开小红书视频笔记，图文笔记不执行手势';
    if(!video)return '无法唯一定位视频，请打开播放页';
    if(action==='probe'){
      if(site.social){watching=true;remember(snapshot(root,video))}
      return '已连接';
    }
    if(!site.social && !['play','pause','next','prev'].includes(action))return '该网站仅支持播放控制';
    if(!site.social && video.closest('.ad-showing,.ad-interrupting'))return '广告播放中，已跳过';
    if(action==='pause'){
      video.pause();
      await sleep(150);
      return video.paused?'已暂停':'页面未保持暂停';
    }
    if(action==='play'){await video.play();return '正在播放'}
    if(action==='next'||action==='prev'){
      feedbackEpoch++;
      if(navigating)return '正在切换，请稍候';
      navigating=true;
      clearTimeout(playTimer);
      try{
        if(site.seek)return await seek(video,action==='next');
        if(site.shorts || site.notes)return await shortStep(site,action==='next',video);
        return await navigate(action,root,video);
      }
      finally{navigating=false}
    }
    if(!['like','save','clearSocial','notInterested'].includes(action)||root===document)return '未找到活动视频区域';
    const item=clipKey(root,video)||video.currentSrc||video.getAttribute('src');
    const sameClip=()=>feed()===root && currentVideo(root)===video &&
      (clipKey(root,video)||video.currentSrc||video.getAttribute('src'))===item;
    if(action==='notInterested'){
      if(navigating || choosingFeedback)return '正在操作，请稍候';
      choosingFeedback=true;
      try{return await chooseFeedback(root,sameClip)}
      finally{choosingFeedback=false}
    }
    if(action!=='clearSocial')return setSocial(root,video,action,true,sameClip);
    // Both clicks start on the original clip. Check identity again in case
    // the first click synchronously changes the player or opens a modal.
    const results=await Promise.all(['like','save'].map(async kind=>{
      const status=await setSocial(root,video,kind,false,sameClip).catch(()=>'操作失败');
      if(status==='页面已确认')return names[kind]+'已取消';
      if(status==='无需取消')return '未'+names[kind];
      if(status==='已发送，请核对页面')return names[kind]+'待确认';
      return names[kind]+status.replace('，未执行','');
    }));
    return results.join(' · ');
  }
  async function setSocial(root,video,kind,desired,sameClip){
    if(!sameClip() || document.visibilityState!=='visible' || editing())return '已跳过';
    const button=()=>find(root,icons[kind])||find(root,labels[kind]);
    const btn=button();
    if(!btn)return '未找到对应按钮，未执行';
    if(btn.closest('[disabled],[aria-disabled=true]'))return '按钮不可用，未执行';
    const active=state(btn,kind);
    if(active===null)return '按钮状态未知，未执行';
    if(active===desired)return desired?'已操作，跳过重复指令':'无需取消';
    // Both directions share the same toggle. Never click it twice while
    // the previous request is still waiting for the page to update.
    const busy=inFlight.get(video)||new Set();
    if(busy.has(kind))return '正在确认，请稍候';
    busy.add(kind);
    inFlight.set(video,busy);
    try{
      const clickable=btn.closest('button,[role=button]')||btn;
      if(typeof clickable.click==='function')clickable.click();
      else clickable.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
      for(let i=0;i<10;i++){
        await sleep(120);
        if(!sameClip())break;
        const updated=button();
        if(updated && state(updated,kind)===desired)return '页面已确认';
      }
      return '已发送，请核对页面';
    }finally{busy.delete(kind)}
  }
  vfAPI.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(sender.id!==vfAPI.runtime.id || msg.type!=='visionflow')return;
    if(msg.action==='quick'){quickStatus(msg);reply('ok');return}
    run(msg.action).catch(()=>'页面拒绝操作').then(status=>{
      reply(status);
      feedback(msg.action,msg.away?'离屏 10 秒 · '+status:status);
    });
    return true;
  });
})();
