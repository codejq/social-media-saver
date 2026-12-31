// Runs the built options page and background worker (dist/) together, with a small stand-in for
// Chrome's extension functions, against a stand-in for Ownbook's /api/import.
// Usage: npm run build && npm test     CHROME=/path/to/chrome to pick the browser.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';

let failed = 0;
const check = (name, ok, got) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  got: ' + JSON.stringify(got)}`);
  if (!ok) failed++;
};

// ---- Ownbook, with the same rules as its ImportController
const KEY = 'right-key';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const site = { posts: [], requests: 0, maxImages: 10 };
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' };
const ownbook = http.createServer(async (req, res) => {
  const send = (status, data) => { res.writeHead(status, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.url.startsWith('/ext/')) { // the extension's own files; same address, so Chrome's local network rules don't apply
    const file = new URL('../dist/' + req.url.slice(5).split('?')[0], import.meta.url);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[file.pathname.split('.').pop()] || 'image/png' });
    return res.end(fs.readFileSync(file));
  }
  if (req.url.startsWith('/pic')) { res.writeHead(200, { ...cors, 'Content-Type': 'image/png' }); return res.end(PNG); }
  if (req.url === '/html.jpg') { res.writeHead(200, { ...cors, 'Content-Type': 'text/html' }); return res.end('no'); }
  if (req.headers.authorization !== 'Bearer ' + KEY) return send(401, { ok: false, error: 'The import token is not right.' });
  if (req.url === '/api/import/ping') return send(200, { ok: true, site: 'My site', posts: 0 });
  let text = '';
  for await (const chunk of req) text += chunk;
  const d = JSON.parse(text);
  site.requests++;
  if (d.images.length > site.maxImages) return send(413, { message: 'Too large' });
  if (!d.source_url || d.source_url.length > 191 || !URL.canParse(d.source_url) || d.images.length > 10) return send(422, { message: 'Not valid' });
  if (site.posts.some((p) => p.source_url === d.source_url)) return send(200, { ok: true, skipped: true });
  site.posts.push(d);
  send(201, { ok: true, post: { id: site.posts.length, url: base + '/p/' + site.posts.length, status: d.publish ? 'published' : 'draft' } });
});
await new Promise((r) => ownbook.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + ownbook.address().port;

// ---- The extension
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
page.on('pageerror', (e) => check('no page errors', false, e.message));
await page.addInitScript(() => {
  const listeners = [];
  const store = {};
  const event = { addListener() {} };
  window.notes = [];
  window.chrome = {
    runtime: {
      onMessage: { addListener: (f) => listeners.push(f) }, onInstalled: event, getManifest: () => ({ version: '0' }), getURL: (p) => p, openOptionsPage() {},
      sendMessage: (m) => new Promise((done) => listeners.forEach((f) => f(JSON.parse(JSON.stringify(m)), {}, done))),
    },
    storage: { onChanged: event, local: { get: async (k) => (k in store ? { [k]: store[k] } : {}), set: async (o) => void Object.assign(store, o), remove: async (k) => void delete store[k], getBytesInUse: async () => 0 } },
    alarms: { create() {}, onAlarm: event }, contextMenus: { create() {}, onClicked: event }, action: { onClicked: event },
    notifications: { create: (n) => window.notes.push(n) },
  };
});
await page.goto(base + '/ext/options.html');
await page.addScriptTag({ url: base + '/ext/background.js' });
await page.waitForTimeout(500);
await page.evaluate(() => { location.hash = '#/destinations'; });
const nav = page.getByText('Destinations', { exact: true }).first();
if (await nav.count()) await nav.click();

const send = (type, payload) => page.evaluate((m) => chrome.runtime.sendMessage(m), { type, payload });
const field = (label) => page.locator(`form div:has(> label:text-is("${label}")) > input`);
const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

// ---- Settings
await page.getByRole('button', { name: 'Add Destination' }).click();
await page.locator('form select').selectOption('ownbook');
check('asks for a key, not a username and password', (await field('Username').count()) === 0 && (await field('Key').count()) === 1);
await field('Name').fill('My Ownbook');
await field('Site URL').fill(base + '/');
const testButton = page.getByRole('button', { name: 'Test connection' });
const status = page.locator('form [role="status"]');
await field('Key').fill('wrong');
await testButton.click(); await status.waitFor();
check('says when the key is refused', (await status.textContent()).includes('refused the key'), await status.textContent());
await field('Key').fill(KEY);
await testButton.click(); await page.getByText('Connected to My site.').waitFor();
check('test connection names the site', true);
await shot('ownbook-destination');
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Default', { exact: true }).waitFor();
const [dest] = (await send('GET_DESTINATIONS', null)).data;
check('becomes the default when there is none', dest.isDefault && (await send('GET_SETTINGS', null)).data.defaultDestination === dest.id, dest);

// ---- Saving posts
let n = 0;
const content = (o) => ({ id: 'id-' + ++n, platform: 'facebook', url: `https://www.facebook.com/mo/posts/${n}`, author: { id: 'a', name: 'Mona', profileUrl: '' }, content: { text: 'سطر أول\n\nSecond line', html: '', markdown: '' }, media: [], metadata: { timestamp: new Date(), engagement: {}, hashtags: [], mentions: [] }, extractedAt: new Date(), ...o });
async function saved(postId) {
  for (let i = 0; i < 60; i++) {
    const p = (await send('GET_POST', { id: postId })).data;
    if (p.status !== 'pending' && p.status !== 'syncing') return p;
    await page.waitForTimeout(100);
  }
  return { status: 'timed out' };
}
const save = async (o) => { const r = await send('SAVE_CONTENT', content(o)); return saved(r.data.postId); };
const last = () => site.posts.at(-1);
const pics = (k) => Array.from({ length: k }, (_, i) => ({ type: 'image', url: `${base}/pic${i}.png` }));

let p = await save({ media: [...pics(2), { type: 'image', url: base + '/html.jpg' }, { type: 'video', url: 'blob:x', thumbnailUrl: base + '/pic-still.png' }] });
check('post reaches the site, and its address comes back', p.status === 'published' && p.publishedUrl === base + '/p/1' && p.remoteId === '1', [p.status, p.publishedUrl, p.error]);
check('names the author and quotes the text', last().text === 'Shared a post by Mona:\n\n> سطر أول\n> \n> Second line', last().text);
check('pictures and the video\'s still picture as base64', last().images.length === 3 && last().images.every((b) => b === PNG.toString('base64')), last().images);
check('links to the original', last().link_url === last().source_url && last().source_url.endsWith('/mo/posts/1'), last());
check('a draft by default, and the note says so', last().publish === false && (await page.evaluate(() => window.notes.at(-1).title)) === 'Saved as a Draft');

p = await save({ url: 'https://www.facebook.com/mo/posts/1' });
check('a post the site already has is not sent twice', p.status === 'published' && site.posts.length === 1, [p.status, site.posts.length]);
await save({ platform: 'twitter', url: 'https://twitter.com/mo/status/123/photo/1' });
check('X address', last().source_url === 'https://x.com/mo/status/123', last().source_url);
await save({ platform: 'instagram', url: 'https://www.instagram.com/p/AbC/?img_index=2' });
check('tracking left out of the address', last().source_url === 'https://www.instagram.com/p/AbC/', last().source_url);
await save({ url: 'https://www.facebook.com/' }); await save({ url: 'https://www.facebook.com/' });
check('two posts whose own address is unknown both arrive', site.posts.length === 5, site.posts.map((x) => x.source_url));
await save({ url: 'https://www.facebook.com/permalink.php?story_fbid=pfbid' + 'x'.repeat(200) + '&id=1' });
check('a very long address is shortened, the link stays whole', last().source_url.length <= 191 && last().link_url.length > 200, last());
await save({ media: pics(14) });
check('at most 10 pictures', last().images.length === 10, last().images.length);
site.maxImages = 3; await save({ media: pics(8) }); site.maxImages = 10;
check('fewer pictures when the host refuses a large upload', last().images.length === 2, last().images.length);
await save({ content: { text: '', html: '', markdown: '' }, author: { id: '', name: 'Unknown', profileUrl: '' } });
check('no text and no name', last().text === 'Shared a post.', last().text);
for (const text of ['one', 'two']) { const r = await send('SAVE_CUSTOM_CONTENT', { title: '', text, imageUrls: [], sourceUrl: 'https://example.com/a?b=1' }); await saved(r.data.postId); }
check('two saves from one page both arrive, as they were written', site.posts.slice(-2).map((x) => x.text).join() === 'one,two' && last().link_url === 'https://example.com/a?b=1', site.posts.slice(-2));

// ---- Editing keeps the key
await page.getByTitle('Edit').click();
check('the saved key is not shown', (await field('Key').inputValue()) === '');
await page.getByLabel('Publish right away').check();
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.waitForTimeout(300);
p = await save({});
check('editing keeps the key, and Publish right away works', p.status === 'published' && last().publish === true, [p.status, p.error]);

await browser.close();
ownbook.close();
console.log(failed ? `${failed} FAILED` : 'PASS');
process.exit(failed ? 1 : 0);
