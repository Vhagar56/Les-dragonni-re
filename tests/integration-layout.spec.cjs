const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
const roster=JSON.parse(fs.readFileSync('data/members.json','utf8'));
for(const [width,height] of [[320,844],[390,844],[430,932],[1440,960],[1920,900]]){
 test('Refonte intégrée — '+width+' px',async({page,context},info)=>{
  await context.route('**/*',r=>{
   const url=r.request().url();
   if(url==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:`export function createClient(url,key){if(url!=='http://127.0.0.1:8000'||key!=='test-key')throw Error('Configuration de recette invalide');return {from:table=>({select:()=>({order:()=>({limit:async()=>({data:await (await fetch(url+'/rest/v1/'+table)).json(),error:null})})})})}}`});
   return new URL(url).origin==='http://127.0.0.1:8000'?r.continue():r.abort();
  });
  await page.setViewportSize({width,height});
  await page.emulateMedia({reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8000/');
  await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
  await expect(page.locator('.hero-crest')).toBeVisible();
  expect(await page.locator('.hero').evaluate(e=>getComputedStyle(e).backgroundImage)).toContain('feu-givre-dragonniers.webp');
  const halo=await page.locator('.hero-crest').evaluate(e=>getComputedStyle(e).filter);
  expect(halo.match(/drop-shadow/g)?.length).toBe(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
  await expect(page.locator('#clan-audio-toggle')).toBeVisible();
  await page.screenshot({path:info.outputPath('accueil-'+width+'.png')});
  await expect(page.locator('#membres')).toBeHidden();
  await page.locator('#home-roster-link').click();
  await expect(page.locator('#membres')).toBeVisible();
  const first=page.locator('#members [data-player]').first();
  const name=await first.innerText();
  await page.locator('#search').fill(name);
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.locator('#playerDialog')).toBeVisible();
  await page.locator('#playerDialog form button').click();
  await expect(page.locator('#playerDialog')).toBeHidden();
  await page.locator('#search').fill('');
  await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
  await page.locator('#membres .roster-back a').click();
  await expect(page.locator('#membres')).toBeHidden();
  await page.locator('#cc-tab-rank').click();
  await expect(page.locator('#ranking')).toBeVisible();
  await expect(page.locator('#cc-tab-rank')).toHaveAttribute('aria-selected','true');
  await expect(page.locator('[aria-label="Filtrer la galerie"]')).toBeVisible();
  expect(errors).toEqual([]);
 });
}

// Recette d'inscription: même page et même SDK call-site que la version candidate,
// mais tous les appels externes bloqués et les réponses Auth simulées.
const signupSdk=`
export function createClient(url,key){
 if(url!=='http://127.0.0.1:8000'||key!=='test-key')throw Error('Configuration de recette invalide');
 const user=window.__recetteMember?{id:'membre-fictif'}:null;
 return {
  auth:{getUser:async()=>({data:{user}}),signUp:async payload=>{window.__recetteSignup=payload;return {data:{session:null},error:null}}},
  rpc:async name=>({data:name==='is_chat_member'&&!!user,error:null}),
  from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:[],error:null})};return q}
 };
}
`;
async function isolateSignup(context){
 await context.route('**/*',r=>{
  const url=r.request().url();
  if(url==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:signupSdk});
  if(new URL(url).origin!=='http://127.0.0.1:8000')return r.abort();
  if(new URL(url).pathname==='/chat-config.json')return r.fulfill({json:{url:'http://127.0.0.1:8000',publishableKey:'test-key'}});
  return r.continue();
 });
}
for(const [width,height] of [[320,844],[390,844],[430,932],[1440,960]]){
 test('Inscription refondue, formulaire et session — '+width+' px',async({page,context},info)=>{
  await isolateSignup(context);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width,height});
  await page.goto('http://127.0.0.1:8000/');
  if(await page.locator('#navToggle').isVisible())await page.locator('#navToggle').click();
  await page.locator('#siteNav a[href="./chat.html#inscription"]').click();
  await expect(page).toHaveURL('http://127.0.0.1:8000/chat.html#inscription');
  await expect(page.locator('html')).toHaveClass(/registration-mode/);
  await expect(page.locator('#signupForm')).toBeVisible();
  await expect(page.locator('#dragon-chat-toggle')).toBeHidden();
  await expect(page.locator('#loginForm')).toBeHidden();
  await expect(page.locator('.registration-aside')).toBeVisible();
  await expect(page.locator('.registration-visual')).toHaveCSS('background-image', /\/assets\/feu-givre-dragonniers\.webp/);
  await expect(page.locator('#signupForm button')).toBeEnabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await page.screenshot({path:info.outputPath('inscription-'+width+'.png'),fullPage:true});
  await page.locator('#signupNickname').fill('Dragon Test');
  await page.locator('#signupPlayerTag').fill('#2U02QL99C');
  await page.locator('#signupEmail').fill('dragon@example.test');
  await page.locator('#signupPassword').fill('FictifInscription123!');
  await page.locator('#signupForm button').click();
  await expect(page.locator('#signupStatus')).toContainText('Confirme ton adresse e-mail');
  const sent=await page.evaluate(()=>window.__recetteSignup);
  expect(sent).toMatchObject({email:'dragon@example.test',options:{emailRedirectTo:'http://127.0.0.1:8000/chat.html',data:{nickname:'Dragon Test',player_tag:'#2U02QL99C'}}});
  await page.locator('.registration-member-link a').click();
  await expect(page.locator('#loginForm')).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/registration-mode/);
  await page.goto('http://127.0.0.1:8000/');
  await page.locator('a.btn.secondary-cta[href="./chat.html#inscription"]').click();
  await expect(page).toHaveURL('http://127.0.0.1:8000/chat.html#inscription');
  await expect(page.locator('html')).toHaveClass(/registration-mode/);
  await expect(page.locator('#signupForm')).toBeVisible();
  expect(errors).toEqual([]);
 });
}
test('Inscription : une session membre existante retrouve son quartier général et le tchat flottant',async({page,context})=>{
 await isolateSignup(context);
 await page.addInitScript(()=>{window.__recetteMember=true});
 await page.goto('http://127.0.0.1:8000/chat.html#inscription');
 await expect(page.locator('#room')).toBeVisible();
 await expect(page.locator('#signupPanel')).toBeHidden();
 await expect(page.locator('html')).not.toHaveClass(/registration-mode/);
 await expect(page.locator('#member-dashboard')).toBeVisible();
 await expect(page.locator('#send')).toBeHidden();
 await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
 await page.locator('#dragon-chat-toggle').click();
 const chat=page.frameLocator('#dragon-chat-frame');
 await expect(chat.locator('#send')).toBeVisible();
 await expect(chat.locator('#member-dashboard')).toBeHidden();
 await expect(chat.locator('#dragon-chat-toggle')).toHaveCount(0);
 await page.locator('#dragon-chat-close').click();
 await expect(page.locator('#dragon-chat-panel')).toBeHidden();
});

// Régression du signalement utilisateur : le lien Espace membre ne doit pas revenir à l'accueil.
for(const [width,height] of [[320,844],[390,844],[430,932],[1440,960]]){
 test('Espace membre depuis le menu — '+width+' px',async({page,context})=>{
  await isolateSignup(context);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width,height});
  await page.goto('http://127.0.0.1:8000/');
  if(await page.locator('#navToggle').isVisible())await page.locator('#navToggle').click();
  await page.locator('#siteNav a[href="./chat.html"]').click();
  await expect(page).toHaveURL('http://127.0.0.1:8000/chat.html');
  await expect(page.locator('#loginForm')).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/registration-mode/);
  expect(errors).toEqual([]);
 });
}

// Vérifier le report du démarrage automatique lorsque le navigateur exige un geste.
// La politique de lecture est simulée ici seulement ; les parcours ci-dessus gardent le vrai MP3.
test('Navigation mobile : le menu ne déclenche pas la lecture automatique',async({page,context})=>{
 await isolateSignup(context);
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{
  const nativePlay=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(...args){
   if(this.id!=='clan-track')return nativePlay.apply(this,args);
   const count=Number(sessionStorage.getItem('recetteAudioAttempts')||0);
   sessionStorage.setItem('recetteAudioAttempts',String(count+1));
   return Promise.reject(new DOMException('Lecture automatique bloquée dans ce scénario','NotAllowedError'));
  };
 });
 await page.goto('http://127.0.0.1:8000/');
 const attempts=()=>page.evaluate(()=>Number(sessionStorage.getItem('recetteAudioAttempts')||0));
 await expect.poll(attempts).toBe(1);
 await page.locator('#navToggle').click();
 await expect(page.locator('#siteNav')).toBeVisible();
 expect(await attempts()).toBe(1);
 // Un geste de consultation de la même page reste éligible au démarrage.
 await page.locator('#siteNav a[href="#membres"]').click();
 await expect.poll(attempts).toBe(2);
 await page.locator('#navToggle').click();
 expect(await attempts()).toBe(2);
 await page.locator('#siteNav a[href="./chat.html"]').click();
 await expect(page).toHaveURL('http://127.0.0.1:8000/chat.html');
 await expect(page.locator('#loginForm')).toBeVisible();
 expect(await attempts()).toBe(2);
});

// Composition hivernale validée : préserver la présence du blason et le cadrage,
// masquer uniquement la pastille, sans débordement à la transition de breakpoint.
for (const [width,height] of [[320,568],[320,740],[390,844],[430,932],[650,900],[651,900],[1280,720],[1366,768],[1440,960]]) {
 test('Accueil hivernal : blason et pastille — '+width+' × '+height+' px', async ({page,context},info) => {
  await isolateSignup(context);
  await page.setViewportSize({width,height});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8000/');
  await expect(page.locator('body')).toHaveClass(/\bwinter\b/);
  const crest=page.locator('#accueil .hero-crest');
  await expect(page.locator('html')).toHaveClass(/\bseason-hiver\b/);
  await expect(page.locator('#accueil picture.hero-crest-picture source#winterCrest')).toHaveAttribute('media','all');
  await expect(crest).toBeVisible();
  await expect(page.locator('#accueil .winter-label')).toHaveCSS('visibility','hidden');
  await expect.poll(()=>crest.evaluate(e=>e.complete&&e.naturalWidth>0&&e.currentSrc.endsWith('/assets/blason-hiver.webp'))).toBeTruthy();
  const sceneHeight=width*.5628;
  const castleTop=Math.max(Math.min(520,Math.max(190,width*.32)),sceneHeight*.555);
  const expected=Math.min(300,Math.max(170,width*.24));
  const layout=await crest.evaluate(e=>{const r=e.getBoundingClientRect();const title=document.querySelector('#accueil h1').getBoundingClientRect();const hero=document.querySelector('#accueil');const style=getComputedStyle(hero),crestStyle=getComputedStyle(e),pictureStyle=getComputedStyle(e.parentElement);return {crestTop:r.top-hero.getBoundingClientRect().top,backgroundSize:style.backgroundSize,backgroundImage:style.backgroundImage,crestBg:crestStyle.backgroundColor,pictureBg:pictureStyle.backgroundColor,crestBorder:crestStyle.borderWidth,pictureBorder:pictureStyle.borderWidth,crestShadow:crestStyle.boxShadow,pictureShadow:pictureStyle.boxShadow,width:r.width,left:r.left,right:r.right,top:r.top,bottom:r.bottom,titleTop:title.top,titleBottom:title.bottom,viewportHeight:innerHeight,scrollY:window.scrollY,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth}});
  expect(Math.abs(layout.width-expected)).toBeLessThanOrEqual(1);
  // One undistorted full-width scene, and no rectangular plate behind the crest.
  // CSSOM differs by engine: 100% means 100% auto; Firefox can expose an
  // unused trailing auto. Validate the two painted layers and their used sizes.
  const layers=[];let depth=0,start=0;
  for(let i=0;i<layout.backgroundImage.length;i++){
   const ch=layout.backgroundImage[i];
   if(ch==='(')depth++;
   else if(ch===')')depth--;
   else if(ch===','&&depth===0){layers.push(layout.backgroundImage.slice(start,i).trim());start=i+1;}
  }
  layers.push(layout.backgroundImage.slice(start).trim());
  expect(layers[0]).toMatch(/^linear-gradient\(/);
  expect(layers[1]).toMatch(/^url\(.*\/feu-givre-dragonniers\.webp["']?\)$/);
  expect(layers.slice(2).every(layer=>layer==='none')).toBeTruthy();
  const sizes=layout.backgroundSize.split(',').map(s=>s.trim().replace(/\s+/g,' '));
  expect(sizes[0]).toBe('100% 100%');
  expect(sizes[1]==='100%'?'100% auto':sizes[1]).toBe('100% auto');
  expect(sizes.slice(2).every(size=>size==='auto'||size==='auto auto')).toBeTruthy();
  expect(layout.backgroundImage.match(/feu-givre-dragonniers\.webp/g)).toHaveLength(1);
  for(const bg of [layout.crestBg,layout.pictureBg])expect(['transparent','rgba(0, 0, 0, 0)']).toContain(bg);
  expect(layout.crestBorder).toBe('0px');
  expect(layout.pictureBorder).toBe('0px');
  expect(layout.crestShadow).toBe('none');
  expect(layout.pictureShadow).toBe('none');
  if(width>650)expect(Math.abs(layout.crestTop-castleTop)).toBeLessThanOrEqual(3);
  expect(layout.left).toBeGreaterThanOrEqual(0);
  expect(layout.right).toBeLessThanOrEqual(layout.viewport+1);
  expect(layout.bottom).toBeLessThanOrEqual(layout.titleTop+1);
  if(width>650)expect(layout.titleTop-layout.bottom).toBeLessThanOrEqual(26);
  expect(layout.scrollY).toBe(0);
  // The reference layout keeps the original large crest and the title below it.
  // Short desktop screens may scroll naturally; the title must never overlap the crest.
  if(width<=650||(width===1440&&height===960))expect(layout.titleBottom).toBeLessThanOrEqual(layout.viewportHeight-8);
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.viewport+1);
  await expect(page.locator('#clan-audio-toggle')).toBeVisible();
  await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
  await page.screenshot({path:info.outputPath('accueil-hiver-'+width+'x'+height+'.png')});
  await page.locator('#accueil h1').scrollIntoViewIfNeeded();
  await expect(page.locator('#accueil h1')).toBeInViewport({ratio:1});
  expect(errors).toEqual([]);
 });
}

test('Accueil hors saison : blason normal conservé',async({page,context})=>{
 await isolateSignup(context);
 await page.setViewportSize({width:390,height:844});
 await page.clock.setFixedTime(new Date('2027-01-08T12:00:00Z'));
 await page.goto('http://127.0.0.1:8000/');
 await expect(page.locator('body')).not.toHaveClass(/\bwinter\b/);
 await expect(page.locator('html')).not.toHaveClass(/\bseason-hiver\b/);
 await expect(page.locator('#accueil picture.hero-crest-picture source#winterCrest')).toHaveAttribute('media','not all');
 await expect.poll(()=>page.locator('#accueil .hero-crest').evaluate(e=>e.complete&&e.naturalWidth>0&&e.currentSrc.endsWith('/assets/dragon-crest.svg'))).toBeTruthy();
 expect(await page.locator('#accueil h1').evaluate(e=>{const r=e.getBoundingClientRect();return scrollY===0&&r.top>=0&&r.bottom<=innerHeight-8})).toBeTruthy();
});

// Finitions V27 : le parcours conserve chaque destination et l'accès au tchat.
for(const [width,height] of [[390,844],[1440,960]]){
 test('Accueil final : raccourcis utiles et tchat accessible — '+width+' px',async({page,context},info)=>{
  await isolateSignup(context);
  await page.setViewportSize({width,height});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('http://127.0.0.1:8000/');
  const blocks=await page.locator('main>section').evaluateAll(nodes=>nodes.slice(0,4).map(n=>n.id));
  expect(blocks).toEqual(['accueil','front-de-guerre','home-identity','home-quarter']);
  await expect(page.locator('#home-quarter .portal-tile')).toHaveCount(4);
  await expect(page.locator('#home-quarter [data-battle-metric]')).toHaveCount(2);
  const launcher=page.getByRole('button',{name:'Tchat du clan',exact:true});
  await expect(launcher).toBeVisible();
  const bounds=await launcher.boundingBox();
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  if(width<=650)expect(bounds.width).toBeLessThanOrEqual(100);
  await launcher.click();
  await expect(page.locator('#dragon-chat-panel')).toBeVisible();
  await page.locator('#dragon-chat-close').click();
  await expect(page.locator('#dragon-chat-panel')).toBeHidden();
  await page.locator('#home-quarter [data-battle-metric="netStars"]').click();
  await expect(page.locator('#cc-tab-rank')).toHaveAttribute('aria-selected','true');
  await expect(page.locator('#metric')).toHaveValue('netStars');
  await page.locator('#home-quarter [data-battle-metric="cwlStars"]').click();
  await expect(page.locator('#cc-tab-rank')).toHaveAttribute('aria-selected','true');
  await expect(page.locator('#metric')).toHaveValue('cwlStars');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await page.locator('#home-quarter').screenshot({path:info.outputPath('quartier-general-'+width+'.png')});
 });
}
test('Accueil : guerre active, horaire échu et remise mensuelle définitive restent distincts',async({page,context},info)=>{
 test.setTimeout(90000);
 await isolateSignup(context);
 await page.setViewportSize({width:390,height:844});
 const player=roster.members[0];
 const fixture={...structuredClone(roster),updatedAt:'2026-12-22T11:55:00Z',warUpdatedAt:'2026-12-22T11:55:00Z',warStatus:'available',monthlyHonors:{},
  currentWar:{state:'inWar',teamSize:10,attacksPerMember:2,startTime:'20261222T010000.000Z',endTime:'20261223T010000.000Z',
   clan:{name:'Dragonnière',stars:23,destructionPercentage:91,attacks:16},opponent:{name:'Adversaire fictif',stars:20,destructionPercentage:88,attacks:15}}};
 const fakeWars={'20261210T010000.000Z':{state:'warEnded',summary:{endTime:'20261211T010000.000Z'},attacks:Object.fromEntries([1,2,3,4].map(i=>[i,{tag:player.tag,name:player.name,stars:3,netStars:2,destruction:100}]))}};
 await page.route('**/api/clan-live/full',r=>r.fulfill({json:{updated_at:fixture.updatedAt,payload:{members:fixture,wars:fakeWars,progress:{}}}}));
 await page.route('**/api/clan-live/war',r=>r.fulfill({status:503}));
 await page.route('**/data/members.json*',r=>r.fulfill({json:fixture}));
 await page.route('**/data/wars.json*',r=>r.fulfill({json:fakeWars}));
 await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'));
 await page.goto('http://127.0.0.1:8000/');
 await expect(page.locator('#cc-war-title')).toHaveText('Front de guerre');
 const board=page.locator('#cc-war-panel'),status=page.locator('#cc-war-state');
 await expect(status).toHaveText('En live');
 await expect(board).toHaveAttribute('data-war-presentation','live');
 await expect(page.locator('#cc-war-note')).toHaveCount(0);
 await page.emulateMedia({reducedMotion:'no-preference'});
 expect(await status.evaluate(e=>getComputedStyle(e,'::before').animationName)).toBe('cc-live-pulse');
 await page.emulateMedia({reducedMotion:'reduce'});
 expect(await status.evaluate(e=>getComputedStyle(e,'::before').animationName)).toBe('none');
 for(const width of [320,390,1440]){
  await page.setViewportSize({width,height:844});
  const rect=await board.boundingBox();
  expect(rect.x).toBeGreaterThanOrEqual(-1);
  expect(rect.x+rect.width).toBeLessThanOrEqual(width+1);
  expect(await board.evaluate(e=>parseFloat(getComputedStyle(e).borderTopWidth))).toBeGreaterThan(0);
  expect(await board.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBeTruthy();
  const headerGeometry=await board.evaluate(e=>{
   const panel=e.getBoundingClientRect(),title=e.querySelector('h2').getBoundingClientRect(),badge=e.querySelector('.cc-state').getBoundingClientRect();
   return {centerDelta:Math.abs(panel.x+panel.width/2-title.x-title.width/2),overlap:title.left<badge.right&&title.right>badge.left&&title.top<badge.bottom&&title.bottom>badge.top,stacked:badge.top>=title.bottom};
  });
  expect(headerGeometry.centerDelta).toBeLessThan(2);
  expect(headerGeometry.overlap).toBeFalsy();
  expect(headerGeometry.stacked).toBe(width<=440);
  await board.screenshot({path:info.outputPath('tableau-guerre-live-'+width+'.png')});
 }
 await page.setViewportSize({width:390,height:844});
 await expect(page.locator('#cc-war-other .cc-clan-name')).toHaveText('Adversaire fictif');
 await expect(page.locator('#cc-spot-name')).toHaveText('En attente de la première élection');
 await expect(page.locator('.cc-crown-card')).toHaveAttribute('data-honor-state','waiting');
 fixture.currentWar.state='preparation';fixture.currentWar.startTime='20261223T010000.000Z';
 await page.reload();
 await expect(status).toHaveText('À venir');
 await expect(page.locator('#cc-war-title')).toHaveText('Front de guerre');
 await expect(board).toHaveAttribute('data-war-presentation','upcoming');
 expect(await status.evaluate(e=>getComputedStyle(e,'::before').content)).toBe('none');
 await board.screenshot({path:info.outputPath('tableau-guerre-a-venir-390.png')});
 fixture.currentWar.state='inWar';fixture.currentWar.startTime='20261222T010000.000Z';
 await page.clock.setFixedTime(new Date('2026-12-22T13:00:00Z'));
 await page.reload();
 await expect(status).toHaveText('À confirmer');
 await expect(board).toHaveAttribute('data-war-presentation','unconfirmed');
 await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'));
 await page.reload();
 await expect(status).toHaveText('En live');
 await page.locator('.cc-crown-card').click();
 await expect(page.locator('#cc-month-status')).toContainText('Classement provisoire');
 await expect(page.locator('#cc-month-rows')).toContainText(player.name);
 // Les anciennes attaques existent mais ne sont pas attribuées à un mois tant que la fin n'est pas confirmée.
 const savedEnd=fakeWars['20261210T010000.000Z'].summary.endTime;
 delete fakeWars['20261210T010000.000Z'].summary.endTime;
 await page.reload();
 await expect(page.locator('#cc-month-podium')).toContainText('Aucune guerre terminée avec une date de fin confirmée');
 await expect(page.locator('#cc-month-note')).toContainText('4 attaque(s) archivée(s) dans 1 guerre(s) sans date de fin confirmée');
 fakeWars['20261210T010000.000Z'].summary.endTime=savedEnd;
 await page.goto('http://127.0.0.1:8000/');
 fixture.currentWar.endTime='20261222T110000.000Z';
 await page.reload();
 await expect(page.locator('#cc-war-title')).toHaveText('Front de guerre');
 await expect(page.locator('#cc-war-state')).toHaveText('Résultat à confirmer');
 await expect(page.locator('#cc-war-other .cc-score')).toContainText('20');
 await expect(page.locator('#cc-war-panel')).toHaveAttribute('data-war-confirmation','pending');
 await expect(board).toHaveAttribute('data-war-presentation','pending');
 expect(await status.evaluate(e=>getComputedStyle(e,'::before').animationName)).toBe('none');
 fixture.updatedAt='2027-01-02T11:00:00Z';
 fixture.currentWar.state='warEnded';
 fixture.monthlyHonors={'2026-12':{month:'2026-12',status:'awarded',finalizedAt:'2027-01-01T19:00:00Z',wars:1,partialWars:0,officialWars:1,rows:[{tag:player.tag,name:player.name,rank:1,score:100,netStars:8,triples:4,attacks:4,destruction:400}]}};
 await page.clock.setFixedTime(new Date('2027-01-02T12:00:00Z'));
 await page.reload();
 await expect(page.locator('#cc-war-state')).toHaveText('Victoire');
 await expect(page.locator('#cc-war-title')).toHaveText('Front de guerre');
 await expect(page.locator('#cc-spot-score')).toContainText('définitif');
 await expect(page.locator('#cc-spot-name')).toHaveText(player.name);
 await expect(page.locator('.cc-crown-card')).toHaveAttribute('data-honor-state','final');
 // Un mois suivant sans titre ne remplace jamais le dernier champion élu.
 fixture.updatedAt='2027-02-02T11:00:00Z';
 fixture.monthlyHonors['2027-01']={month:'2027-01',status:'unawarded',finalizedAt:'2027-02-01T19:00:00Z',rows:[]};
 await page.clock.setFixedTime(new Date('2027-02-02T12:00:00Z'));
 await page.reload();
 await expect(page.locator('#cc-spot-name')).toHaveText(player.name);
 await expect(page.locator('.cc-crown-card')).toHaveAttribute('data-honor-month','2026-12');
 const nextPlayer=roster.members[1];
 fixture.updatedAt='2027-03-02T11:00:00Z';
 fixture.monthlyHonors['2027-02']={...fixture.monthlyHonors['2026-12'],month:'2027-02',finalizedAt:'2027-03-01T19:00:00Z',rows:[{...fixture.monthlyHonors['2026-12'].rows[0],tag:nextPlayer.tag,name:nextPlayer.name}]};
 await page.clock.setFixedTime(new Date('2027-03-02T12:00:00Z'));
 await page.reload();
 await expect(page.locator('#cc-spot-name')).toHaveText(nextPlayer.name);
 await expect(page.locator('.cc-crown-card')).toHaveAttribute('data-honor-month','2027-02');
});

for(const [width,height] of [[320,740],[390,844],[1440,960]]){
 test('Effectif intégré au quartier général, rubrique guerriers et retour — '+width+' px',async({page,context},info)=>{
  await isolateSignup(context);
  await page.setViewportSize({width,height});
  await page.emulateMedia({reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8000/#accueil');
  await expect(page.locator('#home-quarter #home-roster-link #home-roster-count')).toHaveText(roster.members.length+' guerriers');
  await expect(page.locator('main>section#apercu-effectif')).toHaveCount(0);
  await expect(page.locator('#home-quarter #apercu-effectif')).toBeVisible();
  await expect(page.locator('#home-quarter .portal-tile')).toHaveCount(4);
  const leader=roster.members.find(m=>m.role==='leader'&&m.name);
  await expect(page.locator('#recrutement #home-roster-leader')).toHaveText(leader?'Chef : '+leader.name:'Chef : —');
  await expect(page.locator('#footer-clan-leader')).toHaveText(leader?'Chef : '+leader.name:'Chef : —');
  await page.locator('#home-quarter').screenshot({path:info.outputPath('quartier-general-effectif-'+width+'.png')});
  await expect(page.locator('#membres')).toBeHidden();
  await expect(page.locator('#recrutement')).toBeVisible();
  expect(await page.locator('#home-roster-link').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBeTruthy();
  expect(await page.locator('#home-roster-count').evaluate(e=>getComputedStyle(e).fontSize===getComputedStyle(e.parentElement).fontSize)).toBeTruthy();
  expect(await page.locator('#home-roster-link').evaluate(e=>e.clientHeight)).toBeLessThan(140);
  await page.locator('#home-roster-link').click();
  await expect(page).toHaveURL(/#membres$/);
  await expect(page.locator('#membres')).toBeVisible();
  await expect(page.locator('#accueil')).toBeHidden();
  await expect(page.locator('#recrutement')).toBeHidden();
  await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
  await expect(page.locator('#siteNav a[href="#membres"]')).toHaveAttribute('aria-current','page');
  await page.locator('#search').fill('aucun-joueur-ne-possede-ce-pseudo');
  await expect(page.locator('#members [data-player]')).toHaveCount(0);
  await page.locator('#search').fill('');
  await page.locator('#members [data-player]').first().click();
  await expect(page.locator('#playerDialog')).toBeVisible();
  await page.locator('#playerDialog form button').click();
  await page.locator('#membres .roster-back a').click();
  await expect(page).toHaveURL(/#home-quarter$/);
  await expect(page.locator('#membres')).toBeHidden();
  await expect(page.locator('#accueil')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#membres')).toBeVisible();
  if(width<=700)await page.locator('#navToggle').click();
  await page.locator('#siteNav a[href="#classement"]').click();
  await expect(page.locator('#classement')).toBeVisible();
  await expect(page.locator('#membres')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#membres')).toBeVisible();
  await page.reload();
  await expect(page.locator('#membres')).toBeVisible();
  await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  expect(errors).toEqual([]);
 });
}


test('Quartier général : effectif et chef actualisés automatiquement, sans données inventées',async({page,context})=>{
 test.setTimeout(60000);
 await isolateSignup(context);
 await page.setViewportSize({width:390,height:844});
 const fixture=structuredClone(roster);
 const initialLeader=fixture.members.find(m=>m.role==='leader'&&m.name);
 const nextLeader=fixture.members.find(m=>m.role!=='leader'&&m.name);
 const removed=fixture.members.find(m=>m!==nextLeader&&m!==initialLeader);
 let unavailable=false;
 await page.route('**/data/members.json*',r=>unavailable?r.fulfill({status:503,body:'Indisponible en recette'}):r.fulfill({json:fixture}));
 await page.clock.install({time:new Date(fixture.updatedAt)});
 await page.goto('http://127.0.0.1:8000/#home-quarter');
 const count=page.locator('#home-roster-count'),leader=page.locator('#home-roster-leader');
 await expect(count).toHaveText(fixture.members.length+' guerriers');
 await expect(leader).toHaveText(initialLeader?'Chef : '+initialLeader.name:'Chef : —');
 if(initialLeader)initialLeader.role='member';
 nextLeader.role='leader';
 fixture.members=fixture.members.filter(m=>m!==removed);
 fixture.clan.members=fixture.members.length;
 await page.clock.fastForward(300001);
 await expect(count).toHaveText(fixture.members.length+' guerriers');
 await expect(leader).toHaveText('Chef : '+nextLeader.name);
 await expect(page.locator('#footer-clan-leader')).toHaveText('Chef : '+nextLeader.name);
 unavailable=true;
 await page.clock.fastForward(300001);
 await expect(count).toHaveText('Effectif indisponible');
 await expect(leader).toHaveText('Chef : —');
 unavailable=false;
 await page.clock.fastForward(300001);
 await expect(count).toHaveText(fixture.members.length+' guerriers');
 await expect(leader).toHaveText('Chef : '+nextLeader.name);
});

test('V28 — accès direct et rechargement de la rubrique en lecture audio bloquée',async({page,context})=>{
 await isolateSignup(context);
 await page.setViewportSize({width:390,height:844});
 // Un navigateur peut refuser la lecture automatique. Le routage doit rester indépendant.
 await page.addInitScript(()=>{
  const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(...args){
   if(this.id==='clan-track')return Promise.reject(new DOMException('Lecture bloquée en recette','NotAllowedError'));
   return play.apply(this,args);
  };
  window.__recetteDocument=crypto.randomUUID();
 });
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8000/#membres');
 await expect(page.locator('#membres')).toBeVisible();
 await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
 const oldDocument=await page.evaluate(()=>window.__recetteDocument);
 // Vérifier le rechargement réseau et le remplacement réel du document.
 // Firefox peut classer page.reload() comme "navigate" dans Navigation Timing.
 const response=await page.reload();
 expect(response).not.toBeNull();
 expect(response.request().isNavigationRequest()).toBe(true);
 expect(response.request().frame()).toBe(page.mainFrame());
 expect(response.ok()||response.status()===304).toBe(true);
 const newDocument=await page.evaluate(()=>window.__recetteDocument);
 expect(newDocument).toEqual(expect.any(String));
 expect(newDocument).not.toBe(oldDocument);
 await expect(page).toHaveURL(/#membres$/);
 await expect(page.locator('#membres')).toBeVisible();
 await expect(page.locator('#accueil')).toBeHidden();
 await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
 await page.locator('#membres .roster-back a').click();
 await expect(page.locator('#accueil')).toBeVisible();
 expect(errors).toEqual([]);
});

test('V28 — rechargement avec lecture musicale réelle en cours',async({page,context})=>{
 await isolateSignup(context);
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{window.__recetteDocument=crypto.randomUUID()});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8000/#membres');
 const audio=page.locator('#clan-track'),toggle=page.locator('#clan-audio-toggle');
 await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
 if(await audio.evaluate(a=>a.paused))await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await expect.poll(()=>audio.evaluate(a=>a.currentTime),{timeout:15000}).toBeGreaterThan(0);
 const oldDocument=await page.evaluate(()=>window.__recetteDocument);
 // Vérifier le rechargement réseau et le remplacement réel du document.
 // Firefox peut classer page.reload() comme "navigate" dans Navigation Timing.
 const response=await page.reload();
 expect(response).not.toBeNull();
 expect(response.request().isNavigationRequest()).toBe(true);
 expect(response.request().frame()).toBe(page.mainFrame());
 expect(response.ok()||response.status()===304).toBe(true);
 const newDocument=await page.evaluate(()=>window.__recetteDocument);
 expect(newDocument).toEqual(expect.any(String));
 expect(newDocument).not.toBe(oldDocument);
 await expect(page).toHaveURL(/#membres$/);
 await expect(page.locator('#membres')).toBeVisible();
 await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
 expect(errors).toEqual([]);
});

async function verifyActualAudioReload(page){
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{window.__recetteDocument=crypto.randomUUID()});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8000/#membres');
 const audio=page.locator('#clan-track'),toggle=page.locator('#clan-audio-toggle');
 await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
 if(await audio.evaluate(a=>a.paused))await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await expect.poll(()=>audio.evaluate(a=>a.currentTime),{timeout:15000}).toBeGreaterThan(0);
 const oldDocument=await page.evaluate(()=>window.__recetteDocument);
 const response=await page.reload({timeout:30000});
 expect(response).not.toBeNull();
 expect(response.request().isNavigationRequest()).toBe(true);
 expect(response.request().frame()).toBe(page.mainFrame());
 expect(response.ok()||response.status()===304).toBe(true);
 const newDocument=await page.evaluate(()=>window.__recetteDocument);
 expect(newDocument).toEqual(expect.any(String));
 expect(newDocument).not.toBe(oldDocument);
 await expect(page).toHaveURL(/#membres$/);
 await expect(page.locator('#membres')).toBeVisible();
 await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
 expect(errors).toEqual([]);
}

// Conserver le serveur HTTP local et le MP3 réels ; aucun routage de requête
// Playwright. Le proxy non disponible bloque les accès externes ; le serveur
// de recette localhost est explicitement exclu du proxy.
test.describe('V28 — réseau local sans interception Playwright',()=>{
 test.use({proxy:{server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost'}});
 test('lecture réelle et rechargement complet',async({page,request})=>{
  test.setTimeout(65000);
  const c=await request.get('http://127.0.0.1:8000/chat-config.json');
  expect(c.ok()).toBe(true);
  expect(await c.json()).toEqual({url:'http://127.0.0.1:8000',publishableKey:'test-key'});
  await verifyActualAudioReload(page);
 });
});

test('V28 — lecture réelle, rechargement et interception des seules ressources externes',async({page,context,request})=>{
 test.setTimeout(65000);
 const c=await request.get('http://127.0.0.1:8000/chat-config.json');
 expect(c.ok()).toBe(true);
 expect(await c.json()).toEqual({url:'http://127.0.0.1:8000',publishableKey:'test-key'});
 // Les requêtes document, musique, JSON et configuration à localhost passent
 // directement par le serveur ; le CDN Supabase reste simulé.
 await context.route(url=>url.origin!=='http://127.0.0.1:8000',r=>{
  if(r.request().url()==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:signupSdk});
  return r.abort();
 });
 await verifyActualAudioReload(page);
});

test('V28 — cycle de vie du lecteur et retour depuis le cache de navigation',async({page,context})=>{
 await isolateSignup(context);
 await page.addInitScript(()=>{
  // Simulation ciblée du média : les scénarios réels ci-dessus contrôlent le
  // décodage, l'avancement et le rechargement sans aucune simulation du lecteur.
  let playing=false;
  const proto=HTMLMediaElement.prototype,paused=Object.getOwnPropertyDescriptor(proto,'paused');
  const nativePlay=proto.play,nativePause=proto.pause,nativeLoad=proto.load;
  Object.defineProperty(proto,'paused',{configurable:true,get(){return this.id==='clan-track'?!playing:paused.get.call(this)}});
  proto.play=function(...args){
   if(this.id!=='clan-track')return nativePlay.apply(this,args);
   playing=true;this.dispatchEvent(new Event('play'));return Promise.resolve();
  };
  proto.pause=function(...args){
   if(this.id!=='clan-track')return nativePause.apply(this,args);
   playing=false;this.dispatchEvent(new Event('pause'));
  };
  proto.load=function(...args){
   if(this.id!=='clan-track')return nativeLoad.apply(this,args);
   playing=false;
  };
 });
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8000/#accueil');
 const audio=page.locator('#clan-track'),toggle=page.locator('#clan-audio-toggle');
 const source=await audio.getAttribute('src');expect(source).toBe('./assets/the-descent.mp3');
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await page.locator('#home-roster-link').click();
 await expect(audio).toHaveAttribute('src',source);
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload')));
 expect(await audio.getAttribute('src')).toBeNull();
 await expect(toggle).toHaveAttribute('aria-pressed','false');
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
 await expect(audio).toHaveAttribute('src',source);
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed','false');
 await page.evaluate(()=>{
  window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
  window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
 });
 await expect(toggle).toHaveAttribute('aria-pressed','false');
 expect(errors).toEqual([]);
});

test('Synchronisation rapide : guerre chaque 5 min, effectif après nouveau relevé, panne et reprise',async({page,context})=>{
 test.setTimeout(90000);
 const t0=Date.parse('2026-12-23T09:00:00Z');
 let now=t0,offline=false,fullCalls=0;
 const iso=()=>new Date(now).toISOString();
 const makeWar=stars=>({state:'inWar',startTime:'20261223T080000.000Z',endTime:'20261224T080000.000Z',
  clan:{name:'Dragonnière',stars,attacks:stars/3,destructionPercentage:3.33},opponent:{name:'Adversaire fictif',stars:0,attacks:0,destructionPercentage:0}});
 const makeFull=()=>({members:{...structuredClone(roster),updatedAt:iso(),warUpdatedAt:iso(),warStatus:'available',currentWar:makeWar(3)},wars:{},progress:{}});
 let full=makeFull(),war={fullUpdatedAt:iso(),checkedAt:iso(),warUpdatedAt:iso(),warStatus:'available',currentWar:makeWar(3),delta:{}};
 const cors={'access-control-allow-origin':'*','access-control-allow-headers':'apikey,accept','access-control-allow-methods':'GET,OPTIONS'};
 await context.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.pathname==='/chat-config.json')return r.fulfill({json:{url:'https://inspbckspdpgcjgatqls.supabase.co',publishableKey:'test-only-publishable'}});
  if(u.pathname==='/api/clan-live/full'||u.pathname==='/api/clan-live/war'){
   if(offline)return r.fulfill({status:503,body:'Panne simulée'});
   if(u.pathname.endsWith('/full')){fullCalls++;return r.fulfill({json:{updated_at:full.members.updatedAt,payload:full}})}
   return r.fulfill({json:{updated_at:war.checkedAt,payload:war}});
  }
  if(u.origin==='https://inspbckspdpgcjgatqls.supabase.co'&&u.pathname==='/rest/v1/clan_public_live'){
   if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
   if(offline)return r.fulfill({status:503,headers:cors,body:'Panne simulée'});
   if(u.searchParams.get('select')==='full'){fullCalls++;return r.fulfill({headers:cors,json:[{full}]})}
   return r.fulfill({headers:cors,json:[{war}]});
  }
  if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:'export function createClient(){return {from:()=>({select:()=>({order:()=>({limit:async()=>({data:[],error:null})})})})}}'});
  return u.origin==='http://127.0.0.1:8000'?r.continue():r.abort();
 });
 await page.clock.install({time:new Date(t0)});
 await page.setViewportSize({width:390,height:844});await page.goto('http://127.0.0.1:8000/');
 await expect(page.locator('#cc-war-state')).toHaveText('En live');
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('3 ★');
 await expect(page.locator('#home-roster-count')).toHaveText(roster.members.length+' guerriers');
 expect(fullCalls).toBe(1);
 now+=300001;war={...war,checkedAt:iso(),warUpdatedAt:iso(),currentWar:makeWar(6)};
 await page.clock.fastForward(300001);
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('6 ★');expect(fullCalls).toBe(1);
 now+=300001;full=makeFull();full.members.members.pop();full.members.clan.members=full.members.members.length;
 war={...war,fullUpdatedAt:iso(),checkedAt:iso(),warUpdatedAt:iso(),currentWar:makeWar(9)};
 await page.clock.fastForward(300001);
 await expect(page.locator('#home-roster-count')).toHaveText(full.members.members.length+' guerriers');
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('9 ★');expect(fullCalls).toBe(2);
 offline=true;now+=300001;await page.clock.fastForward(300001);
 await expect(page.locator('#cc-war-state')).not.toHaveText('En live');
 await expect(page.locator('#home-roster-count')).toHaveText(full.members.members.length+' guerriers');
 offline=false;now+=300001;war={...war,checkedAt:iso(),warUpdatedAt:iso(),currentWar:makeWar(12)};
 await page.clock.fastForward(300001);
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('12 ★');
 await expect(page.locator('#cc-war-state')).toHaveText('En live');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
});
