import { chromium, firefox, webkit } from 'playwright';
import fs from 'node:fs';

const engines = { chromium, firefox, webkit };
const engine = process.env.BROWSER || 'chromium';
const browserType = engines[engine];
if (!browserType) throw new Error(`Unsupported BROWSER: ${engine}`);

const browser = await browserType.launch({ headless: true });
// Never let an engine hang silently until the CI job's multi-hour limit.
let stage = 'initialization';
const watchdog = setTimeout(() => { console.error(`${engine}: smoke timed out in stage: ${stage}`); process.exit(1); }, 180000);
watchdog.unref();
const markStage = name => { stage = name; console.log(`${engine}: ${name}`); };
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1 });
  const readyByFrame = new Map();
  let failConfig = false;
  let memberMode = false;
  // Service double lives in Node, outside any document or iframe. A real page
  // reload must read from this fixture again; no browser storage or live backend.
  const mockRows = [{id:1,author_id:'other',body:'Bonjour clan',created_at:'2026-12-15T00:00:00Z'}];
  let mockReads = 0;
  let mockWrites = 0;
  await page.exposeFunction('readSmokeMessages', () => {
    mockReads++;
    return [...mockRows].reverse();
  });
  await page.exposeFunction('writeSmokeMessage', body => {
    mockWrites++;
    mockRows.push({id:mockRows.length+1,author_id:'member',body,created_at:new Date().toISOString()});
  });
  // Block external service requests, keeping the existing public font loading.
  // Specific Supabase module/config stubs below take precedence; no real backend.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === 'http://127.0.0.1:4173' || ['https://fonts.googleapis.com','https://fonts.gstatic.com'].includes(url.origin)
      ? route.continue() : route.abort('blockedbyclient');
  });
  await page.exposeFunction('recordChatReady', frameId => readyByFrame.set(frameId, (readyByFrame.get(frameId) || 0) + 1));
  await page.addInitScript(() => {
    window.__chatLayoutShifts = [];
    // Preserve raw frame-by-frame geometry from the first animation frame
    // of each widget navigation, including the hidden/pre-ready phase.
    if (new URLSearchParams(location.search).get('widget') === '1' && self !== top && window.frameElement?.id === 'dragon-chat-frame') {
      window.__chatFrameTrace = [];
      let postReady = 0;
      const selectors = ['main', '#status', '#login', '#widgetLogin', '#room', '#messages', '#send'];
      function capture() {
        const ready = document.documentElement?.classList.contains('chat-ready') === true;
        const rects = Object.fromEntries(selectors.map(selector => {
          const el = document.querySelector(selector);
          if (!el || !el.getClientRects().length) return [selector, null];
          const r = el.getBoundingClientRect();
          return [selector, {
            rect: [r.x,r.y,r.width,r.height].map(n => Math.round(n*10)/10),
            visible: getComputedStyle(el).visibility === 'visible'
          }];
        }));
        window.__chatFrameTrace.push({ ms: performance.now(), ready, rects });
        if (ready) postReady++;
        if (postReady < 40 && window.__chatFrameTrace.length < 2400) requestAnimationFrame(capture);
      }
      requestAnimationFrame(capture);
    }
    if ('PerformanceObserver' in window) {
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.__chatLayoutShifts.push({
              value: entry.value, startTime: entry.startTime,
              sources: (entry.sources || []).map(source => ({
                node: source.node ? (source.node.id ? '#' + source.node.id : source.node.nodeName) : null,
                previous: source.previousRect ? [source.previousRect.x,source.previousRect.y,source.previousRect.width,source.previousRect.height] : null,
                current: source.currentRect ? [source.currentRect.x,source.currentRect.y,source.currentRect.width,source.currentRect.height] : null
              }))
            });
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch {}
    }
  });

  // Deterministic Supabase stub: no credentials or live database are used.
  await page.route('**/chat-config.json', route => failConfig
    ? route.abort('failed')
    : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://chat-smoke.invalid', publishableKey: 'test-key' }) }));
  await page.route('**/@supabase/supabase-js@*/+esm', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: memberMode ? `export function createClient(){let receive;return {auth:{getUser:async()=>({data:{user:{id:'member'}},error:null}),onAuthStateChange:()=>({})},rpc:async name=>({data:name==='is_chat_member',error:null}),channel:()=>({on:(event,filter,cb)=>{receive=cb;return {subscribe:cb=>{cb('SUBSCRIBED');return {}}}}}),removeChannel:async()=>{},from:table=>({select:()=>table==='chat_messages'?{order:()=>({limit:async()=>({data:await window.readSmokeMessages(),error:null})})}:Promise.resolve({data:[],error:null}),insert:async ({body})=>{await window.writeSmokeMessage(body);return {error:null}}})}}` : `export function createClient(){return {auth:{getUser:async()=>({data:{user:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}}`
  }));

  await page.goto('http://127.0.0.1:4173/');
  await page.evaluate(() => {
    window.__chatFrameIds = new Map();
    window.addEventListener('message', event => {
      const id = window.__chatFrameIds.get(event.source);
      if (event.origin === location.origin && id && event.data === 'dragon-chat-ready') window.recordChatReady(id);
    });
  });
  const addFrame = async id => page.evaluate(id => {
    const frame = document.createElement('iframe');
    frame.id = id;
    frame.style.cssText = 'width:360px;height:680px;border:0';
    document.body.append(frame);
    window.__chatFrameIds.set(frame.contentWindow, id);
    frame.src = '/chat.html?widget=1';
  }, id);

  // Geometry sampled from a visible widget must actually be on screen.
  // WebKit throttles animation frames in offscreen iframes, especially
  // immediately after a document reload. Scroll the test-only frames into
  // the viewport before recording real animation frames; retain all counts.
  const showTestFrame = async id => {
    const frame = page.locator('#' + id);
    await frame.scrollIntoViewIfNeeded({ timeout: 10000 });
    const inView = await frame.evaluate(el => {
      const r = el.getBoundingClientRect();
      return Math.min(r.bottom, innerHeight) > Math.max(r.top, 0) &&
             Math.min(r.right, innerWidth) > Math.max(r.left, 0);
    });
    if (!inView) throw new Error('Test iframe not in viewport: ' + id);
  };

  // Visitor, no session: ready must be announced exactly once.
  markStage('visitor handshake and responsive geometry');
  await addFrame('chat-visitor');
  const visitor = page.frameLocator('#chat-visitor');
  await visitor.locator('#widgetLogin').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(300);
  if (readyByFrame.get('chat-visitor') !== 1) throw new Error(`Visitor ready count: ${readyByFrame.get('chat-visitor') || 0}`);
  if (!(await visitor.locator('#login').isVisible())) throw new Error('Visitor login panel is not visible');
  if ((await visitor.locator('#messages').getAttribute('aria-live')) !== 'polite') throw new Error('Message feed is missing polite live announcements');

  // Capture the visitor panel at matching mobile and desktop widths.
  for (const width of [320, 960]) {
    const frame = page.locator('#chat-visitor');
    await page.setViewportSize({ width: width === 320 ? 390 : 1280, height: 900 });
    await frame.evaluate((el, width) => { el.style.width = width + 'px'; }, width);
    const metrics = await visitor.locator('body').evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    if (metrics.content > metrics.viewport + 1) throw new Error('Visitor horizontal overflow at ' + width + 'px: ' + JSON.stringify(metrics));
    fs.mkdirSync('artifacts', { recursive: true });
    fs.writeFileSync(`artifacts/chat-v9-${engine}-visitor-${width}-metrics.json`, JSON.stringify(metrics, null, 2));
    await frame.screenshot({path: `artifacts/chat-v9-${engine}-visitor-${width}.png`});
  }
  await page.setViewportSize({ width: 390, height: 760 });
  await page.locator('#chat-visitor').evaluate(el => { el.style.width = '360px'; });
  await visitor.locator('#widgetLogin').waitFor({ state: 'visible' });

  await showTestFrame('chat-visitor');
  markStage('visible visitor animation frame geometry');
  // Record frame-by-frame geometry after the ready signal; no post-ready movement expected.
  const geometry = await page.frameLocator('#chat-visitor').locator('body').evaluate(async () => {
    const selectors = ['main', '#status', '#login', '#widgetLogin'];
    const frames = [];
    for (let i = 0; i < 12; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      frames.push(Object.fromEntries(selectors.map(selector => {
        const element = document.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return [selector, [rect.x, rect.y, rect.width, rect.height].map(value => Math.round(value * 10) / 10)];
      })));
    }
    const movement = {};
    for (const selector of selectors) {
      const values = frames.map(frame => frame[selector]);
      movement[selector] = Math.max(...values.map(value => Math.max(...value.map((n, i) => Math.abs(n - values[0][i])))));
    }
    return { movement, layoutShifts: window.__chatLayoutShifts || [] };
  });
  if (Object.values(geometry.movement).some(value => value > 1)) throw new Error(`Post-ready geometry moved: ${JSON.stringify(geometry.movement)}`);
  fs.mkdirSync('artifacts', { recursive: true });
  markStage('visitor full-page screenshot');
  await page.screenshot({ path: `artifacts/chat-v9-${engine}-visitor.png`, fullPage: true });

  // Preserve cold visitor geometry for comparison with the reload evidence.
  fs.writeFileSync(`artifacts/chat-v9-${engine}-cold-geometry.json`, JSON.stringify({
    frames: 12, ...geometry
  }, null, 2));

  // Reload the actual parent document and repeat the visitor handshake.
  markStage('visitor page reload');
  readyByFrame.clear();
  await page.reload();
  await page.evaluate(() => {
    window.__chatFrameIds = new Map();
    window.addEventListener('message', event => {
      const id = window.__chatFrameIds.get(event.source);
      if (event.origin === location.origin && id && event.data === 'dragon-chat-ready') window.recordChatReady(id);
    });
  });
  await addFrame('chat-reloaded');
  await page.frameLocator('#chat-reloaded').locator('#widgetLogin').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(300);
  if (readyByFrame.get('chat-reloaded') !== 1) throw new Error('Reload handshake failed');
  await showTestFrame('chat-reloaded');
  markStage('visible reloaded visitor animation frame geometry');
  // Measure the reloaded frame independently, not just its ready handshake.
  const reloadMovement = await page.frameLocator('#chat-reloaded').locator('body').evaluate(async () => {
    const selectors = ['main', '#status', '#login', '#widgetLogin'];
    const read = () => selectors.map(s => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    }).flat();
    const baseline = read();
    let max = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      max = Math.max(max, ...read().map((v, j) => Math.abs(v - baseline[j])));
    }
    return max;
  });
  fs.writeFileSync(`artifacts/chat-v9-${engine}-reload-geometry.json`, JSON.stringify({ frames: 30, reloadMovement }, null, 2));
  console.log(`${engine}: reload post-ready movement=${reloadMovement} px`);
  if (reloadMovement > 1) throw new Error(`Reload geometry regression: ${reloadMovement} px`);
  await page.locator('#chat-reloaded').screenshot({ path: `artifacts/chat-v9-${engine}-reload.png` });

  // Test the actual homepage launcher after reload.
  markStage('real launcher cold open and reopen');
  await page.reload();
  const toggle = page.locator('#dragon-chat-toggle');
  const panel = page.locator('#dragon-chat-panel');
  const close = page.locator('#dragon-chat-close');
  await toggle.waitFor({ state: 'visible' });
  await page.evaluate(() => {
    window.__launcherFrames = [];
    const panel = document.querySelector('#dragon-chat-panel');
    let start = null;
    document.querySelector('#dragon-chat-toggle').addEventListener('click', () => { start = performance.now(); }, { capture: true, once: true });
    function sample(now) {
      if (start !== null && !panel.hidden) {
        const r = panel.getBoundingClientRect();
        window.__launcherFrames.push({ t: performance.now()-start, rect: [r.x,r.y,r.width,r.height], ready: document.querySelector('#dragon-chat-frame').classList.contains('chat-ready') });
      }
      // Keep sampling through the full login wait (15s) plus ready-frame wait (20s).
      if (start === null || now-start < 40000) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await toggle.click();
  await page.frameLocator('#dragon-chat-frame').locator('#widgetLogin').waitFor({ state: 'visible', timeout: 15000 });
  // Wait for actual post-ready animation frames, not a fixed wall-clock delay.
  await page.waitForFunction(() => window.__launcherFrames.filter(sample => sample.ready).length >= 30, null, { timeout: 20000 });
  if (await toggle.getAttribute('aria-expanded') !== 'true') throw new Error('Launcher expanded state incorrect');
  if (!(await close.evaluate(el => el === document.activeElement))) throw new Error('Launcher did not focus close control');
  const samples = await page.evaluate(() => window.__launcherFrames);
  if (samples.length < 2) throw new Error('Insufficient launcher frame samples');
  if (samples.some(sample => sample.t < 0)) throw new Error('Launcher sample predates click');
  const coldTrace = await page.frameLocator('#dragon-chat-frame').locator('html').evaluate(() => ({
    frames: window.__chatFrameTrace || [], shifts: window.__chatLayoutShifts || []
  }));
  if (!coldTrace.frames.some(frame => frame.ready)) throw new Error('Missing ready frames from real launcher');
  fs.writeFileSync(`artifacts/chat-v9-${engine}-launcher-inner-trace.json`, JSON.stringify(coldTrace, null, 2));
  fs.writeFileSync(`artifacts/chat-v9-${engine}-launcher.json`, JSON.stringify(samples, null, 2));
  const firstRect = samples[0].rect;
  const openingMovement = Math.max(...samples.map(sample => Math.max(...sample.rect.map((value, i) => Math.abs(value - firstRect[i])))));
  const firstReady = samples.find(sample => sample.ready);
  fs.writeFileSync(`artifacts/chat-v9-${engine}-opening-timing.json`, JSON.stringify({
    firstVisibleMs: samples[0].t,
    firstReadyMs: firstReady?.t ?? null,
    visibleToReadyMs: firstReady ? firstReady.t - samples[0].t : null,
    openingMovement,
    samples: samples.length
  }, null, 2));
  console.log(`${engine}: opening movement (including pre-ready)=${openingMovement} px`);
  const readySamples = samples.filter(sample => sample.ready);
  const baseline = readySamples[0]?.rect;
  const launcherMovement = baseline ? Math.max(...readySamples.map(sample => Math.max(...sample.rect.map((value, i) => Math.abs(value - baseline[i]))))) : null;
  console.log(`${engine}: homepage launcher samples=${samples.length}; ready samples=${readySamples.length}; post-ready movement=${launcherMovement} px`);
  fs.writeFileSync(`artifacts/chat-v9-${engine}-launcher-summary.json`, JSON.stringify({ samples: samples.length, readySamples: readySamples.length, launcherMovement }, null, 2));
  if (readySamples.length < 30 || launcherMovement === null || launcherMovement > 1) throw new Error(`Launcher stability regression: ${launcherMovement} px, ${readySamples.length} ready samples`);
  await panel.screenshot({ path: `artifacts/chat-v9-${engine}-launcher.png` });
  await close.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  if (!(await toggle.evaluate(el => el === document.activeElement))) throw new Error('Launcher did not restore focus');
  // Reopen the real launcher without reloading: verify focus and stable geometry.
  await toggle.click();
  await panel.waitFor({ state: 'visible' });
  await page.frameLocator('#dragon-chat-frame').locator('#widgetLogin').waitFor({ state: 'visible', timeout: 15000 });
  if (await toggle.getAttribute('aria-expanded') !== 'true') throw new Error('Reopened launcher expanded state incorrect');
  const reopenMovement = await panel.evaluate(async el => {
    const read = () => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
    const baseline = read();
    let max = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      max = Math.max(max, ...read().map((v, j) => Math.abs(v - baseline[j])));
    }
    return max;
  });
  fs.writeFileSync(`artifacts/chat-v9-${engine}-reopen.json`, JSON.stringify({ frames: 30, reopenMovement }, null, 2));
  if (reopenMovement > 1) throw new Error('Reopened launcher geometry regression: ' + reopenMovement);
  await close.click();
  await panel.waitFor({ state: 'hidden' });
  if (await toggle.getAttribute('aria-expanded') !== 'false') throw new Error('Closed launcher expanded state incorrect');
  if (!(await toggle.evaluate(el => el === document.activeElement))) throw new Error('Reopened launcher did not restore focus');
  await page.evaluate(() => {
    window.__chatFrameIds = new Map();
    window.addEventListener('message', event => {
      const id = window.__chatFrameIds.get(event.source);
      if (event.origin === location.origin && id && event.data === 'dragon-chat-ready') window.recordChatReady(id);
    });
  });

  // Authenticated member: exercise the actual submit handler with a local service double.
  markStage('authenticated send and responsive geometry');
  memberMode = true;
  // Isolate the synthetic iframe from the fixed homepage launcher, already tested above.
  // Keep the actual pointer click (no force or synthetic submit).
  await page.locator('#dragon-chat').evaluate(el => { el.style.display = 'none'; });
  await addFrame('chat-member');
  const member = page.frameLocator('#chat-member');
  await member.locator('#messages').getByText('Bonjour clan').waitFor({state:'visible'});
  await member.locator('#body').fill('Message V9 test');
  await member.locator('#send button').click();
  await member.locator('#messages').getByText('Message V9 test', {exact:true}).waitFor({state:'visible'});
  if (await member.locator('#body').inputValue() !== '') throw new Error('Successful send did not clear input');
  await page.locator('#chat-member').screenshot({path: `artifacts/chat-v9-${engine}-member.png`});
  // Verify keyboard focus and reduced-motion styles on the real widget controls.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await member.locator('#messages').focus();
  await member.locator('#messages').press('Tab');
  if (!(await member.locator('#body').evaluate(el => el === document.activeElement))) throw new Error('Keyboard navigation did not reach composer');
  const focus = await member.locator('#body').evaluate(el => {
    const s = getComputedStyle(el);
    return { visible: el.matches(':focus-visible'), outline: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  if (!focus.visible || focus.outline === 'none' || focus.width < 2) throw new Error('Composer keyboard focus not visible: ' + JSON.stringify(focus));
  await member.locator('#body').press('Tab');
  if (!(await member.locator('#send button').evaluate(el => el === document.activeElement))) throw new Error('Keyboard navigation did not reach send button');
  const motion = await member.locator('#send button').evaluate(el => getComputedStyle(el).transitionDuration);
  if (motion.split(',').some(value => parseFloat(value) > 0)) throw new Error('Send button animates despite reduced motion: ' + motion);
  await page.locator('#chat-member').screenshot({path: `artifacts/chat-v9-${engine}-keyboard-focus.png`});
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // A second explicit refresh must preserve the sent message without duplication.
  // This is a local service double, not a live Supabase check.
  const sentMessage = member.locator('#messages').getByText('Message V9 test', { exact: true });
  if (await sentMessage.count() !== 1) throw new Error('Sent message duplicated before readback');
  // The widget hides the manual refresh control; use the actual readback path
  // through a second submit and verify that the previous message survives.
  await member.locator('#body').fill('Second V9 readback test');
  await member.locator('#send button').click();
  await member.locator('#messages').getByText('Second V9 readback test', { exact: true }).waitFor({ state: 'visible' });
  if (await sentMessage.count() !== 1) throw new Error('Previous message lost or duplicated after second readback');
  if (await member.locator('#body').inputValue() !== '') throw new Error('Second successful send did not clear input');
  fs.writeFileSync(`artifacts/chat-v9-${engine}-readback.json`, JSON.stringify({ firstMessageCount: await sentMessage.count(), secondMessageVisible: true, simulated: true }, null, 2));
  // Long unbroken messages must wrap without widening the widget.
  const longMessage = 'Dragon'.repeat(80);
  await member.locator('#body').fill(longMessage);
  await member.locator('#send button').click();
  await member.locator('#messages').getByText(longMessage, { exact: true }).waitFor({ state: 'visible' });
  const wrapping = await member.locator('#messages').evaluate(el => ({
    width: el.clientWidth, scrollWidth: el.scrollWidth
  }));
  if (wrapping.scrollWidth > wrapping.width + 1) throw new Error('Long message causes horizontal overflow: ' + JSON.stringify(wrapping));
  fs.writeFileSync(`artifacts/chat-v9-${engine}-long-message.json`, JSON.stringify(wrapping, null, 2));
  // Exercise the same authenticated layout at desktop and narrow mobile widths.
  for (const width of [320, 960]) {
    const frame = page.locator('#chat-member');
    await page.setViewportSize({ width: width === 320 ? 390 : 1280, height: 900 });
    await frame.evaluate((el, width) => { el.style.width = width + 'px'; }, width);
    const metrics = await member.locator('body').evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    if (metrics.content > metrics.viewport + 1) throw new Error('Horizontal overflow at ' + width + 'px: ' + JSON.stringify(metrics));
    const controls = await member.locator('#send').evaluate(form => {
      const bounds = form.getBoundingClientRect();
      return [...form.querySelectorAll('input, textarea, button')].filter(el => el.getClientRects().length).map(el => {
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, width: r.width, height: r.height, withinForm: r.left >= bounds.left - 1 && r.right <= bounds.right + 1 };
      });
    });
    fs.writeFileSync(`artifacts/chat-v9-${engine}-member-${width}-metrics.json`, JSON.stringify({ width, ...metrics, controls }, null, 2));
    console.log(`${engine}: member layout ${width}px: ${JSON.stringify({metrics, controls})}`);
    if (!controls.length || controls.some(c => !c.withinForm || c.width <= 0 || c.height <= 0)) throw new Error('Composer controls clipped at ' + width + 'px');
    await frame.screenshot({path: `artifacts/chat-v9-${engine}-member-${width}.png`});
  }
  await page.setViewportSize({ width: 390, height: 760 });
  await page.locator('#chat-member').evaluate(el => { el.style.width = '360px'; });
  // Landscape: ensure the composer remains reachable in a short widget.
  await page.setViewportSize({ width: 844, height: 390 });
  const landscapeFrame = page.locator('#chat-member');
  await landscapeFrame.evaluate(el => { el.style.width = '360px'; el.style.height = '300px'; });
  const landscape = await member.locator('#send button').evaluate(el => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, height: r.height, viewport: innerHeight };
  });
  fs.writeFileSync(`artifacts/chat-v9-${engine}-landscape.json`, JSON.stringify(landscape, null, 2));
  await landscapeFrame.screenshot({path: `artifacts/chat-v9-${engine}-landscape.png`});
  if (landscape.height <= 0 || landscape.top < -1 || landscape.bottom > landscape.viewport + 1) throw new Error('Landscape composer clipped: ' + JSON.stringify(landscape));
  await landscapeFrame.evaluate(el => { el.style.height = '680px'; });
  await page.setViewportSize({ width: 390, height: 760 });

  // Real browser reload, then open the real homepage launcher as the same
  // simulated member. The fixture stays in Node; every DOM and JS instance
  // from the previous page has been destroyed.
  markStage('authenticated page reload and service readback');
  const readsBeforeReload = mockReads;
  const writesBeforeReload = mockWrites;
  await page.reload();
  await toggle.waitFor({state:'visible'});
  await toggle.click();
  const reloadedMember = page.frameLocator('#dragon-chat-frame');
  const reloadedFirst = reloadedMember.locator('#messages').getByText('Message V9 test', {exact:true});
  const reloadedSecond = reloadedMember.locator('#messages').getByText('Second V9 readback test', {exact:true});
  const reloadedLong = reloadedMember.locator('#messages').getByText(longMessage, {exact:true});
  await reloadedFirst.waitFor({state:'visible', timeout:15000});
  await reloadedSecond.waitFor({state:'visible'});
  await reloadedLong.waitFor({state:'visible'});
  await page.waitForFunction(() => document.querySelector('#dragon-chat-frame').classList.contains('chat-ready'));
  const counts = await Promise.all([reloadedFirst.count(), reloadedSecond.count(), reloadedLong.count()]);
  if (counts.some(count => count !== 1)) throw new Error('Reload lost or duplicated simulated message: ' + JSON.stringify(counts));
  if (mockReads <= readsBeforeReload) throw new Error('Reload did not query the service double again');
  if (mockWrites !== writesBeforeReload) throw new Error('Reload unexpectedly wrote to the service double');
  if (await reloadedMember.locator('#body').inputValue() !== '') throw new Error('Composer not clear after reload');
  // Wait for 30 recorded ready frames, with a bounded polling deadline.
  // The recorder itself still uses requestAnimationFrame (not timer samples).
  markStage('authenticated reload inner frame trace');
  const reloadFrameHandle = await page.locator('#dragon-chat-frame').elementHandle();
  const reloadFrame = await reloadFrameHandle?.contentFrame();
  if (!reloadFrame) throw new Error('Authenticated reload frame unavailable');
  await reloadFrame.waitForFunction(() => (window.__chatFrameTrace || []).filter(frame => frame.ready).length >= 30,
    null, {polling:100, timeout:20000});
  const reloadTrace = await reloadedMember.locator('html').evaluate(() => ({
    frames: window.__chatFrameTrace || [], shifts: window.__chatLayoutShifts || []
  }));
  if (!reloadTrace.frames.some(frame => frame.ready)) throw new Error('Missing ready frames after authenticated reload');
  fs.writeFileSync(`artifacts/chat-v9-${engine}-member-reload-trace.json`, JSON.stringify(reloadTrace, null, 2));
  fs.writeFileSync(`artifacts/chat-v9-${engine}-member-reload-readback.json`, JSON.stringify({
    simulated:true, realPageReload:true, counts,
    readsBeforeReload, readsAfterReload:mockReads, writesBeforeReload, writesAfterReload:mockWrites
  }, null, 2));
  await panel.screenshot({path:`artifacts/chat-v9-${engine}-member-reload.png`});
  await close.click();
  await panel.waitFor({state:'hidden'});
  // Restore the synthetic-frame tracker for the error scenario after reload.
  await page.evaluate(() => {
    window.__chatFrameIds = new Map();
    window.addEventListener('message', event => {
      const id = window.__chatFrameIds.get(event.source);
      if (event.origin === location.origin && id && event.data === 'dragon-chat-ready') window.recordChatReady(id);
    });
  });
  memberMode = false;
  console.log(engine + ': simulated send, readback and real-page reload passed');

  // Initialization/config failure must still reveal a visible error and emit ready once.
  markStage('configuration error');
  failConfig = true;
  await addFrame('chat-error');
  const errorFrame = page.frameLocator('#chat-error');
  await errorFrame.locator('#status.widget-error').waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(300);
  if (readyByFrame.get('chat-error') !== 1) throw new Error(`Error-path ready count: ${readyByFrame.get('chat-error') || 0}`);
  const errorMetrics = await errorFrame.locator('body').evaluate(() => {
    const status = document.querySelector('#status');
    const rect = status.getBoundingClientRect();
    return { viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
      statusWidth: rect.width, statusHeight: rect.height, text: status.textContent.trim() };
  });
  fs.writeFileSync(`artifacts/chat-v9-${engine}-error-metrics.json`, JSON.stringify(errorMetrics, null, 2));
  await page.locator('#chat-error').screenshot({ path: `artifacts/chat-v9-${engine}-error.png` });
  if (!errorMetrics.text || errorMetrics.statusWidth <= 0 || errorMetrics.statusHeight <= 0 ||
      errorMetrics.content > errorMetrics.viewport + 1) throw new Error('Error panel layout regression: ' + JSON.stringify(errorMetrics));
  console.log(`${engine}: visitor ready once; init-error ready once; post-ready geometry stable; movement=${JSON.stringify(geometry.movement)}; layoutShifts=${geometry.layoutShifts.length}`);
} finally {
  clearTimeout(watchdog);
  await browser.close();
}
