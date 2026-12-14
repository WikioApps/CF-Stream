# CF-Stream tg

A Telegram bot and Cloudflare Worker for playing or downloading individual files from remote ZIP, 7z, RAR and TAR archives. The source host must support HTTP byte ranges. Files inside the archive must be stored without compression or encryption to be served.

## Run locally

Use Node.js 24.22 or later in the 24.x series and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by the development server. For local bot credentials, put the values below in a private `.dev.vars` file.

| Setting | Purpose |
| --- | --- |
| `BOT_TOKEN` | Telegram bot token from BotFather |
| `ALLOWED_IDS` | Comma-separated numeric Telegram IDs of the bot owners |
| `SECRET` | Random alphanumeric secret for webhook verification and signed links |
| `DUMP_CHAT_ID` | Optional chat or channel ID for copies of source and generated links |

## Deploy to Cloudflare Workers

1. Run `npx cf auth login`. The Worker name and entry point are in `cloudflare.config.ts`.
2. For approved users, groups, limits and saved link mode, create or reuse a Workers KV namespace. Set the build environment variable `USERS_KV_ID` to its ID. The Worker receives the binding as `USERS`. Omit the ID for owner-only private chats. For an existing bot, use its existing namespace and signing secret.
3. Run `npm run deploy -- --dry-run` to validate the bundle. For a first deployment with the secrets from your private file, run `npm run deploy -- --secrets-file .dev.vars`. Later code-only deployments use `npm run deploy`.
4. Register the public HTTPS URL ending in `/telegram` with Telegram's `setWebhook`. Use the same `SECRET` as `secret_token` and enable `message`, `callback_query` and `my_chat_member` updates. Send `/id` to check bot delivery.

For deployments from GitHub through Workers Builds, select this repository and use `npm run deploy` as the deploy command. Configure Worker secrets under **Settings → Variables and Secrets** and set `USERS_KV_ID` in the build environment if using KV.

## Telegram commands

| Command | Purpose |
| --- | --- |
| `/zipparts URL1 URL2` | Treat links as parts of one split archive. `/zip` is an alias. |
| `/zipextracted URL1 URL2` | Process each link as a separate archive. |
| `/help` | Show the commands available in the current chat. |

The bot can also read links from the message you reply to. Signed player and download links default to 12 hours. Keep `PAID_PLAN` set to `false` for Workers Free.

## Where to edit

| Files | Responsibility |
| --- | --- |
| `src/index.js`, `src/config.js` | HTTP routes and editable defaults |
| `src/archives/` | One parser per format, multipart ordering and the archive index |
| `src/streaming/`, `src/http/` | Byte ranges, streaming, download names and headers |
| `src/auth/` | Signing and verification of existing and new links |
| `src/telegram/`, `src/telegram/admin/` | Webhook, user and group access, owner commands and link delivery |
| `src/player/standard/` | Plyr page, styles, playback, subtitles and seek gestures |
| `src/player/movi/` | Alternate browser player |

The player HTML, CSS and browser scripts are embedded into the two page responses. Run `npm test` to build the Worker and exercise the player pages, webhook and signed split-ZIP downloads.
