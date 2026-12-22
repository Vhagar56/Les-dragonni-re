import { chromium, firefox, webkit } from 'playwright';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const engine = process.env.BROWSER || 'chromium';
const browserType = { chromium, firefox, webkit }[engine];
assert(browserType, 'Unknown browser');
const tmp = fs.mkdtempSync(join(tmpdir(), 'dragon-chat-preview-'));
const demo = join(tmp, 'Apercu_V9_Dragonnieres_hors_ligne.html');
let browser;
try {
  execFileSync('python3', ['tests/build-chat-v9-preview.py', demo]);
  browser = await browserType.launch({ headless:true });
  for (const [width,height] of [[960,760],[390,760],[320,620]]) {
    const page = await browser.newPage({viewport:{width,height},offline:true});
    const errors=[], external=[];
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:\/\//, route => {
      external.push(route.request().url());
      return route.abort();
    });
    try {
      await page.goto(pathToFileURL(demo).href);
      await page.locator('#dragon-chat-toggle').click();
      const f=page.frameLocator('#dragon-chat-frame');
      const body=f.locator('#send textarea');
      await body.waitFor({state:'visible', timeout:15000});
      await body.fill('Test hors ligne');
      await f.locator('#send button').click();
      await f.locator('#messages').getByText('Test hors ligne',{exact:true}).waitFor({state:'visible'});
      assert.equal(await body.inputValue(),'');
      const bounds=await page.locator('#dragon-chat-panel').boundingBox();
      assert(bounds && bounds.x>=-1 && bounds.x+bounds.width<=width+1,'preview overflows viewport');
      await page.screenshot({path:join(tmp,`preview-${width}.png`)});
      await page.locator('#mode').selectOption('visitor');
      await f.locator('#widgetLogin').waitFor({state:'visible'});
      await f.getByRole('link',{name:'Créer un compte',exact:true}).waitFor({state:'visible'});
      await f.getByRole('link',{name:'Se connecter',exact:true}).click();
      await body.waitFor({state:'visible'});
      await page.locator('#mode').selectOption('error');
      await f.locator('#status.widget-error').waitFor({state:'visible'});
      await page.locator('#dragon-chat-close').click();
      assert(await page.locator('#dragon-chat-panel').isHidden());
      assert.equal(await page.locator('#dragon-chat-toggle').getAttribute('aria-expanded'),'false');
      assert.deepEqual(errors,[],'Unexpected browser errors');
      assert.deepEqual(external,[],'Preview attempted an external request');
      console.log(`${engine} ${width}x${height}: simulated send, visitor, error and close verified offline`);
    } finally {await page.close();}
  }
  // Release the portable preview only after every scenario has passed.
  fs.mkdirSync('artifacts',{recursive:true});
  fs.copyFileSync(demo, join('artifacts','Apercu_V9_Dragonnieres_hors_ligne.html'));
  for(const width of [960,390,320])fs.copyFileSync(join(tmp,`preview-${width}.png`),join('artifacts',`chat-v9-${engine}-preview-${width}.png`));
} finally {
  if(browser) await browser.close();
  fs.rmSync(tmp,{force:true,recursive:true});
}
