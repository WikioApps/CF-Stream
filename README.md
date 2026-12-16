# CF Stream

Open a ZIP, 7z, RAR or TAR link in Telegram and choose a file to watch or download. The bot sends one archive card. The website shows the file list, size and download button for each entry.

[Open CF Stream](https://cf-stream.richapis.workers.dev/) · [Try the sample archive](https://cf-stream.richapis.workers.dev/demo) · [Open the Telegram bot](https://cf-stream.richapis.workers.dev/connect)

## Open an archive

| What you have                   | What to send                             |
| ------------------------------- | ---------------------------------------- |
| One archive in a private chat   | Paste its direct download link           |
| Several parts of one archive    | `/zipparts URL1 URL2`                    |
| Separate archives               | `/zipextracted URL1 URL2`                |
| Links already posted in a group | Reply to the message with either command |

The host must allow HTTP byte ranges. ZIP, 7z and RAR entries must be stored without compression or encryption. Plain TAR works too. An archive can contain a mix of files. The browser lists the ones it can open and shows how many were skipped.

Opening a 10 GB ZIP reads its directory and a few headers. Downloading a 700 MB file then transfers about 700 MB from the source through Cloudflare to your device. Seeking and buffering can make extra requests. The original host needs to stay online.

## Use the player

Choose **Play** beside a video. The standard player supports seeking, playback speed, screen fit and local SRT, VTT, ASS or SSA subtitles. If the video has an audio track your browser cannot play, choose **Compatibility player** or **External player**. The compatibility player loads from your Worker when selected. **Download** saves the original bytes and supports resume.

## Host your own

Use Node.js 24.22 or newer in the 24.x series and a Cloudflare account. The project runs on Workers Free within the plan limits. Cloudflare creates the two SQLite-backed Durable Object namespaces when you deploy.

### Deploy the website

1. Connect this repository to your Worker in Cloudflare. Set the build command to `npm run build` and the production deploy command to `npm run deploy:production`. This uploads the build and starts the Telegram monitor on the live site. Turn on the Worker's public address under **Settings → Domains & Routes**.
2. The homepage, sample video and sample downloads work immediately, including on a fresh installation with no Telegram settings. For a fork, set `name` and `productionOrigin` in `cloudflare.config.ts` to your own Worker name and public HTTPS address before connecting a bot. This repository already points to `https://cf-stream.richapis.workers.dev`.
3. To deploy from your computer, run `npm ci`, `npx cf auth login`, `npm run build` and `npm run deploy:production`. Use `npm run dev` for a local preview.

### Connect Telegram when you are ready

Open the Worker's **Settings → Variables and Secrets**. Add `TELEGRAM_TOKEN` as a **Secret** using your BotFather token, then save and deploy the change. Existing Worker secrets are picked up automatically. The build does not need a copy of them.

| Setting | When to add it |
| --- | --- |
| `TELEGRAM_TOKEN` | Connects the bot. `BOT_TOKEN` also works. |
| `OWNER_IDS` | Enables private archive requests and owner commands. Send `/id` to the bot to find your ID. Separate multiple IDs with commas. `ALLOWED_IDS` also works. |
| `SECRET` | Optional. Keep your existing secret if you have one. Otherwise the Worker derives the webhook secret from the bot token and uses a separate key for archive links. |
| `DUMP_CHAT_ID` | Optional group or channel for one activity summary per request. |

The deploy command starts a Durable Object alarm. If you deploy directly with `npx cf deploy --prebuilt`, opening the live homepage once also starts it. The alarm survives deployments and wakes up every five minutes, even with the website closed. Once it finds a token for the live release, it registers `/telegram` and keeps pending Telegram messages. After registration it checks with Telegram once a day. Preview builds skip registration. This uses no account Cron Trigger slot.

Open `/telegram` in your browser to check setup. `monitoring: true` means the alarm is armed. `waiting_for_token` means you can add your bot token whenever you are ready. `registered` means Telegram confirmed the webhook for this release. `retrying` means the Worker will try again automatically.

If this token already delivers messages to another address, the Worker leaves that bot connection alone. To move it intentionally, run `npm run webhook -- https://your-worker.workers.dev` on a machine with `TELEGRAM_TOKEN` and the same optional `SECRET` as the Worker. For normal deployments the Worker registers the webhook itself.

### If an existing Worker reports a deployment conflict

A successful build creates the bundle. An upload stopped by Cloudflare’s conflict check leaves production on its previous version. For a Worker last edited through the Dashboard or script API, use a signed-in terminal for the first deployment from this repository. Run `npm ci`, `npx cf auth login`, `npm run build` and `npx cf deploy --prebuilt`. Review the proposed replacement for your Worker and confirm it when the account, code and settings match. Future Git deployments can use the standard production deploy command above.

## Access and cache

Archive links work for 12 hours by default. The cache keeps file names, offsets and source details for up to 28 days after a source is submitted. Video and download bytes flow through the Worker. Sources with an ETag or last-modified date are checked on transfer. Other sources have their index refreshed after an hour.

The cache survives ordinary Worker restarts. A deployment starts a fresh cache. An owner can do the same with `/resetcache` and its confirmation button. Both actions retire previous links, approvals, blocks and custom limits. Owner IDs come from the Worker secret. Retired archive rows expire automatically. No Workers KV namespace is needed.

| Owner task                | Commands                                                                    |
| ------------------------- | --------------------------------------------------------------------------- |
| Review access             | `/pending`, `/list`, `/blocked`, `/groups`                                  |
| Allow or block an account | `/allow ID`, `/block ID`, `/unblock ID`                                     |
| Manage a group            | `/allowgroup -ID`, `/blockgroup -ID`                                        |
| Set limits                | `/limit ID links=3 hours=12 daily=5` or `/limit ID hosts=files.example.com` |
| Clear limits              | `/limit ID off`                                                             |
| Change the archive card   | `/linkmode compact` or `/linkmode details`                                  |
| Inspect settings          | `/cache`, `/admin`, `/dump`                                                 |

Daily limits reset at midnight UTC. A group link checks the user who requested it and the group where it was issued.

## Where to edit

- `src/web/` contains the landing page, archive browser, player controls and the sample film.
- `src/telegram.js`, `src/bot-api.js` and `src/admin.js` handle bot messages, Telegram calls and owner commands. `src/webhook.js` registers the live webhook.
- `src/archives/` reads archive formats. `src/origin.js` and `src/media.js` handle HTTP ranges and downloads.
- `src/catalog.js` stores file indexes. `src/access.js` manages permissions, signed links and duplicate Telegram updates.
- `src/config.js` contains the link lifetime, cache period and request limits.
