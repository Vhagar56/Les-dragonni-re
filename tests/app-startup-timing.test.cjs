const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const base=process.env.DN_R3_ROOT||path.join(__dirname,'..'),files=['index.html','chat.html','journal.html'];let reference;
for(const f of files){const h=fs.readFileSync(path.join(base,f),'utf8'),s=h.match(/<script id="dn-app-startup-theme">([\s\S]*?)<\/script>/)[1];assert.equal((h.match(/<link rel="apple-touch-startup-image"/g)||[]).length,46);assert(h.includes('transition:opacity 180ms ease-out'));assert.equal((h.match(/id="dn-app-boot-overlay"/g)||[]).length,1);if(reference)assert.equal(s,reference);else reference=s;}
const html=fs.readFileSync(path.join(base,'index.html'),'utf8'),links=[...html.matchAll(/<link rel="apple-touch-startup-image" href="([^"]+)" media="([^"]+)">/g)].map(m=>({media:m[2],getAttribute:k=>k==='href'?m[1]:null}));
function launch({flag=true,display=false,frame=false,referrer='',type='navigate',vw=390,vh=797,dw=390,dh=844,dpr=3,ready='loading',landscape=false,reduced=false,exact=true,hidden=false}={}){
 let time=0,seq=0,overlay=false,observer;
 const classes=new Set(),styles=new Map(),frames=[],timers=new Map(),handlers={},winHandlers={};
 const events=(o,k,fn)=>(o[k]??=[]).push(fn),emit=(o,k,e={})=>(o[k]||[]).forEach(fn=>fn(e));
 const document={documentElement:{classList:{add:(...args)=>args.forEach(k=>classes.add(k)),remove:(...args)=>args.forEach(k=>classes.delete(k)),contains:k=>classes.has(k)},style:{setProperty:(k,v)=>styles.set(k,v),removeProperty:k=>styles.delete(k)}},readyState:ready,referrer,hidden,head:{append:()=>{}},querySelector:()=>({removeAttribute:()=>{}}),querySelectorAll:()=>links,addEventListener:(k,fn)=>events(handlers,k,fn),getElementById:()=>overlay?{}:null};
 const window={innerWidth:vw,innerHeight:vh,screen:{width:dw,height:dh,availTop:0},matchMedia:q=>({matches:q.includes('display-mode')?display:q.includes('prefers-reduced')?reduced:q==='(orientation: landscape)'?landscape:exact&&q.includes('device-width: '+dw+'px')&&q.includes('device-height: '+dh+'px')&&q.includes('device-pixel-ratio: '+dpr)&&q.includes('orientation: '+(landscape?'landscape':'portrait'))}),addEventListener:(k,fn)=>events(winHandlers,k,fn),removeEventListener:(k,fn)=>{winHandlers[k]=(winHandlers[k]||[]).filter(f=>f!==fn)}};
 window.self=window;window.top=frame?{}:window;
 function MutationObserver(fn){observer=fn;this.observe=()=>{};this.disconnect=()=>{observer=null}}
 const ctx={document,window,navigator:{standalone:flag},location:{origin:'https://lesdragonniere.pages.dev'},URL,performance:{getEntriesByType:()=>[{type}]},MutationObserver,Image(){throw Error('network image forbidden')},requestAnimationFrame:fn=>frames.push(fn),setTimeout:(fn,ms)=>{timers.set(++seq,{fn,t:time+ms});return seq},clearTimeout:id=>timers.delete(id)};
 vm.runInNewContext(reference,ctx);
 const advance=ms=>{const target=time+ms;while(true){const next=[...timers].sort((a,b)=>a[1].t-b[1].t)[0];if(!next||next[1].t>target)break;time=next[1].t;timers.delete(next[0]);next[1].fn();}time=target;};
 return {classes,styles,frames,timers,document,window,advance,emit:(k,e)=>emit(winHandlers,k,e),ready:()=>{document.readyState='interactive';emit(handlers,'DOMContentLoaded')},mount:()=>{overlay=true;observer?.();while(frames.length){advance(16);frames.shift()()}},hide:()=>{document.hidden=true;emit(handlers,'visibilitychange')}};
}
let cases=0;
for(const opt of [{flag:false},{frame:true},{referrer:'https://lesdragonniere.pages.dev/chat.html'},{type:'back_forward'},{type:'reload'},{hidden:true}]){let a=launch(opt);assert(!a.classes.has('dn-app-booting'));assert.equal(a.timers.size,0);cases++;}
for(const opt of [{vw:390,vh:797,dw:390,dh:844,dpr:3},{vw:390,vh:844,dw:390,dh:844,dpr:3},{vw:820,vh:1156,dw:820,dh:1180,dpr:2},{vw:1180,vh:796,dw:820,dh:1180,dpr:2,landscape:true},{vw:844,vh:390,dw:390,dh:844,dpr:3,landscape:true},{vw:320,vh:548,dw:320,dh:568,dpr:2},{vw:2560,vh:720,dw:2560,dh:720,dpr:1,landscape:true,exact:false,flag:false,display:true},{vw:320,vh:1200,dw:320,dh:1200,dpr:1,exact:false,flag:false,display:true}]){
 let a=launch(opt);assert(a.classes.has('dn-app-booting'));const read=k=>parseFloat(a.styles.get('--dn-brand-'+k)); const [x,y,w,h]=['left','top','width','height'].map(read);assert(x>=0&&y>=0&&x+w<=opt.vw+1&&y+h<=opt.vh+1);assert(Math.abs(w/h-644/704)<1e-8);const before=[...a.styles];a.mount();a.ready();a.window.innerHeight+=25;assert.deepEqual([...a.styles],before);a.advance(1499);assert(a.classes.has('dn-app-booting'));assert(!a.classes.has('dn-app-fading'));a.advance(1);assert(a.classes.has('dn-app-fading'));a.advance(179);assert(a.classes.has('dn-app-booting'));a.advance(1);assert(!a.classes.has('dn-app-booting'));assert.equal(a.timers.size,0);cases++;
}
let a=launch({reduced:true});a.mount();a.ready();a.advance(1500);assert(!a.classes.has('dn-app-booting'));assert(!a.classes.has('dn-app-fading'));cases++;
let b=launch();b.ready();assert(!b.classes.has('dn-app-booting'));cases++;
let c=launch();c.advance(4500);assert(!c.classes.has('dn-app-booting'));cases++;
let d=launch();d.mount();d.advance(1500);assert(d.classes.has('dn-app-booting'));d.ready();assert(d.classes.has('dn-app-fading'));d.advance(180);assert(!d.classes.has('dn-app-booting'));cases++;
for(const k of ['pagehide','orientationchange','pageshow','visibilitychange']){let e=launch();e.mount();if(k==='visibilitychange')e.hide();else e.emit(k,{persisted:true});assert(!e.classes.has('dn-app-booting'));assert.equal(e.timers.size,0);e.advance(6000);assert(!e.classes.has('dn-app-fading'));cases++;}
for(const link of links){
 const m=link.getAttribute('href').match(/-(\d+)x(\d+)-(\d+)x-(portrait|landscape)\.png$/);
 const [,wd,hd,dd,o]=m;const dw=+wd,dh=+hd,dpr=+dd,landscape=o==='landscape',vw=landscape?dh:dw,vh=landscape?dw:dh;
 const a=launch({dw,dh,dpr,landscape,vw,vh});const read=k=>parseFloat(a.styles.get('--dn-brand-'+k));const [x,y,w,h]=['left','top','width','height'].map(read);
 assert(x>=0&&y>=0&&x+w<=vw+1&&y+h<=vh+1,link.getAttribute('href'));assert(Math.abs(w/h-644/704)<1e-8);
 a.mount();a.ready();a.advance(1680);assert(!a.classes.has('dn-app-booting'));cases++;
}
// P1 independent audit: desktop CSS stays fluid, Apple small inset shifts stay
// aligned, but large or clipping viewport changes go permanently responsive.
{
 let a=launch({flag:false,display:true,exact:false,vw:1440,vh:900,dw:1440,dh:900});assert(a.classes.has('dn-app-responsive'));a.mount();a.ready();a.window.innerWidth=600;a.emit('resize');assert(a.classes.has('dn-app-responsive'));a.advance(1680);assert(!a.classes.has('dn-app-responsive'));cases++;
}
{
 let a=launch({vw:1180,vh:796,dw:820,dh:1180,dpr:2,landscape:true});assert(!a.classes.has('dn-app-responsive'));a.mount();a.ready();let b=[...a.styles];a.window.innerHeight=820;a.emit('resize');assert(!a.classes.has('dn-app-responsive'));assert.deepEqual([...a.styles],b);a.advance(1680);assert(!a.classes.has('dn-app-booting'));cases++;
}
{
 let a=launch({vw:1180,vh:796,dw:820,dh:1180,dpr:2,landscape:true});a.mount();a.ready();a.advance(600);a.window.innerWidth=600;a.emit('resize');assert(a.classes.has('dn-app-responsive'));a.window.innerWidth=1180;a.emit('resize');assert(a.classes.has('dn-app-responsive'));a.advance(900);assert(a.classes.has('dn-app-fading'));a.advance(180);assert(!a.classes.has('dn-app-responsive'));assert(!a.classes.has('dn-app-booting'));a.emit('resize');assert(!a.classes.has('dn-app-responsive'));cases++;
}
{
 let a=launch({vw:1180,vh:796,dw:820,dh:1180,dpr:2,landscape:true});a.mount();a.ready();a.window.innerHeight=500;a.emit('resize');assert(a.classes.has('dn-app-responsive'));a.emit('orientationchange');assert(!a.classes.has('dn-app-responsive'));assert(!a.classes.has('dn-app-booting'));cases++;
}
console.log('PASS '+cases+' deterministic scenarios, preserving original hold/fade/safety and adding reload, hidden, geometry extrema, no external image and missing overlay.');
