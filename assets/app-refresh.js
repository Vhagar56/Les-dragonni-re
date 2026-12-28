/* Automatic refresh when installed as a web app. Never starts game collection,
   reloads the document, or creates a second network poller. */
(function(root){
  'use strict';
  const PERIOD=300000, HEARTBEAT=30000, RESUME_GAP=60000;
  function createController({load,now=()=>Date.now(),visible=()=>true,online=()=>true}){
    let inFlight=null,lastStart=null;
    const age=()=>lastStart===null?Infinity:now()-lastStart;
    function run(mode='tick'){
      if(inFlight)return inFlight;
      if(mode!=='initial'&&!online())return null;
      if(mode!=='initial'&&!visible()&&mode!=='interaction')return null;
      const elapsed=age(),freshClock=elapsed>=0;
      const gap=(mode==='resume'||mode==='online')?RESUME_GAP:PERIOD;
      if(mode!=='initial'&&freshClock&&elapsed<gap)return null;
      lastStart=now();
      inFlight=Promise.resolve().then(load).catch(()=>undefined).finally(()=>{inFlight=null});
      return inFlight;
    }
    return {run};
  }
  if(typeof module==='object'&&module.exports){module.exports={createController,PERIOD,HEARTBEAT,RESUME_GAP};return}
  let started=false;
  function isStandalone(){
    return root.navigator.standalone===true||root.matchMedia('(display-mode: standalone)').matches;
  }
  function start(load){
    if(started||!isStandalone()||typeof load!=='function')return false;
    started=true;
    const controller=createController({
      load,visible:()=>!root.document.hidden,online:()=>root.navigator.onLine!==false
    });
    controller.run('initial');
    // A missed/throttled timer cannot create a catch-up burst: check elapsed
    // wall time, at most one existing data read when the five minutes are due.
    root.setInterval(()=>controller.run('tick'),HEARTBEAT);
    const resume=()=>controller.run('resume');
    root.document.addEventListener('visibilitychange',()=>{if(!root.document.hidden)resume()});
    root.addEventListener('pageshow',resume);
    root.addEventListener('focus',resume);
    root.addEventListener('online',()=>controller.run('online'));
    // When the user is clearly interacting, the elapsed-time guard covers a
    // late timer without requiring any new UI action or additional request.
    const interaction=e=>{if(e.isTrusted)controller.run('interaction')};
    root.document.addEventListener('pointerdown',interaction,{passive:true});
    root.document.addEventListener('touchstart',interaction,{passive:true});
    return true;
  }
  root.DragonAppRefresh={isStandalone,start};
})(typeof window==='undefined'?globalThis:window);
