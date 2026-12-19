// A short, time-bounded series of independent classifications. The engine
// still owns arming, release, direction priority and account permissions.
export class AuxWindow {
  constructor(){this.samples=[]}
  update(t,hand,pose,vote,allowSocial=true){
    const q=this.samples;
    const last=q.at(-1);
    if(!hand || !pose || !Number.isFinite(vote?.score) || hand.pointing || !Number.isFinite(hand.x+hand.y)){
      q.length=0;
      return;
    }
    if(last && (t<=last.t || t-last.t>180 || last.key!==vote.key))q.length=0;
    const key=vote.key;
    if(!allowSocial && key!==1 && key!==4){q.length=0;return}
    const agrees=['Thumb_Up','Closed_Fist','Victory','Thumb_Down','Open_Palm'][key]===hand.label;
    const anchor=agrees && hand.score>=.50;
    const shape=[pose.clearUp || pose.up,pose.fist,pose.victory,pose.down || pose.clearDown,pose.palm && pose.fan][key];
    if(!shape || vote.score<.75 || (!agrees && hand.label!=='None')){
      q.length=0;
      return;
    }
    q.push({t,key,x:hand.x,y:hand.y,anchor,score:vote.score});
    while(t-q[0].t>560)q.shift();
    const span=k=>Math.max(...q.map(v=>v[k]))-Math.min(...q.map(v=>v[k]));
    const stable=span('x')<=.105 && span('y')<=.12;
    const strong=q.filter(s=>s.anchor).length>=2 &&
      q.reduce((sum,s)=>sum+s.score,0)>=q.length*.85;
    // A V moving toward the camera can look like a save for a moment.
    // Require independent labels throughout most of the same steady window.
    // During a fist, evaluate recent movement after the fingers close.
    const tail=key===1?q.filter(s=>t-s.t<=360):q;
    const spread=k=>Math.max(...tail.map(v=>v[k]))-Math.min(...tail.map(v=>v[k]));
    const steady=q.length>=4 && t-q[0].t>=300 &&
      spread('x')<=.07 && spread('y')<=.07 && q.filter(s=>s.anchor).length>=q.length*.8;
    return {key,stable,strong,steady,n:q.length,ms:t-q[0].t};
  }
}
