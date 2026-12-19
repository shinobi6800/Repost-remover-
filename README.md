# Repost-remover

A small Express server with an EJS web page for removing your own TikTok reposts in bulk. It runs locally and controls a real Chrome window using Playwright, so you log in to TikTok yourself and no password is ever stored or sent anywhere.

## How it works

1. The server opens Google Chrome with a saved profile folder.
2. You log in to TikTok in that window.
3. The page scans your Reposts tab and lists your reposts.
4. You choose how many to remove. For each one, the tool opens the video from your Reposts tab, clicks the yellow repost button to turn it off, and closes the video.
5. It waits a few seconds between removals to avoid rate limits.

## Requirements

- Node.js 18 or newer
- Google Chrome installed
- A TikTok account

## Setup

```bash
git clone <your-repo-url>
cd Repost-remover
npm install
```

## Run

```bash
node server.js
```

Then open:

```
http://127.0.0.1:3000
```

## Usage

1. Click **Open browser** and log in to TikTok in the Chrome window that opens. Refresh the page until it shows "Logged in to TikTok".
2. Enter your username and click **Scan reposts**. The default limit is 300 per scan.
3. Set the number to remove and click **Start removal**. Start with 1 to confirm it works on your account.
4. When a batch finishes, scan again to load the next batch. Removed reposts disappear from the top of the list.

If you have thousands of reposts, expect it to take a long time. Each removal takes roughly 10 seconds, and TikTok may rate limit you. If it stops with repeated failures, wait about an hour and continue.

## Project structure

```
server.js        Express routes and removal job loop
tiktok.js        Playwright logic (browser, scan, remove)
views/index.ejs  The web page
```

## Statuses

- pending: not processed yet
- removed: repost removed
- gone: the original video was deleted or made private, so it was skipped
- failed: something went wrong; see the message under the row and the newest `error-*.png` in the project folder

## Notes

- The server only listens on `127.0.0.1`. Do not expose it to a network, because it controls a logged-in browser.
- The login session is stored in the `tiktok-profile/` folder. Never commit it. It is listed in `.gitignore`.
- TikTok changes its page layout often. If scanning or removal stops working, the selectors at the top of `tiktok.js` are the first place to check.
- Using automation on your account may go against TikTok's terms of service. Use it at your own risk, and keep the delays as they are or longer.

## .gitignore

```
node_modules/
tiktok-profile/
error-*.png
debug-reposts.png
.DS_Store
```