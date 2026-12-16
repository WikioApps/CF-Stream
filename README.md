# CF Stream

Paste a direct archive link to browse files, play a video or download a single entry. The website works on its own. Connect a Telegram bot whenever you want to open links from chats.

## Run locally

Use Node.js 24.22 or later in the 24.x series. No environment file is required.

```sh
npm ci
npm run dev
```

Open the address printed in the terminal. Paste a direct link and select **Open archive**. For a split archive, use **Add part** or paste the links together in order, one per line. Select **Full guide** for the walkthrough and troubleshooting. Run `npm test` to build the production Worker and exercise it in Miniflare with local SQLite storage and simulated file and Telegram services.

## Deploy to Cloudflare

1. Check `name` and `productionOrigin` in `cloudflare.config.ts`. The current values target `cf-stream.richapis.workers.dev`. For a different Worker, use its own name and public HTTPS origin.
2. With Cloudflare Builds, use `npm run build` for the build command and `npm run deploy:production` for production deployment. From a local checkout, run `npx cf auth login` after `npm ci` and use the same build and deployment commands.
3. Enable the public address under **Settings → Domains & Routes**. Open the homepage and try a direct link. Cloudflare provisions both SQLite Durable Objects during deployment.

Access is public. Anyone can submit a link and anyone with a signed link can read the archive until it expires. Requests and transfers count toward your Cloudflare and file host usage. Monitor usage and apply rate limits at the edge if needed.

## Connect Telegram later

Add `TELEGRAM_TOKEN` as a Worker **secret** under **Settings → Variables and Secrets**, then save and deploy. Only the token is required. Existing installations can also use `BOT_TOKEN`. An optional custom webhook secret must be saved as a secret, never as a plain-text variable. The bot works in private chats and groups without approvals.

The production deploy starts the webhook monitor. Visiting the live homepage also starts it. It checks for a token every five minutes and registers the webhook and command menus on the production origin. Local development and preview builds skip registration. Visit `/telegram` on the production site to check status.

- `waiting_for_token` means the website is ready and Telegram is optional.
- `registered` means Telegram confirmed the webhook. Use `/connect` to open the bot.
- `connected_elsewhere` means the token already points to another URL. To move it deliberately, set the same secrets locally in `.dev.vars` and run `npm run webhook -- https://your-worker.workers.dev`.

| In Telegram | Action |
| --- | --- |
| Private chat | Paste a link. Send up to ten links together for separate archives. |
| Group | Reply to a message with `/open` or send `/open URL`. |
| Split archive | Tap `/parts` and reply with all the links in order, one per line. |
| Instructions | Use `/start` or `/help`. |

## Archive and player limits

The host must serve HTTP byte ranges without requiring cookies or sign-in. Plain TAR and unencrypted, stored files in ZIP, 7z and RAR support seeking. Add up to ten parts for a split archive. The browser shows up to 8,000 available files, 60 per page. Large archives can hit a scan limit and return a partial list.

ZIP Deflate entries play from the beginning. The browser reads only the selected entry, checks its size and CRC, and can save the extracted file. Seeking, external player links and playback resume require **Store** mode. Deflate needs service workers and gzip decompression support. Entries over 4 GiB or with unusually high expansion ratios are skipped.

For public Pixeldrain ZIPs, the browser checks the official API directly. The host may restrict playback or third-party downloads. If you can download the archive, use **Open a saved ZIP** or visit `/local`. Local mode reads stored ZIP entries from your device without an upload or a share link. Extract compressed or encrypted local files with an archive app.

## Watching videos

1. Select **Play** beside the file. **Browser** uses the device’s own media controls. Switch to **Movi** under **Player** for more codecs and embedded tracks. Seekable files keep their position when switching players. Compressed ZIP videos restart.
2. Use **Audio** and **Subtitles** below the video. If the browser hides tracks, choose **Find tracks in Movi…**. Available languages depend on the file. Movi supports embedded text such as SubRip in MKV and timed text in MP4. Some codecs still need an external player.
3. For a separate subtitle file in the archive, locate it with **Search files** or **Load more files**, then select it under **Subtitles → From archive**. Only the selected file is fetched.
4. **Add subtitles** reads a file on your device without uploading it. SRT, WebVTT, ASS and SSA files are displayed as plain text, up to 2 MB or 10,000 cues. Adjust the timing of added files in half-second steps. Choose **Off** to hide them. Opening another video clears the added track.

## Sharing and privacy

Signed links last up to 12 hours and survive routine deployments. For presigned R2 and S3 links the earliest host deadline takes precedence. Resubmitting a CF Stream link keeps its original expiry. Share links only with people you trust to browse the entire archive.

The Worker keeps source URLs and indexes for up to one day after submission and streams file bytes on demand. The original source must remain available. Recent archives are kept for this tab in session storage. Playback positions and theme preferences stay in local storage.

## Code map

- `src/index.js` routes web and Telegram requests. `src/access.js` signs links and deduplicates updates.
- `src/telegram.js` handles chat interactions. `src/webhook.js` handles the Telegram API and registration.
- `src/web/` contains the page templates. `public/assets/` contains browser code, styles and the favicon.
- `src/archives/` reads file formats. `src/catalog.js` caches indexes. `src/origin.js` and `src/media.js` handle range requests and transfers.
