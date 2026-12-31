// Runs the built content script (dist/) in Chromium on look-alikes of Facebook's pages.
// Usage: npm run build && npm test     CHROME=/path/to/chrome to pick the browser.
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL('../dist/' + f, import.meta.url), 'utf8');
const [js, css] = [read('content.js'), read('content.css')];
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
let failed = 0;
const check = (name, ok, got) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  got: ' + JSON.stringify(got)}`);
  if (!ok) failed++;
};

const mark = (r, inner = '') => `<div data-ad-rendering-role="${r}">${inner}</div>`;
const cell = (r, n, label) => `<div class="cell"><div role="button" aria-label="${label}">${mark(r, '●')}</div><span>${n}</span></div>`;
const row = (name) => `<div class="row">${cell('like_button', '1.2K', 'React with Like to ' + name)}${cell('comment_button', 25, 'Leave a comment')}${cell('share_button', 7, 'Send this')}<div class="faces">😀</div></div>`;
const comment = `<div role="article" aria-label="Comment by Sam"><a href="/sam">Sam</a><div dir="auto">A comment that is much longer than the text of the post itself, really.</div><a href="/mo/posts/999?comment_id=1">1d</a><img src="https://scontent.fbcdn.net/comment.jpg" width="300" height="300"><div class="row"><div role="button" aria-label="Like">👍</div><div role="button">👎</div><div role="button">Reply</div></div></div>`;
const post = (i, { text = 'Post number ' + i, extra = '', head = '' } = {}) => `<div aria-posinset="${i}"><div><h3>${mark('profile_name', `<a href="/profile.php?id=77${i}&__cft__=x">Mo ${i}</a>`)}</h3><a class="date" data-real="/mo/posts/${100 + i}?__cft__=x" href="/mo?__cft__=x#?abc">2 days ago</a>${head}</div>${mark('story_message', `<div dir="auto">${text}</div>`)}<img src="https://scontent.fbcdn.net/p${i}.jpg" width="500" height="200">${row('Mo')}${extra}</div>`;
const reel = (id, n) => `<div class="reel"><div class="stage"><div data-video-id="${id}"><video></video></div><a href="/profile.php?id=5">Belal</a><div dir="auto" class="caption">Reel ${n}</div><div role="button">Unmute</div><div role="button">Search</div><div role="button">Follow</div></div><div><div class="col">${['Like', 'Comment', 'Share', 'More options'].map((l) => `<div><div role="button" aria-label="${l}">${l[0]}</div>${l[0] === 'M' ? '' : '<span dir="auto">81.4K</span>'}</div>`).join('')}</div></div></div>`;
const style = `body{margin:0;font:14px sans-serif}[aria-posinset]{width:500px;margin:12px;border:1px solid #ddd;border-radius:8px;padding:8px;box-sizing:border-box}.row{display:flex;height:44px;align-items:center}.cell{display:flex;gap:6px;padding:0 12px}.faces{margin-left:auto}.reel{display:flex;width:683px;height:435px;background:#000;color:#fff}.stage{width:611px}.col{display:flex;flex-direction:column;width:48px}.col>div{height:65px}`;

async function open(path, body, { dark = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route('**/*', (r) =>
    r.request().resourceType() === 'document'
      ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!DOCTYPE html><style>${style}${dark ? 'body{background:#242526;color:#e4e6eb}' : ''}</style><div role="main">${body}</div>` })
      : r.abort());
  await page.goto('https://www.facebook.com' + path);
  await page.evaluate(() => {
    window.saved = [];
    window.chrome = { runtime: { onMessage: { addListener() {} }, sendMessage: async (m) => {
      if (m.type === 'SAVE_CONTENT') window.saved.push(JSON.parse(JSON.stringify(m.payload)));
      return { success: !window.failSave, data: { enabled: true } };
    } } };
    // Like Facebook: the date link gets its address on mouse-over
    document.addEventListener('mouseover', (e) => { const r = e.target.dataset?.real; if (r) setTimeout(() => (e.target.href = r), 150); });
  });
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: js });
  await page.waitForTimeout(500);
  return page;
}
const counts = (page, sel) => page.$$eval(sel, (els) => els.map((e) => e.querySelectorAll('.social-saver-btn').length));
const save = async (page, sel) => { await page.click(sel + ' .social-saver-btn'); await page.waitForSelector(sel + ' .social-saver-btn.success'); return page.evaluate(() => window.saved.at(-1)); };
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

{ // Feed and profile
  const long = 'First line 😂<br>second line… <div role="button" id="more">See more</div>';
  const page = await open('/', post(1, { extra: comment }) + post(2, { text: long }) + post(3) + '<div aria-posinset="4">Loading</div>');
  check('one button on each loaded post', JSON.stringify(await counts(page, '[aria-posinset]')) === '[1,1,1,0]', await counts(page, '[aria-posinset]'));
  check('button is in the post\'s own row, right after Share', await page.$$eval('.social-saver-btn', (b) => b.every((x) => !x.closest('[role="article"]') && x.previousElementSibling?.querySelector('[data-ad-rendering-role="share_button"]'))));
  await page.evaluate(async () => { for (let i = 0; i < 12; i++) { document.querySelectorAll('.cell span').forEach((s) => (s.innerHTML = `<b>${Math.random()}</b>`)); await new Promise((r) => setTimeout(r, 100)); } });
  await page.waitForTimeout(400);
  check('still one after counters change', JSON.stringify(await counts(page, '[aria-posinset]')) === '[1,1,1,0]', await counts(page, '[aria-posinset]'));
  await page.evaluate((h) => { const p = document.querySelector('[aria-posinset="3"]'); p.innerHTML = ''; setTimeout(() => (p.innerHTML = h), 300); }, post(3).replace(/^<div[^>]*>|<\/div>$/g, ''));
  await page.waitForTimeout(900);
  check('comes back when Facebook empties and refills a post', (await counts(page, '[aria-posinset="3"]'))[0] === 1);

  const one = await save(page, '[aria-posinset="1"]');
  check('address read from the hidden date link', one.url === 'https://www.facebook.com/mo/posts/101' && one.id === 'facebook-mo-posts-101', [one.url, one.id]);
  check('text is the post\'s, not the comment\'s', one.content.text === 'Post number 1', one.content.text);
  check('pictures are the post\'s, not the comment\'s', one.media.length === 1 && one.media[0].url.endsWith('p1.jpg'), one.media);
  check('author and profile address', one.author.name === 'Mo 1' && one.author.profileUrl === 'https://www.facebook.com/profile.php?id=771', one.author);
  check('date', Math.abs(Date.now() - 2 * 864e5 - new Date(one.metadata.timestamp)) < 1e4, one.metadata.timestamp);
  await page.evaluate(() => { document.getElementById('more').onclick = (e) => (e.target.parentElement.innerHTML = 'First line 😂<br>second line and the whole rest'); });
  const two = await save(page, '[aria-posinset="2"]');
  check('opens See more and keeps lines and emoji', two.content.text === 'First line 😂\nsecond line and the whole rest', two.content.text);
  check('saved posts stay marked', (await page.textContent('[aria-posinset="2"] .social-saver-btn')).trim() === 'Saved');
  await page.evaluate(() => (window.failSave = true));
  await page.click('[aria-posinset="3"] .social-saver-btn');
  await page.waitForSelector('[aria-posinset="3"] .social-saver-btn.error');
  check('a failed save says so', true);
  await shot(page, 'feed'); await page.close();
}
{ // Counters
  const page = await open('/', post(1));
  const e = (await save(page, '[aria-posinset="1"]')).metadata.engagement;
  check('like, comment and share counts', e.likes === 1200 && e.comments === 25 && e.shares === 7, e);
  await page.close();
}
{ // Reels: the next one is already on the page, and captions change while playing
  const page = await open('/reel/111', reel(111, 'one') + reel(222, 'two'));
  await page.evaluate(async () => { for (let i = 0; i < 12; i++) { document.querySelectorAll('.caption').forEach((c) => (c.innerHTML = `<i>Reel text ${i}</i>`)); await new Promise((r) => setTimeout(r, 300)); } });
  check('one button on each reel while its text keeps changing', JSON.stringify(await counts(page, '.reel')) === '[1,1]', await counts(page, '.reel'));
  check('round button above More options', await page.$$eval('.social-saver-btn', (b) => b.every((x) => x.classList.contains('vertical') && x.parentElement.className === 'col' && x.nextElementSibling?.textContent === 'M')));
  const r = await save(page, '.reel:nth-child(2)');
  check('reel saved with its own address, author and text', r.url === 'https://www.facebook.com/reel/222' && r.author.name === 'Belal' && r.content.text === 'Reel text 11', [r.url, r.author.name, r.content.text]);
  await page.evaluate(() => document.querySelector('.caption').remove());
  const bare = await save(page, '.reel:nth-child(1)');
  check('a reel without a caption has no text, not its like count', bare.content.text === '' && bare.metadata.engagement.likes === 81400, [bare.content.text, bare.metadata.engagement]);
  await shot(page, 'reel'); await page.close();
}
{ // A post on its own page has no numbered wrapper
  const page = await open('/mo/posts/105', `<div id="single">${post(5).replace(' aria-posinset="5"', '')}</div>`, { dark: true });
  check('single post page: one button, dark style', (await counts(page, '#single'))[0] === 1 && !!(await page.$('.social-saver-btn.on-dark')));
  await shot(page, 'dark'); await page.close();
}
{ // X: one button per post in its action row
  const page = await browser.newPage();
  const tweet = `<article data-testid="tweet"><div data-testid="tweetText">Hello</div><div role="group">x</div></article>`;
  await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: `<body>${tweet}${tweet}</body>` }));
  await page.goto('https://x.com/home');
  await page.evaluate(() => { window.chrome = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ success: true, data: { enabled: true } }) } }; });
  await page.addScriptTag({ content: js });
  await page.waitForTimeout(400);
  await page.evaluate(async () => { for (let i = 0; i < 6; i++) { document.querySelectorAll('[data-testid="tweetText"]').forEach((t) => (t.innerHTML = '<b>' + i + '</b>')); await new Promise((r) => setTimeout(r, 300)); } });
  check('X: one button per post', JSON.stringify(await counts(page, 'article')) === '[1,1]', await counts(page, 'article'));
  await page.close();
}
await browser.close();
console.log(failed ? `${failed} FAILED` : 'PASS');
process.exit(failed ? 1 : 0);
