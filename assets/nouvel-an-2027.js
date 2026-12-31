/* Les Dragonnières — célébration locale, sans collecte ni modification des données. */
(function(root){
  'use strict';
  const START=Date.parse('2026-12-31T23:00:00Z'),END=Date.parse('2027-01-03T23:00:00Z'),DAY=86400000,DURATION=9000;
  // January 1–3 2027, Europe/Paris (CET, UTC+1 throughout this range).
  function dayIndex(now){return Number.isFinite(now)&&now>=START&&now<END?Math.floor((now-START)/DAY):-1}
  function nextBoundary(now){if(now<START)return START;if(now>=END)return null;return Math.min(START+(dayIndex(now)+1)*DAY,END)}
  function key(day){return 'dn-nouvel-an-2027-jour-'+(day+1)}
  if(typeof module==='object'&&module.exports){module.exports={START,END,DAY,DURATION,dayIndex,nextBoundary,key};return}
  if(!root.document)return;
  const doc=root.document;
  let wake=null,observer=null,startupObserver=null,animation=null,seen=new Set(),hero=null,geometryFrame=0,overlayWake=null;
  function already(day){try{return seen.has(day)||root.localStorage.getItem(key(day))==='1'}catch{return seen.has(day)}}
  function mark(day){seen.add(day);try{root.localStorage.setItem(key(day),'1')}catch{}}
  function visible(){
    if(doc.hidden||!hero)return false;
    const r=hero.getBoundingClientRect();
    return r.bottom>Math.min(140,root.innerHeight*.22)&&r.top<root.innerHeight*.65;
  }
  function homeRoute(){return !root.location.hash||root.location.hash==='#accueil'}
  function schedule(now){
    root.clearTimeout(wake);const n=nextBoundary(now);
    if(n!==null)wake=root.setTimeout(reconsider,Math.min(2147483000,Math.max(100,n-now+20)));
  }
  // The R4 standalone launch covers the actual page until its final fade ends.
  // Never consume the daily celebration while the startup image is still on top.
  function disconnectStartupObserver(){
    if(startupObserver){startupObserver.disconnect();startupObserver=null}
  }
  function waitForStartup(){
    const html=doc.documentElement;
    if(!html.classList.contains('dn-app-booting')){
      disconnectStartupObserver();return false;
    }
    if(!startupObserver){
      startupObserver=new root.MutationObserver(()=>{
        if(!html.classList.contains('dn-app-booting')){
          disconnectStartupObserver();reconsider();
        }
      });
      startupObserver.observe(html,{attributes:true,attributeFilter:['class']});
    }
    return true;
  }
  // Existing dialogs have a modal backdrop. The chat is deliberately treated as
  // an interruption even when only part of the greeting would be covered.
  function blockingOverlay(){
    return !!doc.querySelector('dialog[open],#dragon-chat-panel:not([hidden]),[aria-modal="true"]:not([hidden])');
  }
  function waitForOverlay(){
    if(!overlayWake)overlayWake=root.setTimeout(()=>{overlayWake=null;reconsider()},500);
  }
  function reconsider(){
    const now=Date.now(),day=dayIndex(now);
    schedule(now);
    if(animation){
      if(day!==animation.day){animation.stop();} // Same wake immediately considers the new Paris day.
      else {if(!visible()||!homeRoute()||!animation.layout())animation.stop();return}
    }
    if(now>=END){destroy();return}
    if(day<0||already(day)){disconnectStartupObserver();return}
    if(waitForStartup()||!visible()||!homeRoute())return;
    if(blockingOverlay()){waitForOverlay();return}
    const tagline=hero.querySelector('p:not(.status)');if(!tagline)return;
    animation=celebrate(hero,tagline,day,()=>{animation=null});
  }
  // Fireworks use analytic trajectories, short-lived layers, no per-frame DOM
  // mutation or network. Sparks remain to the sides of the actual castle artwork.
  function fireworks(parent,tagline,message,done){
    const c=doc.createElement('canvas');c.className='dn-ny-sky';c.setAttribute('aria-hidden','true');parent.append(c);
    const ctx=c.getContext('2d',{alpha:true});if(!ctx){c.remove();return ()=>{};}
    let w=0,h=0,ratio=1,raf=0,stopped=false,resizeObserver=null,crestY=0,messageY=0;
    const colors={fire:['#fff1c8','#ffcb71','#ff8a4c','#f35a32'],ice:['#f5fbff','#c6efff','#87dfff','#5c9cde'],gold:['#fff6d0','#f7d88e','#eaae55','#c67b3a']};
    const rand=(()=>{let seed=2027;return()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}})();
    const bursts=[
      {at:.75,x:.13,anchor:'crest',dy:-.27,p:'fire',size:1.00},{at:1.02,x:.87,anchor:'crest',dy:-.27,p:'ice',size:1.00},
      {at:2.45,x:.16,anchor:'crest',dy:.74,p:'gold',size:.68},{at:2.64,x:.84,anchor:'crest',dy:.74,p:'ice',size:.75},
      {at:4.30,x:.11,anchor:'message',dy:-.12,p:'fire',size:.67},{at:4.55,x:.89,anchor:'message',dy:-.12,p:'ice',size:.67},
      {at:6.10,x:.14,anchor:'crest',dy:.13,p:'fire',size:1.10},{at:6.24,x:.86,anchor:'crest',dy:.13,p:'ice',size:1.10}
    ].map((e,j)=>({...e,stars:Array.from({length:54},(_,i)=>({a:2*Math.PI*i/54+(rand()-.5)*.064,s:.72+rand()*.45,life:1.4+rand()*.65,k:Math.floor(rand()*4),r:.48+rand()*.60,tw:rand()*8,ring:i%3===0? .64:1}))}));
    function resize(){
      w=Math.round(parent.clientWidth);h=Math.round(parent.clientHeight);ratio=Math.min(root.devicePixelRatio||1,1.5);
      const r=parent.getBoundingClientRect(),m=message.getBoundingClientRect(),crest=parent.querySelector('.hero-crest-picture')?.getBoundingClientRect();
      messageY=m.top-r.top+m.height/2;
      crestY=message.classList.contains('dn-ny-raised')?Math.max(messageY+25,55):w<651&&crest?crest.top-r.top+crest.height*.52:messageY;
      c.width=Math.max(1,Math.round(w*ratio));c.height=Math.max(1,Math.round(h*ratio));c.style.height=h+'px';ctx.setTransform(ratio,0,0,ratio,0,0);
    }
    function glow(x,y,r,color,alpha){
      ctx.globalAlpha=alpha;const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,color);g.addColorStop(1,'#0000');ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
    }
    resize();if(root.ResizeObserver){resizeObserver=new root.ResizeObserver(resize);resizeObserver.observe(parent)}else root.addEventListener('resize',resize);
    const start=performance.now();
    const reposition=()=>resize();
    function draw(ms){
      if(stopped)return;
      const t=(ms-start)/1000;ctx.clearRect(0,0,w,h);
      const base=w<651?Math.min(42,Math.max(30,w*.103)):Math.min(80,Math.max(44,w*.058)),fade=Math.max(0,Math.min(1,(9-t)/.8));
      ctx.globalCompositeOperation='screen';
      for(const b of bursts){
        const raised=message.classList.contains('dn-ny-raised'),wide=raised&&w>=1000&&root.innerHeight>=600;
        const final=b.at>=6;
        const rad=base*b.size*(wide?(final?1.37:1.28):1),age=t-b.at,cols=colors[b.p];
        // On wide screens the previous bursts sat against bright dragon wings
        // and were clipped by the top of the canvas. Place them in the sky
        // below the inscription, stagger the salvos and preserve the mobile art.
        const cy=wide?Math.max(messageY+(final?73:94),rad*.86+8)+(final?0:b.at>4?8:0):((b.anchor==='crest'?crestY:messageY)+b.dy*base);
        // Keep the text clear on mobile, and the crest and original landscape
        // untouched. Desktop bursts live in the lower dark margins.
        const margin=wide?(final?.392:b.at<2?.36:b.at<4?.405:.315):raised?(w>=1000?.29:w>=651?.21:.12):b.anchor==='message'&&w<651?.075:b.x<.5?b.x:1-b.x;
        const cx=b.x<.5?margin*w:(1-margin)*w;
        if(age<0&&age>-.62){
          const q=(age+.62)/.62,fromY=Math.min(h*.98,cy+rad*1.35),rise=fromY+(cy-fromY)*(1-Math.pow(1-q,1.4)),sx=cx+(b.x<.5?-1:1)*rad*.28*(1-q);
          glow(sx,rise,4.4,cols[0],.42*fade);
          ctx.globalAlpha=.72*fade;ctx.strokeStyle=cols[1];ctx.lineWidth=1.1;ctx.beginPath();ctx.moveTo(sx,rise);ctx.lineTo(sx+(b.x<.5?-1:1)*4,rise+Math.min(20,rad*.4));ctx.stroke();
          continue;
        }
        if(age<0||age>2.25)continue;
        if(age<.42)glow(cx,cy,rad*.63,cols[1],(1-age/.42)*(wide?.38:.29)*fade);
        if(wide&&age<.85){
          glow(cx,cy,rad*.48,cols[1],Math.max(0,1-age/.85)*(final?.52:.35)*fade);
          glow(cx,cy,rad*.16,cols[0],Math.max(0,1-age/.65)*.9*fade);
        }
        for(const s of b.stars){
          if(age>s.life)continue;
          // Natural, deterministic variation on wide desktop only: a slight
          // angular scatter, individual drag and gravity, and curved falling
          // tails. No extra particles, random calls or changes to mobile art.
          const angle=wide?s.a+.12*Math.sin(s.tw*3.1):s.a;
          const speed=wide?2.2*(.78+.30*Math.sin(s.tw*2.7+.3)):2.2;
          const arc=wide?(.72+.18*Math.cos(s.tw*2.1)): .83;
          const gravityFactor=wide?.115*(.72+.65*Math.sin(s.tw*1.9+1)**2):.115;
          const wind=wide?rad*.047*Math.sin(s.tw*2.4):0;
          const vx=Math.cos(angle),vy=Math.sin(angle)*arc;
          const exp=1-Math.exp(-speed*age),distance=rad*s.s*s.ring*exp,gravity=rad*gravityFactor*age*age;
          const x=cx+vx*distance+wind*age*age,y=cy+vy*distance+gravity;
          const trailAge=Math.max(0,age-(s.ring===1?(wide?.34+.07*Math.sin(s.tw):.18):(wide?.25:.125))),prev=rad*s.s*s.ring*(1-Math.exp(-speed*trailAge));
          const px=cx+vx*prev+wind*trailAge*trailAge,py=cy+vy*prev+rad*gravityFactor*trailAge*trailAge;
          const opacity=Math.pow(1-age/s.life,wide?.36:.72)*fade*(wide?.91+.09*Math.sin(age*10+s.tw):.80+.20*Math.sin(age*10+s.tw));
          if(opacity<.02)continue;
          // A fine dark-edged core makes individual sparks legible over pale
          // parts of the existing illustration, without lighting/dimming the page.
          if(wide){ctx.globalCompositeOperation='source-over';ctx.globalAlpha=opacity*.54;ctx.strokeStyle=b.p==='ice'?'#102f53':'#48211a';ctx.lineWidth=Math.max(2.4,s.r*3.2);ctx.lineCap='round';ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(x,y);ctx.stroke();ctx.globalCompositeOperation='source-over'}
          ctx.globalAlpha=opacity*.95;ctx.strokeStyle=cols[s.k];ctx.lineWidth=Math.max(.8,s.r*(wide?2.45:raised?1.5:1.2));ctx.lineCap='round';ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(x,y);ctx.stroke();
          if(wide){ctx.globalCompositeOperation='screen';ctx.globalAlpha=opacity*.92;ctx.strokeStyle=cols[0];ctx.lineWidth=Math.max(.85,s.r*1.35);ctx.beginPath();ctx.moveTo(px+(x-px)*.38,py+(y-py)*.38);ctx.lineTo(x,y);ctx.stroke();ctx.globalCompositeOperation='source-over'}
          ctx.globalAlpha=opacity;
          const tip=Math.max(.75,s.r*(wide?1.7:1.4)*(1-age/(s.life*1.6)));
          ctx.fillStyle=wide?(b.p!=='ice'&&age>.66&&s.k>=2?cols[1]:cols[0]):age<.23?cols[0]:cols[s.k];
          ctx.beginPath();
          if(wide&&b.p==='ice'&&s.k===0&&age>.30){ // tiny faceted ice sparks, not extra stars
            ctx.moveTo(x,y-tip*1.6);ctx.lineTo(x+tip*.82,y);ctx.lineTo(x,y+tip*1.6);ctx.lineTo(x-tip*.82,y);ctx.closePath();
          }else ctx.arc(x,y,tip,0,2*Math.PI);
          ctx.fill();
          if(wide)ctx.globalCompositeOperation='screen';
          if(s.k<=1&&age<1.25)glow(x,y,wide?6.0:4.0,cols[0],opacity*(wide?.53:.28));
        }
      }
      ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
      if(t<9)raf=root.requestAnimationFrame(draw);else done();
    }
    raf=root.requestAnimationFrame(draw);
    const cleanup=()=>{stopped=true;root.cancelAnimationFrame(raf);if(resizeObserver)resizeObserver.disconnect();else root.removeEventListener('resize',resize);c.remove()};cleanup.reposition=reposition;return cleanup;
  }
  function view(){
    const vv=root.visualViewport;
    return {top:vv?.offsetTop||0,left:vv?.offsetLeft||0,width:vv?.width||root.innerWidth,height:vv?.height||root.innerHeight};
  }
  function positionMessage(parent,msg){
    const v=view(),header=doc.querySelector('header')?.getBoundingClientRect(),hr=parent.getBoundingClientRect();
    const top=Math.max(v.top,header?.bottom||v.top,hr.top);
    const bottom=Math.min(v.top+v.height,hr.bottom);
    const fits=r=>r.width>0&&r.height>0&&r.top>=top+4&&r.bottom<=bottom-24&&r.left>=v.left+2&&r.right<=v.left+v.width-2;
    // Keep the approved mobile position whenever the complete message fits.
    msg.classList.remove('dn-ny-raised');
    msg.style.removeProperty('--dn-ny-top');msg.style.removeProperty('--dn-ny-left');
    if(fits(msg.getBoundingClientRect()))return true;
    msg.classList.add('dn-ny-raised');
    msg.style.setProperty('--dn-ny-top',Math.round(top+(v.width>=1000&&v.height>=600?19:10))+'px');
    msg.style.setProperty('--dn-ny-left',Math.round(v.left+v.width/2)+'px');
    return fits(msg.getBoundingClientRect());
  }
  function celebrate(parent,tagline,day,done){
    const old=doc.createElement('span');old.className='dn-ny-original';old.setAttribute('aria-hidden','true');
    old.append(...tagline.childNodes);tagline.append(old);
    const msg=doc.createElement('span');msg.className='dn-ny-message';msg.setAttribute('role','status');
    const title=doc.createElement('span');title.className='dn-ny-title';title.textContent='Bonne année 2027';
    const wish=doc.createElement('span');wish.className='dn-ny-wish';wish.textContent='Que le Feu et le Givre guident notre légende.';
    msg.append(title,wish);tagline.append(msg);
    let stopped=false,timer,markTimer,stopFire=()=>{},marked=false,lastLayout='',visibleSince=null;
    const media=root.matchMedia('(prefers-reduced-motion: reduce)');
    const onReduced=()=>{if(media.matches)stopFire()};
    function stop(){
      if(stopped)return;stopped=true;root.clearTimeout(timer);root.clearTimeout(markTimer);stopFire();media.removeEventListener?.('change',onReduced);
      msg.remove();old.replaceWith(...old.childNodes);done();
    }
    function layout(){
      if(doc.hidden||!homeRoute()||!visible()||!positionMessage(parent,msg))return false;
      const r=msg.getBoundingClientRect(),layoutKey=[r.top,r.left,r.width,r.height,root.innerWidth,root.innerHeight].join(':');
      if(layoutKey!==lastLayout){lastLayout=layoutKey;stopFire.reposition?.()}
      return true;
    }
    if(!layout()){stop();return null}
    if(!media.matches)stopFire=fireworks(parent,tagline,msg,stop);
    media.addEventListener?.('change',onReduced);
    // Mark only after the actual words are visible, including the entrance fade.
    // Leaving, hiding, masking or losing a fitting viewport before then permits
    // another attempt when the visitor can really see the celebration.
    function unobscured(){
      if(blockingOverlay())return false;
      // Hit-test actual glyph rectangles at six interior sample points each.
      // Pointer events are enabled only within this synchronous measurement,
      // never across an event loop; the greeting remains non-interactive.
      const prior=msg.style.pointerEvents;
      msg.style.pointerEvents='auto';
      try {
        for(const word of [title,wish]){
          const css=root.getComputedStyle(word);
          if(css.visibility!=='visible'||Number(css.opacity)<.95)return false;
          const range=doc.createRange();range.selectNodeContents(word);
          const rects=range.getClientRects();if(!rects.length)return false;
          for(const r of rects){
            if(r.width<=0||r.height<=0)return false;
            for(const x of [.15,.5,.85])for(const y of [.35,.65]){
              const hit=doc.elementFromPoint(r.left+r.width*x,r.top+r.height*y);
              if(!hit||!msg.contains(hit))return false;
            }
          }
        }
        return true;
      } finally {msg.style.pointerEvents=prior}
    }
    const certify=()=>{
      if(stopped||dayIndex(Date.now())!==day||!layout()){stop();return}
      if(blockingOverlay()){stop();waitForOverlay();return}
      const now=performance.now();
      if(unobscured()){
        if(visibleSince===null)visibleSince=now;
        if(now-visibleSince>=1000){if(!marked){marked=true;mark(day)}return}
      } else visibleSince=null;
      markTimer=root.setTimeout(certify,100);
    };
    markTimer=root.setTimeout(certify,media.matches?50:1800);
    timer=root.setTimeout(stop,DURATION);
    return {day,stop,layout};
  }
  function routeChanged(){root.setTimeout(reconsider,120)}
  function destroy(){
    root.clearTimeout(wake);root.clearTimeout(overlayWake);overlayWake=null;disconnectStartupObserver();observer?.disconnect();
    root.cancelAnimationFrame(geometryFrame);geometryFrame=0;
    root.removeEventListener('scroll',geometryChanged);root.removeEventListener('resize',geometryChanged);
    root.visualViewport?.removeEventListener('resize',geometryChanged);root.visualViewport?.removeEventListener('scroll',geometryChanged);
    root.removeEventListener('hashchange',routeChanged);root.removeEventListener('pageshow',reconsider);
    doc.removeEventListener('visibilitychange',reconsider);root.removeEventListener('storage',reconsider);
  }
  function geometryChanged(){
    if(geometryFrame)return;
    geometryFrame=root.requestAnimationFrame(()=>{geometryFrame=0;reconsider()});
  }
  function init(){
    hero=doc.getElementById('accueil');if(!hero)return;
    // Nothing is injected outside the approved dates or after the one-per-day display.
    if(Date.now()>=END)return;
    if(root.IntersectionObserver){observer=new root.IntersectionObserver(()=>reconsider(),{threshold:[0,.12,.25,.5]});observer.observe(hero)}
    root.addEventListener('scroll',geometryChanged,{passive:true});
    root.addEventListener('resize',geometryChanged,{passive:true});
    root.visualViewport?.addEventListener('resize',geometryChanged,{passive:true});
    root.visualViewport?.addEventListener('scroll',geometryChanged,{passive:true});
    root.addEventListener('hashchange',routeChanged);
    root.addEventListener('pageshow',reconsider);
    doc.addEventListener('visibilitychange',reconsider);
    root.addEventListener('storage',reconsider);
    root.setTimeout(reconsider,180);
  }
  if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',init,{once:true});else init();
})(typeof window==='undefined'?globalThis:window);
