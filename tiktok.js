const { chromium } = require('playwright');
const path = require('path');

const PROFILE_DIR = path.join(__dirname, 'tiktok-profile');

const REPOST_ITEM = '[data-e2e="user-repost-item"]';
const REPOST_LINK = `${REPOST_ITEM} a[href*="/video/"]`;

const REPOST_ICON_SELECTORS = [
  '[data-e2e="repost-icon"]',
  '[data-e2e="browse-repost"]',
  '[data-e2e*="repost" i]:not([data-e2e="repost-tab"]):not([data-e2e*="item"]):not([data-e2e*="list"])',
  '[aria-label*="repost" i]',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ctx = null;
let currentUser = null;
let lastScrollY = 0;

function isOpen() {
  return ctx !== null;
}

async function openBrowser() {
  if (ctx) return;
  ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chrome',
    headless: false,
    viewport: null,
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled'],
  });
  ctx.on('close', () => { ctx = null; });
  const page = await getPage();
  await page.goto('https://www.tiktok.com/login', { waitUntil: 'domcontentloaded' });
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

async function clickRepostsTab(page) {
  const candidates = [
    page.locator('[data-e2e="repost-tab"]'),
    page.getByRole('tab', { name: /^reposts?$/i }),
    page.locator('[role="tab"]:has-text("Reposts")'),
  ];
  for (const c of candidates) {
    if ((await c.count()) > 0) {
      await c.first().click({ timeout: 8000 });
      return true;
    }
  }
  return false;
}

async function debugDump(page) {
  const file = path.join(__dirname, 'debug-reposts.png');
  await page.screenshot({ path: file }).catch(() => {});
  const info = await page.evaluate((sel) => ({
    url: location.href,
    repostItems: document.querySelectorAll(sel).length,
    tabs: [...document.querySelectorAll('[role="tab"]')].map((e) => e.textContent.trim()),
  }), REPOST_ITEM);
  console.log('--- DEBUG (0 reposts found) ---');
  console.log(JSON.stringify(info, null, 2));
  console.log(`Screenshot saved: ${file}`);
}

function readItems(page) {
  return page.$$eval(REPOST_ITEM, (els) =>
    els
      .map((el) => {
        const a = el.querySelector('a[href*="/video/"]');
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
}

async function scanReposts(username, { limit = 300, onProgress = () => {}, shouldStop = () => false } = {}) {
  if (!ctx) throw new Error('Browser is not open');
  const page = await getPage();

  await page.goto(`https://www.tiktok.com/@${username}`, { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  const raw = await page.evaluate(() => {
    const t = (sel) => document.querySelector(sel)?.textContent?.trim() || null;
    return {
      title: t('[data-e2e="user-title"]'),
      subtitle: t('[data-e2e="user-subtitle"]'),
      following: t('[data-e2e="following-count"]'),
      followers: t('[data-e2e="followers-count"]'),
      likes: t('[data-e2e="likes-count"]'),
      bio: t('[data-e2e="user-bio"]'),
      avatar: document.querySelector('[data-e2e="user-avatar"] img')?.src || null,
    };
  });
  const same = (a) => (a || '').toLowerCase() === username.toLowerCase();
  const profile = {
    username,
    nickname: same(raw.title) ? raw.subtitle : raw.title,
    following: raw.following,
    followers: raw.followers,
    likes: raw.likes,
    bio: raw.bio,
    avatar: raw.avatar,
  };

  if (!(await clickRepostsTab(page))) {
    await debugDump(page);
    return { profile, reposts: [] };
  }
  await sleep(3000);

  try {
    await page.locator(REPOST_LINK).first().waitFor({ state: 'attached', timeout: 10000 });
  } catch {
    await debugDump(page);
    return { profile, reposts: [] };
  }

  const found = new Map();
  let stable = 0;
  for (let i = 0; i < 2000 && stable < 5 && found.size < limit; i++) {
    if (shouldStop()) break;
    const before = found.size;
    for (const it of await readItems(page)) {
      if (!found.has(it.url)) found.set(it.url, it);
    }
    onProgress(`${Math.min(found.size, limit)} / ${limit} reposts loaded`);
    stable = found.size === before ? stable + 1 : 0;
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(1500);
  }

  const reposts = [...found.values()]
    .slice(0, limit)
    .map((x) => ({ ...x, status: 'pending', error: null }));
  return { profile, reposts };
}

// ---------- removal (works from the Reposts tab, no direct video page loads) ----------

async function prepareRepostsTab(username) {
  if (!ctx) throw new Error('Browser is not open');
  currentUser = username;
  lastScrollY = 0;
  const page = await getPage();
  await page.goto(`https://www.tiktok.com/@${username}`, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  if (!(await clickRepostsTab(page))) throw new Error('Reposts tab not found');
  await sleep(3000);
  await page.locator(REPOST_LINK).first().waitFor({ state: 'attached', timeout: 10000 });
}

async function onRepostGrid(page) {
  if (/\/video\//.test(page.url())) return false;
  return (await page.locator(REPOST_ITEM).count()) > 0;
}

async function searchGrid(page, link, startY) {
  await page.evaluate((y) => window.scrollTo(0, y), startY);
  await sleep(700);
  let lastY = -1;
  let sameCount = 0;
  for (let i = 0; i < 400; i++) {
    if ((await link.count()) > 0) return true;
    const y = await page.evaluate(() => { window.scrollBy(0, 1200); return window.scrollY; });
    await sleep(800);
    sameCount = y === lastY ? sameCount + 1 : 0;
    if (sameCount >= 4) return false;
    lastY = y;
  }
  return false;
}

async function findInGrid(page, id) {
  const link = page.locator(`${REPOST_ITEM} a[href*="${id}"]`).first();
  if ((await link.count()) > 0) return link;
  if (await searchGrid(page, link, Math.max(0, lastScrollY - 2400))) return link;
  if (await searchGrid(page, link, 0)) return link;
  return null;
}

async function closeModal(page) {
  for (let i = 0; i < 2; i++) {
    if (!/\/video\//.test(page.url())) return;
    await page.keyboard.press('Escape');
    await sleep(900);
  }
  if (/\/video\//.test(page.url())) {
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(2000);
  }
}

async function findRepostIcon(page) {
  for (const sel of REPOST_ICON_SELECTORS) {
    const loc = page.locator(sel);
    const n = await loc.count();
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      if (await el.isVisible().catch(() => false)) return el;
    }
  }
  return null;
}

// The repost button is a toggle: yellow = currently reposted.
async function isReposted(icon) {
  return icon.evaluate((root) => {
    const yellow = (c) => {
      const m = (c || '').match(/[\d.]+/g);
      if (!m || m.length < 3) return false;
      const [r, g, b] = m.map(Number);
      const a = m.length > 3 ? Number(m[3]) : 1;
      return a > 0 && r > 200 && g > 140 && g < 235 && b < 110;
    };
    const els = [root, root.parentElement, root.parentElement?.parentElement, ...root.querySelectorAll('*')].filter(Boolean);
    return els.some((el) => {
      const cs = getComputedStyle(el);
      return yellow(cs.backgroundColor) || yellow(cs.fill) || yellow(cs.color);
    });
  });
}

async function debugRepostIcon(page) {
  const info = await page.evaluate(() => ({
    url: location.href,
    e2e: [...new Set([...document.querySelectorAll('[data-e2e]')].map((e) => e.getAttribute('data-e2e')))],
    aria: [...new Set([...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')))],
  }));
  console.log('--- DEBUG (repost icon) ---');
  console.log(JSON.stringify(info, null, 2));
}

async function removeRepost(url) {
  if (!ctx) throw new Error('Browser is not open');
  if (!currentUser) throw new Error('Call prepareRepostsTab first');
  const page = await getPage();
  const id = (url.match(/\/video\/(\d+)/) || [])[1];
  if (!id) throw new Error('Bad video URL');

  try {
    if (!(await onRepostGrid(page))) await prepareRepostsTab(currentUser);

    const link = await findInGrid(page, id);
    if (!link) throw new Error('Not found in Reposts grid');

    await link.scrollIntoViewIfNeeded();
    lastScrollY = await page.evaluate(() => window.scrollY);
    await link.click({ timeout: 5000 });
    await page.waitForURL(new RegExp(id), { timeout: 10000 });
    await sleep(3000);

    const gone = page.getByText(/video currently unavailable|this video is private|couldn.t find this video/i).first();
    if (await gone.isVisible().catch(() => false)) {
      throw new Error('UNAVAILABLE: video deleted or private');
    }

    const icon = await findRepostIcon(page);
    if (!icon) {
      await debugRepostIcon(page);
      throw new Error('Repost icon not found');
    }

    if (!(await isReposted(icon))) {
      throw new Error('Icon not yellow: not reposted (or color not detected). Skipped to avoid reposting.');
    }

    await icon.click({ timeout: 5000 });
    await sleep(1500);

    const menu = page.getByText(/remove repost/i).first();
    if (await menu.isVisible().catch(() => false)) {
      await menu.click({ timeout: 3000 });
      await sleep(1500);
    }

    const after = await findRepostIcon(page);
    if (after && (await isReposted(after))) {
      throw new Error('Still reposted after click');
    }
  } catch (err) {
    if (!err.message.startsWith('UNAVAILABLE')) {
      await page.screenshot({ path: path.join(__dirname, `error-${Date.now()}.png`) }).catch(() => {});
    }
    throw err;
  } finally {
    await closeModal(page).catch(() => {});
  }
}

module.exports = { isOpen, openBrowser, closeBrowser, isLoggedIn, scanReposts, prepareRepostsTab, removeRepost };