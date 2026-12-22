// Diagnostic isolé, sans secrets ni accès Supabase. Ne pas déployer.
const {webkit}=require('playwright');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const cases=['native-control','native-reload','native-pause','native-blob','web-audio','web-audio-pause','application'];
const origin='http://127.0.0.1:8000';
async function stage(name,fn,ms=12000){
 console.log('STAGE '+name);let timer;
 try{return await Promise.race([fn(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('TIMEOUT '+name)),ms)})])}
 finally{clearTimeout(timer)}
}
function browserProbe(){
 const mode=new URL(location.href).searchParams.get('mode'),a=document.querySelector('#audio');
 const src='/assets/the-descent.mp3';
 window.probe={started:false,paused:true,startTime:0};
 for(const n of ['beforeunload','pagehide','pageshow','visibilitychange'])window.addEventListener(n,()=>console.log('EVENT '+n),true);
 for(const n of ['play','playing','pause','error','emptied'])a.addEventListener(n,()=>console.log('MEDIA '+n));
 let ctx,source,buffer,blob;
 if(mode==='native-blob'){
  fetch(src).then(r=>{if(!r.ok)throw Error('fetch MP3');return r.blob()}).then(b=>{blob=URL.createObjectURL(b);a.src=blob;window.probe.ready=true}).catch(e=>console.log('ERROR '+e.message));
 }else if(!mode.startsWith('web-audio')){a.src=src;window.probe.ready=true}
 else window.probe.ready=true;
 document.querySelector('#start').onclick=async()=>{
  console.log('START enter');
  try{
   if(mode.startsWith('web-audio')){
    const C=window.AudioContext||window.webkitAudioContext;ctx=ctx||new C();
    await ctx.resume();
    if(!buffer){let r=await fetch(src);if(!r.ok)throw Error('fetch MP3');buffer=await ctx.decodeAudioData(await r.arrayBuffer());}
    source=ctx.createBufferSource();source.buffer=buffer;source.loop=true;
    let gain=ctx.createGain();gain.gain.value=.12;source.connect(gain);gain.connect(ctx.destination);
    source.start();window.probe.startTime=ctx.currentTime;window.probe.duration=buffer.duration;
   }else{a.volume=.12;await a.play()}
   window.probe.started=true;window.probe.paused=false;
   console.log('START done');
  }catch(e){window.probe.error=e.message;console.log('ERROR '+e.message)}
 };
 window.progress=()=>mode.startsWith('web-audio')?(ctx?.currentTime||0)-window.probe.startTime:a.currentTime;
 document.querySelector('#stop').onclick=async()=>{
  console.log('PAUSE enter');
  if(mode.startsWith('web-audio')){await ctx.suspend()}else a.pause();
  window.probe.paused=mode.startsWith('web-audio')?ctx.state==='suspended':a.paused;
  console.log('PAUSE done');
 };
}
const fixture='<!doctype html><meta charset="utf-8"><title>Diagnostic audio isolé</title><button id="start">Lire</button><button id="stop">Pause</button><audio id="audio" preload="none" loop hidden></audio><script>('+browserProbe.toString()+')()</script>';
async function runCase(mode){
 let browser;
 try{
  browser=await stage('launch',()=>webkit.launch({headless:true}),15000);
  const c=await browser.newContext({viewport:{width:390,height:844},proxy:{server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost'}});
  const p=await c.newPage();p.on('console',m=>{if(/^(EVENT|MEDIA|START|PAUSE|PROBE|ERROR)/.test(m.text()))console.log(m.text())});
  p.on('pageerror',e=>console.log('PAGE ERROR '+e.message));
  p.on('request',r=>{if(r.isNavigationRequest()&&r.frame()===p.mainFrame())console.log('MAIN REQUEST '+r.url())});
  p.on('response',r=>{if(r.request().isNavigationRequest())console.log('MAIN RESPONSE '+r.status())});
  p.on('framenavigated',f=>{if(f===p.mainFrame())console.log('MAIN COMMIT '+f.url())});
  await p.addInitScript(()=>{
   window.__doc=crypto.randomUUID();
   if(location.pathname!=='/audio-probe.html'){
    for(const n of ['beforeunload','pagehide','pageshow'])window.addEventListener(n,()=>console.log('PROBE EVENT '+n),true);
    for(const n of ['play','pause','load']){
     const native=HTMLMediaElement.prototype[n];
     HTMLMediaElement.prototype[n]=function(...args){
      if(this.id!=='clan-track')return native.apply(this,args);
      console.log('PROBE '+n+' enter');
      try{const result=native.apply(this,args);console.log('PROBE '+n+' returned');return result}
      catch(e){console.log('PROBE '+n+' threw '+e.message);throw e}
     }
    }
   }
  });
  const app=mode==='application';
  const address=app?origin+'/#membres':origin+'/audio-probe.html?mode='+mode;
  await stage('navigate',()=>p.goto(address,{timeout:15000}),16000);
  if(app){
   await stage('roster loaded',()=>p.locator('#members [data-player]').first().waitFor({state:'visible',timeout:10000}));
   const a=p.locator('#clan-track');if(await a.evaluate(x=>x.paused))await stage('start click',()=>p.locator('#clan-audio-toggle').click());
   await stage('actual playback',()=>p.waitForFunction(()=>document.querySelector('#clan-track').currentTime>.15,{},{timeout:12000}),13000);
  }else if(mode!=='native-control'){
   await stage('ready',()=>p.waitForFunction(()=>window.probe.ready,{},{timeout:10000}));
   await stage('start click',()=>p.locator('#start').click());
   await stage('actual playback',()=>p.waitForFunction(()=>window.probe.started&&window.progress()>.15,{},{timeout:15000}),16000);
   if(mode.startsWith('web-audio'))console.log('DECODED duration '+ await p.evaluate(()=>window.probe.duration));
   if(mode==='native-pause'||mode==='web-audio-pause'){
    await stage('pause click',()=>p.locator('#stop').click());
    await stage('paused',()=>p.waitForFunction(()=>window.probe.paused,{},{timeout:8000}),9000);
   }
  }
  const doc=await stage('document id',()=>p.evaluate(()=>window.__doc));
  const result=await stage('reload',()=>p.reload({timeout:15000,waitUntil:'load'}),16000);
  assert(result&&(result.ok()||result.status()===304),'main HTTP reload failed');
  const next=await stage('new document',()=>p.evaluate(()=>window.__doc));
  assert(next&&next!==doc,'document not replaced');
  if(app)await stage('roster after reload',()=>p.locator('#members [data-player]').first().waitFor({state:'visible',timeout:10000}));
  console.log('RESULT '+mode+' PASS');
  return 0;
 }catch(e){console.log('RESULT '+mode+' FAIL '+e.message);return 1}
 finally{
  if(browser)try{await stage('browser close',()=>browser.close(),3500)}catch(e){console.log('CLOSE '+e.message)}
 }
}
if(process.argv[2])runCase(process.argv[2]).then(code=>process.exit(code));
else (async()=>{
 fs.writeFileSync('audio-probe.html',fixture);
 const results={};
 for(const mode of cases){
  console.log('\n=== '+mode+' ===');
  results[mode]=await new Promise(resolve=>{
   let output='';const p=spawn(process.execPath,[__filename,mode],{detached:true,stdio:['ignore','pipe','pipe']});
   for(const stream of [p.stdout,p.stderr])stream.on('data',d=>{output+=d;process.stdout.write(d)});
   const timeout=setTimeout(()=>{console.log('PROCESS TIMEOUT '+mode);try{process.kill(-p.pid,'SIGKILL')}catch{};resolve({state:'timeout',last:output.slice(-2200)})},85000);
   p.on('close',code=>{clearTimeout(timeout);resolve({state:code===0?'pass':'fail',last:output.slice(-2200)})});
  });
 }
 fs.writeFileSync('audio-probe-results.json',JSON.stringify({platform:process.platform,results},null,2));
 console.log(JSON.stringify(Object.fromEntries(Object.entries(results).map(([k,v])=>[k,v.state]))));
 if(Object.values(results).some(r=>r.state!=='pass'))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
