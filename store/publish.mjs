// Uploads social-media-saver-<version>.zip to the Chrome Web Store and submits it for
// review, when public/manifest.json has a newer version than the store. Run by
// .github/workflows/release.yml. API: https://developer.chrome.com/docs/webstore/using-api
import fs from 'node:fs';

const { CWS_TOKEN, CWS_PUBLISHER_ID, CWS_ITEM_ID, SUBMIT_ONLY } = process.env;
const API = process.env.CWS_API || 'https://chromewebstore.googleapis.com';
const POLL_MS = Number(process.env.POLL_MS || 5000);
for (const [k, v] of Object.entries({ CWS_TOKEN, CWS_PUBLISHER_ID, CWS_ITEM_ID })) {
  if (!v) { console.error(`::error::${k} is not set. See "Automatic publishing" in README.md.`); process.exit(1); }
}
const root = new URL('../', import.meta.url);
const { version } = JSON.parse(fs.readFileSync(new URL('public/manifest.json', root), 'utf8'));
const item = `v2/publishers/${CWS_PUBLISHER_ID}/items/${CWS_ITEM_ID}`;

async function call(method, path, body, type) {
  const res = await fetch(`${API}/${path}`, {
    method, body, headers: { Authorization: `Bearer ${CWS_TOKEN}`, ...(type && { 'Content-Type': type }) }
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path.split(':').pop()} failed (HTTP ${res.status}): ${text}`);
  return text ? JSON.parse(text) : {};
}
const newer = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const versionOf = (r) => (r?.distributionChannels || []).map(c => c.crxVersion).filter(Boolean)
  .reduce((m, v) => (newer(v, m) ? v : m), '0');

async function main() {
  const status = await call('GET', `${item}:fetchStatus`);
  const live = versionOf(status.publishedItemRevisionStatus);
  const sent = status.submittedItemRevisionStatus;
  const sentVersion = versionOf(sent);
  console.log(`manifest ${version}; live ${live}; last submitted ${sentVersion} (${sent?.state || 'none'})`);

  if (SUBMIT_ONLY !== 'true') {
    if (!newer(version, live) || (sent && !newer(version, sentVersion))) {
      if (['REJECTED', 'CANCELLED'].includes(sent?.state) && newer(version, live)) {
        console.log(`::warning::${sentVersion} was ${sent.state.toLowerCase()}. Raise the version in public/manifest.json to send a new one.`);
      } else console.log('The store already has this version. Nothing to send.');
      return;
    }
    // The store takes one submission at a time, so the newest version replaces a waiting one.
    if (sent?.state === 'PENDING_REVIEW') {
      console.log(`Withdrawing ${sentVersion}, still waiting for review.`);
      await call('POST', `${item}:cancelSubmission`);
    }
    const zip = fs.readFileSync(new URL(`social-media-saver-${version}.zip`, root));
    let { uploadState: state } = await call('POST', `upload/${item}:upload`, zip, 'application/zip');
    for (let i = 0; state === 'IN_PROGRESS' && i < 60; i++) {
      await new Promise(r => setTimeout(r, POLL_MS));
      state = (await call('GET', `${item}:fetchStatus`)).lastAsyncUploadState;
    }
    if (state !== 'SUCCEEDED') throw new Error(`Upload ended as ${state}.`);
    console.log(`Uploaded ${version}.`);
  }
  const done = await call('POST', `${item}:publish`, '{}', 'application/json');
  for (const w of done.warningInfo?.warnings || []) console.log(`::warning::${w.reason}: ${w.description}`);
  console.log(`Submitted. State: ${done.state}. It goes live by itself once Google approves it.`);
}
main().catch(e => { console.error('::error::' + e.message.replace(/\s*\n\s*/g, ' ')); process.exit(1); });
