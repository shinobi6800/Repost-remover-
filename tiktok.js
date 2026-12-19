const { chromium } = require('playwright');
const path = require('path');

const PROFILE_DIR = path.join(__dirname, 'tiktok-profile');

const REPOST_TAB = '[data-e2e="repost-tab"], [role="tab"]:has-text("Reposts"), p:has-text("Reposts")';
const GRID_ITEM = '[data-e2e="user-post-item"]';
const SHARE_BTN = '[data-e2e="share-icon"], [data-e2e="browse-share"], button[aria-label*="Share" i]';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ctx = null;

function isOpen() {
  return ctx !== null;
}

async function openBrowser() {
  if (ctx) return;
  ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: { width: 1280, height: 900 },
  });
  ctx.on('close', () => { ctx = null; });
  const page = await getPage();
  await page.goto('https://www.tiktok.com/', { waitUntil: 'domcontentloaded' });
}

async function closeBrowser() {
  if (!ctx) return;
  const c = ctx;
  ctx = null;
  await c.close().catch(() => {});
}

async function isLoggedIn() {
  if (!ctx) return false;
  try {
    const cookies = await ctx.cookies('https://www.tiktok.com');
    return cookies.some((c) => c.name === 'sessionid');
  } catch {
    return false;
  }
}

async function getPage() {
  const existing = ctx.pages().find((p) => !p.isClosed());
  return existing || ctx.newPage();
}

async function scanReposts(username, { onProgress = () => {}, shouldStop = () => false } = {}) {
  if (!ctx) throw new Error('Browser is not open');
  const page = await getPage();

  await page.goto(`https://www.tiktok.com/@${username}`, { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  const profile = await page.evaluate(() => {
    const t = (sel) => document.querySelector(sel)?.textContent?.trim() || null;
    return {
      username: t('[data-e2e="user-title"]'),
      nickname: t('[data-e2e="user-subtitle"]'),
      following: t('[data-e2e="following-count"]'),
      followers: t('[data-e2e="followers-count"]'),
      likes: t('[data-e2e="likes-count"]'),
      bio: t('[data-e2e="user-bio"]'),
      avatar: document.querySelector('[data-e2e="user-avatar"] img')?.src || null,
    };
  });

  await page.locator(REPOST_TAB).first().click({ timeout: 8000 });
  await sleep(2500);

  try {
    await page.locator(GRID_ITEM).first().waitFor({ timeout: 10000 });
  } catch {
    return { profile, reposts: [] };
  }

  let last = 0;
  let stable = 0;
  for (let i = 0; i < 300 && stable < 4; i++) {
    if (shouldStop()) break;
    const n = await page.locator(GRID_ITEM).count();
    onProgress(`${n} reposts loaded`);
    stable = n === last ? stable + 1 : 0;
    last = n;
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(1500);
  }

  const items = await page.$$eval(GRID_ITEM, (els) =>
    els
      .map((el) => {
        const a = el.querySelector('a');
        const img = el.querySelector('img');
        const views = el.querySelector('[data-e2e="video-views"]');
        return {
          url: a ? a.href : null,
          thumb: img ? img.src : null,
          caption: img ? img.alt : '',
          views: views ? views.textContent.trim() : null,
        };
      })
      .filter((x) => x.url)
  );

  const seen = new Set();
  const reposts = items
    .filter((x) => (seen.has(x.url) ? false : seen.add(x.url)))
    .map((x) => ({ ...x, status: 'pending', error: null }));

  return { profile, reposts };
}

async function removeRepost(url) {
  if (!ctx) throw new Error('Browser is not open');
  const page = await getPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await sleep(3000);
    const share = page.locator(SHARE_BTN).first();
    await share.hover({ timeout: 8000 });
    await sleep(800);
    await page.getByText(/remove repost/i).first().click({ timeout: 5000 });
  } catch (err) {
    await page.screenshot({ path: path.join(__dirname, `error-${Date.now()}.png`) }).catch(() => {});
    throw err;
  }
}

module.exports = { isOpen, openBrowser, closeBrowser, isLoggedIn, scanReposts, removeRepost };