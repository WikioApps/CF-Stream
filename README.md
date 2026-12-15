# CF Stream tg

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

1. Clone the repository and run `npm ci`. Change the Worker name in `cloudflare.config.ts` if needed.
2. Create a private `.dev.vars` file with the settings below. The repository ignores this file.
3. Run `npx cf auth login`, then `npm run deploy -- --secrets-file .dev.vars`. Cloudflare prints the public Worker address.
4. Run `npm run webhook -- https://your-worker.workers.dev` with that address. The command registers the three update types, preserves pending updates and checks Telegram’s reply.
5. Send `/id` to the bot, then open `/start`. An owner can run `/menu` to refresh the Telegram command menu.

| Secret           | Value                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `TELEGRAM_TOKEN` | Bot token from BotFather                                                                                     |
| `OWNER_IDS`      | Your numeric Telegram user ID. Separate multiple IDs with commas.                                            |
| `SECRET`         | A long random string of letters and digits. The Worker uses it to verify the webhook and sign archive links. |
| `DUMP_CHAT_ID`   | Optional group or channel for one activity summary per request                                               |

For local development, run `npm run dev`. For GitHub deployments, use `npm run build` as the build command and `npx cf deploy --prebuilt` as the deploy command. Keep the three required secrets in the Worker's **Settings → Variables and Secrets**. Register the webhook once per bot address or secret change.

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
- `src/telegram.js`, `src/bot-api.js` and `src/admin.js` handle bot messages, Telegram calls and owner commands.
- `src/archives/` reads archive formats. `src/origin.js` and `src/media.js` handle HTTP ranges and downloads.
- `src/catalog.js` stores file indexes. `src/access.js` manages permissions, signed links and duplicate Telegram updates.
- `src/config.js` contains the link lifetime, cache period and request limits.
