/* Never request installation without an explicit user interaction. */
(()=>{
  const guide=document.getElementById('dn-install-guide');
  if(!guide)return;
  const install=document.getElementById('dn-install-native');
  const status=document.getElementById('dn-install-status');
  const entry=document.getElementById('dn-install-entry');
  const shortcuts=[...document.querySelectorAll('a[data-dn-install-link]')];
  const appMode=window.matchMedia('(display-mode: standalone)');
  const fullMode=window.matchMedia('(display-mode: fullscreen)');
  let deferred=null,installedThisPage=false;
  const standalone=()=>appMode.matches||fullMode.matches||navigator.standalone===true||installedThisPage;
  const update=()=>{guide.hidden=standalone();if(entry)entry.hidden=guide.hidden;for(const link of shortcuts)link.hidden=guide.hidden;install.hidden=guide.hidden||!deferred};
  const openGuide=()=>{if(!standalone())guide.open=true};
  shortcuts.forEach(link=>link.addEventListener('click',openGuide));
  window.addEventListener('hashchange',()=>{if(location.hash==='#dn-install-guide')openGuide()});
  if(location.hash==='#dn-install-guide')openGuide();
  const ua=navigator.userAgent||'';
  const platform=navigator.userAgentData?.platform||navigator.platform||'';
  if(/Android/i.test(ua)||/Android/i.test(platform))guide.dataset.platform='android';
  else if(/iPhone|iPad|iPod/i.test(ua)||(platform==='MacIntel'&&navigator.maxTouchPoints>1))guide.dataset.platform='ios';
  const other=document.getElementById('dn-other-platform');
  const currentPlatform=guide.dataset.platform;
  if(currentPlatform==='ios'||currentPlatform==='android'){
    const alternate=document.getElementById(currentPlatform==='ios'?'dn-install-android':'dn-install-ios');
    const name=currentPlatform==='ios'?'Android':'iPhone / iPad';
    const setAlternate=expanded=>{
      alternate.hidden=!expanded;
      other.setAttribute('aria-expanded',String(expanded));
      other.textContent=expanded?'Masquer les étapes '+name:'Voir aussi sur '+name;
      guide.classList.toggle('dn-show-both',expanded);
    };
    other.setAttribute('aria-controls',alternate.id);other.hidden=false;setAlternate(false);
    other.addEventListener('click',()=>setAlternate(other.getAttribute('aria-expanded')!=='true'));
  }
  window.addEventListener('beforeinstallprompt',event=>{
    if(standalone())return;
    if(typeof event.prompt!=='function')return;
    event.preventDefault();
    deferred=event;status.textContent='';update();
  });
  install.addEventListener('click',async()=>{
    if(!deferred||standalone())return;
    const invitation=deferred;
    deferred=null;install.disabled=true;
    try{
      const answer=await invitation.prompt();
      const choice=answer?.outcome?answer:await invitation.userChoice;
      status.textContent=installedThisPage?'':choice?.outcome==='accepted'
        ?'Installation acceptée. Retrouve Dragonnière sur ton appareil dès la fin de l’installation.'
        :'Installation non effectuée. Tu peux aussi suivre les étapes ci-dessous.';
    }catch{status.textContent='Le navigateur ne permet pas l’installation directe. Suis les étapes ci-dessous.'}
    finally{install.disabled=false;update()}
  });
  window.addEventListener('appinstalled',()=>{installedThisPage=true;deferred=null;guide.open=false;update()});
  for(const query of [appMode,fullMode]){
    if(query.addEventListener)query.addEventListener('change',update);
    else if(query.addListener)query.addListener(update);
  }
  window.addEventListener('pageshow',update);update();
})();
