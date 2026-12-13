'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]]);
  return a;
}, []));
const baseline = path.resolve(args.baseline || '');
const candidate = path.resolve(args.candidate || process.cwd());
const repetitions = Math.max(3, Number(args.repetitions || 5));
const output = path.resolve(args.output || 'performance-comparison.json');
if (!args.baseline || !fs.existsSync(path.join(baseline, 'index.html'))) {
  throw new Error('Usage: node tests/performance-compare.cjs --baseline <main-worktree> --candidate <feature-worktree> [--repetitions 5] [--output report.json]');
}

const mime = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.mp3':'audio/mpeg', '.woff2':'font/woff2' };
function serve(root, port) {
  const rootReal = fs.realpathSync(root);
  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { res.writeHead(400).end(); return; }
    const requested = path.resolve(rootReal, '.' + pathname);
    if (requested !== rootReal && !requested.startsWith(rootReal + path.sep)) { res.writeHead(403).end(); return; }
    let file = requested;
    try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html'); }
    catch { res.writeHead(404).end('Not found'); return; }
    const ext = path.extname(file).toLowerCase();
    res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(file);
    stream.on('error', () => { if (!res.headersSent) res.writeHead(404); res.end(); });
    stream.pipe(res);
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}
const observer = () => {
  window.__bench = { lcp: null, cls: 0, maxEventDuration: null };
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) window.__bench.lcp = e.startTime; }).observe({type:'largest-contentful-paint', buffered:true});
    new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__bench.cls += e.value; }).observe({type:'layout-shift', buffered:true});
    new PerformanceObserver(list => { for (const e of list.getEntries()) window.__bench.maxEventDuration = Math.max(window.__bench.maxEventDuration || 0, e.duration); }).observe({type:'event', buffered:true, durationThreshold:16});
  } catch {}
};
async function metrics(page, cdp, requests, errors, baselineMetrics) {
  const frameData = await Promise.all(page.frames().map(async frame => {
    try {
      return await frame.evaluate(() => ({
        bench: window.__bench || {lcp:null,cls:0,maxEventDuration:null},
        resources: performance.getEntriesByType('resource').map(e => ({url:(()=>{try{const u=new URL(e.name);return u.origin+u.pathname}catch{return e.name}})(),bytes:e.transferSize || 0, encoded:e.encodedBodySize || 0}))
      }));
    } catch { return null; }
  }));
  const valid = frameData.filter(Boolean);
  const resources = valid.flatMap(x => x.resources);
  const bench = valid.map(x => x.bench);
  let cdpMetrics = {};
  try {
    const response = await cdp.send('Performance.getMetrics');
    cdpMetrics = Object.fromEntries(response.metrics.map(x => [x.name, x.value]));
  } catch {}
  const metricDelta = name => cdpMetrics[name] == null ? null : Math.max(0, cdpMetrics[name] - (baselineMetrics?.[name] ?? 0));
  let dom = {};
  try { dom = await cdp.send('Memory.getDOMCounters'); } catch {}
  return {
    lcpMs: bench.map(x=>x.lcp).filter(Number.isFinite).sort((a,b)=>a-b).at(-1) ?? null,
    cls: bench.reduce((n,x)=>n+(x.cls||0),0),
    maxEventDurationMs: bench.map(x=>x.maxEventDuration).filter(Number.isFinite).sort((a,b)=>b-a)[0] ?? null,
    requestCount: requests.count,
    failedRequests: errors.length,
    transferredBytes: resources.reduce((n,x)=>n+x.bytes,0),
    encodedResourceBytes: resources.reduce((n,x)=>n+x.encoded,0),
    resourceEntries: resources.length,
    largestResources: resources.filter(x=>x.bytes>0).sort((a,b)=>b.bytes-a.bytes).slice(0,10),
    rendererTaskTimeMs: metricDelta('TaskDuration') == null ? null : metricDelta('TaskDuration')*1000,
    rendererScriptTimeMs: metricDelta('ScriptDuration') == null ? null : metricDelta('ScriptDuration')*1000,
    jsHeapUsedBytes: cdpMetrics.JSHeapUsedSize ?? null,
    domNodes: dom.nodes ?? null,
    jsEventTimingNote: 'max Event Timing duration observed; proxy only, not a standards-complete INP value'
  };
}
async function runCase(browser, label, root, port, viewport, chatState) {
  const results = [];
  for (let repeat=1; repeat<=repetitions; repeat++) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, deviceScaleFactor: viewport.width < 600 ? 2 : 1 });
    await context.addInitScript(observer);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('Memory.enable').catch(()=>{});
    const requests = {count:0}, errors = [];
    page.on('request', () => requests.count++);
    page.on('requestfailed', r => errors.push({url:r.url(),error:r.failure()?.errorText}));
    page.on('response', r => { if (r.status() >= 400) errors.push({url:r.url(),status:r.status()}); });
    const initialMetrics = await cdp.send('Performance.getMetrics').catch(() => ({metrics:[]}));
    const baselineMetrics = Object.fromEntries(initialMetrics.metrics.map(x => [x.name, x.value]));
    await page.goto('http://127.0.0.1:'+port+'/', {waitUntil:'domcontentloaded'});
    await page.waitForTimeout(3000);
    let chatAvailable = false;
    if (chatState === 'open') {
      const toggle = page.locator('#dragon-chat-toggle');
      chatAvailable = await toggle.count() > 0 && await toggle.isVisible().catch(()=>false);
      if (chatAvailable) {
        await toggle.click();
        await page.locator('#dragon-chat-panel').waitFor({state:'visible',timeout:10000});
        await page.waitForTimeout(2500);
      }
    }
    const m = await metrics(page, cdp, requests, errors, baselineMetrics);
    results.push({repeat, chatAvailable: chatState==='closed' ? true : chatAvailable, ...m});
    await context.close();
  }
  return {label, viewport, chatState, results};
}
(async()=>{
  const servers = [await serve(baseline,8001), await serve(candidate,8002)];
  let browser;
  try {
    browser = await chromium.launch({headless:true});
    const cases = [];
    const viewports = [{name:'desktop',width:1440,height:900},{name:'mobile',width:390,height:844}];
    for (const vp of viewports) {
      cases.push(await runCase(browser,'main',baseline,8001,{width:vp.width,height:vp.height},'closed'));
      cases.push(await runCase(browser,'main',baseline,8001,{width:vp.width,height:vp.height},'open'));
      cases.push(await runCase(browser,'feature',candidate,8002,{width:vp.width,height:vp.height},'closed'));
      cases.push(await runCase(browser,'feature',candidate,8002,{width:vp.width,height:vp.height},'open'));
    }
    const report = {generatedAt:new Date().toISOString(),repetitions,viewportProfiles:viewports,notes:[
      'Both main and feature contain the floating chat widget (main from the previously merged PR #4); open cases click the real toggle and wait for the panel before collecting metrics.',
      'CPU timings are Chromium renderer TaskDuration/ScriptDuration deltas from just before navigation; they are elapsed renderer task times, not CPU percentage or whole-process CPU. Heap and DOM counters are end-of-sample CDP snapshots, not whole-device memory.',
      'Transferred bytes use Resource Timing transferSize; cross-origin resources may expose zero without Timing-Allow-Origin.',
      'INP is not claimed: max Event Timing duration is reported as a responsiveness proxy.'
    ],cases};
    fs.writeFileSync(output,JSON.stringify(report,null,2));
    console.log(JSON.stringify({output,cases:cases.map(c=>({label:c.label,viewport:c.viewport,chatState:c.chatState,available:c.results.every(x=>x.chatAvailable),runs:c.results.length}))},null,2));
  } finally {
    if(browser) await browser.close();
    for(const s of servers) await new Promise(resolve=>s.close(resolve));
  }
})().catch(e=>{console.error(e);process.exit(1);});
