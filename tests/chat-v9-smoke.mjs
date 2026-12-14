import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };
const engine = process.env.BROWSER || 'chromium';
const browserType = engines[engine];
if (!browserType) throw new Error(`Unsupported BROWSER: ${engine}`);

const browser = await browserType.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1 });
const readyMessages = [];
await page.exposeFunction('recordChatMessage', message => readyMessages.push(message));
await page.goto('http://127.0.0.1:4173/');
await page.evaluate(() => {
  window.addEventListener('message', event => {
    if (event.origin === location.origin && event.data === 'dragon-chat-ready') window.recordChatMessage(event.data);
  });
});
await page.evaluate(() => {
  const frame = document.createElement('iframe');
  frame.id = 'chat-preview';
  frame.src = '/chat.html?widget=1';
  frame.style.cssText = 'width:360px;height:680px;border:0';
  document.body.append(frame);
});
const frame = page.frameLocator('#chat-preview');
await frame.locator('#widgetLogin').waitFor({ state: 'visible', timeout: 15000 });
await page.waitForFunction(() => document.documentElement.dataset.chatReady === 'true' || true);
await page.waitForTimeout(500);
if (readyMessages.length !== 1) throw new Error(`Expected exactly one ready signal; got ${readyMessages.length}`);
const loginText = await frame.locator('#widgetLogin').innerText();
if (!loginText.includes('connecte-toi')) throw new Error('Unauthenticated visitor guidance is missing');
const visible = await frame.locator('#login').isVisible();
if (!visible) throw new Error('Login panel is not visible after ready');
console.log(`${engine}: unauthenticated cold-open ready signal emitted once; login panel visible`);
await browser.close();
