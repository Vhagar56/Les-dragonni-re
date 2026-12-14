import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };
const engine = process.env.BROWSER || 'chromium';
const browserType = engines[engine];
if (!browserType) throw new Error(`Unsupported BROWSER: ${engine}`);

const browser = await browserType.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1 });
  const readyMessages = [];
  await page.exposeFunction('recordChatMessage', message => readyMessages.push(message));

  // Keep the smoke test deterministic and independent of live auth/database services.
  await page.route('**/chat-config.json', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ url: 'https://chat-smoke.invalid', publishableKey: 'test-key' })
  }));
  await page.route('**/@supabase/supabase-js@*/+esm', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `export function createClient(){return {auth:{getUser:async()=>({data:{user:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}}`
  }));

  await page.goto('http://127.0.0.1:4173/');
  await page.evaluate(() => {
    window.addEventListener('message', event => {
      if (event.origin === location.origin && event.data === 'dragon-chat-ready') window.recordChatMessage(event.data);
    });
    const frame = document.createElement('iframe');
    frame.id = 'chat-preview';
    frame.src = '/chat.html?widget=1';
    frame.style.cssText = 'width:360px;height:680px;border:0';
    document.body.append(frame);
  });

  const frame = page.frameLocator('#chat-preview');
  await frame.locator('#widgetLogin').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(500);
  if (readyMessages.length !== 1) throw new Error(`Expected exactly one ready signal; got ${readyMessages.length}`);
  const loginText = await frame.locator('#widgetLogin').innerText();
  if (!loginText.includes('connecte-toi')) throw new Error('Unauthenticated visitor guidance is missing');
  if (!await frame.locator('#login').isVisible()) throw new Error('Login panel is not visible after ready');
  console.log(`${engine}: unauthenticated cold-open ready signal emitted once; login panel visible`);
} finally {
  await browser.close();
}
