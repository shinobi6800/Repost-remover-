const express = require('express');
const path = require('path');
const tt = require('./tiktok');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: true }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

const state = {
  username: '',
  profile: null,
  reposts: [],
  job: { type: null, running: false, stop: false, progress: '' },
  log: [],
};

function log(msg) {
  state.log.push(`${new Date().toLocaleTimeString()}  ${msg}`);
  if (state.log.length > 100) state.log.shift();
  console.log(msg);
}

function runJob(type, fn) {
  state.job = { type, running: true, stop: false, progress: '' };
  fn()
    .catch((e) => log(`${type} error: ${e.message.split('\n')[0]}`))
    .finally(() => {
      state.job.running = false;
      state.job.progress = '';
      log(`${type} finished`);
    });
}

const back = (res, msg) => res.redirect('/' + (msg ? `?msg=${encodeURIComponent(msg)}` : ''));

app.get('/', async (req, res) => {
  const counts = { pending: 0, removed: 0, failed: 0 };
  state.reposts.forEach((r) => { counts[r.status]++; });
  res.render('index', {
    state,
    counts,
    browserOpen: tt.isOpen(),
    loggedIn: await tt.isLoggedIn(),
    flash: req.query.msg || null,
  });
});

app.post('/browser/open', async (req, res) => {
  try {
    await tt.openBrowser();
    log('Browser opened');
    back(res, 'Browser opened. Log in to TikTok in that window if needed.');
  } catch (e) {
    back(res, `Could not open browser: ${e.message.split('\n')[0]}`);
  }
});

app.post('/browser/close', async (req, res) => {
  if (state.job.running) return back(res, 'Wait for the current job to finish (or stop it) first.');
  await tt.closeBrowser();
  log('Browser closed');
  back(res, 'Browser closed.');
});

app.post('/scan', (req, res) => {
  const username = (req.body.username || '').trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9._]{2,24}$/.test(username)) return back(res, 'Invalid username.');
  if (!tt.isOpen()) return back(res, 'Open the browser first.');
  if (state.job.running) return back(res, 'A job is already running.');

  state.username = username;
  state.profile = null;
  state.reposts = [];
  log(`Scanning @${username}`);

  runJob('scan', async () => {
    const { profile, reposts } = await tt.scanReposts(username, {
      onProgress: (p) => { state.job.progress = p; },
      shouldStop: () => state.job.stop,
    });
    state.profile = profile;
    state.reposts = reposts;
    log(`Found ${reposts.length} reposts`);
  });
  back(res);
});

app.post('/remove', async (req, res) => {
  if (state.job.running) return back(res, 'A job is already running.');
  if (!(await tt.isLoggedIn())) return back(res, 'Not logged in. Log in inside the opened browser window first.');

  const selected = new Set([].concat(req.body.urls || []));
  const targets = state.reposts.filter((r) => selected.has(r.url) && r.status !== 'removed');
  if (!targets.length) return back(res, 'Nothing selected.');

  log(`Removing ${targets.length} reposts`);
  runJob('remove', async () => {
    let fails = 0;
    let done = 0;
    for (const r of targets) {
      if (state.job.stop) { log('Stopped by user'); break; }
      state.job.progress = `${done}/${targets.length}`;
      try {
        await tt.removeRepost(r.url);
        r.status = 'removed';
        r.error = null;
        fails = 0;
        log(`Removed ${r.url}`);
      } catch (e) {
        r.status = 'failed';
        r.error = e.message.split('\n')[0];
        fails++;
        log(`Failed ${r.url}: ${r.error}`);
        if (fails >= 3) {
          log('3 failures in a row. Stopping (rate limit or outdated selector).');
          break;
        }
      }
      done++;
      await sleep(rand(4000, 8000));
    }
  });
  back(res);
});

app.post('/stop', (req, res) => {
  if (state.job.running) {
    state.job.stop = true;
    log('Stop requested');
  }
  back(res);
});

app.listen(3000, '127.0.0.1', () => {
  console.log('TikTok Repost Cleaner running at http://127.0.0.1:3000');
});