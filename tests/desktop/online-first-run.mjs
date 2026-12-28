import { _electron as electron } from 'playwright';
import {mkdtempSync,existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'naina-onboard-'));
const key='Dummy_Test_Key_Only_0123456789';
async function run(restart){
 const app=await electron.launch({executablePath:process.env.NAINA_TEST_INSTALLED_EXE || undefined,args:process.env.NAINA_TEST_INSTALLED_EXE ? [] : [resolve('dist-electron/main.js')],env:{...process.env,GEMINI_API_KEY:'',OPENROUTER_API_KEY:'',NAINA_DESKTOP_USER_DATA_DIR:dir,NAINA_DESKTOP_PORT:'18978',NAINA_ONLINE_ONLY:'1'}});
 try{
 const page=await app.firstWindow();page.setDefaultTimeout(25000);
 page.on('pageerror',e=>console.log('renderer',e.message.slice(0,95)));
 await page.waitForSelector('[data-testid="session-status"]', {state:'attached'});
 if(!restart){
 await page.waitForSelector('#setup-gemini');
 console.log('First launch prompted');
 await page.click('.setup-links button:last-child');
 await page.click('button[aria-label="Start conversation"]');
 await page.waitForSelector('#setup-gemini');
 await page.fill('#setup-gemini','bad key');await page.click('.online-setup button[type=submit]');
 await page.waitForSelector('.setup-error');
 await page.fill('#setup-gemini',key);
 await page.click('.online-setup button[type=submit]');
 await page.waitForSelector('.online-setup',{state:'detached'});
 const file=join(dir,'secrets','gemini-key.enc.json');
 assert(existsSync(file));assert(!readFileSync(file,'utf8').includes(key));
 assert(!await page.evaluate(key=>JSON.stringify(localStorage).includes(key)||document.body.innerHTML.includes(key),key));
 console.log('Encrypted save passed');
 }
 await page.click('button[aria-label="Open settings"]');
 await page.waitForSelector('[data-testid="protected-key-status"]:has-text("Saved")');
 assert.equal(await page.locator('.online-setup').count(),0);
 console.log('General settings confirmed',restart);
 }finally{await app.close()}
}
await run(false);await run(true);
