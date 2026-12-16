import { html } from '../util.js';
import { LINK_HOURS, MAX_LINKS } from '../config.js';

const icon = (id) =>
  `<svg class="icon i-${id}" aria-hidden="true"><use href="/icons/ui.svg#${id}"/></svg>`;

function dialog(id, title, content) {
  return `<dialog id="${id}" aria-labelledby="${id}-title">
    <div class="bar"><h2 id="${id}-title">${title}</h2>
      <button class="square" data-close aria-label="Close">${icon('x')}</button>
    </div>
    ${content}
  </dialog>`;
}

const dialogs = [
  dialog(
    'recent',
    'Recent archives',
    `
    <div id="history"></div>
    <button id="clear" class="secondary" hidden>${icon('trash')} Clear history</button>`,
  ),
  dialog(
    'guide',
    'Opening an archive',
    `
    <h3>Use a direct download link</h3>
    <p>The link must download the file without a sign-in or preview page. The host must support HTTP byte ranges so we can read just the files you choose.</p>
    <h3>Check the format</h3>
    <p>Use plain TAR, or ZIP, RAR and 7z with compression set to Store. Encrypted and compressed files are skipped.</p>
    <h3>Have several parts?</h3>
    <p>Select <strong>Split archive</strong> and paste all the links in order, one per line. You can use up to ${MAX_LINKS} parts. Open unrelated archives separately.</p>`,
  ),
  dialog(
    'privacy',
    'Privacy &amp; links',
    `
    <p>Anyone with a CF Stream link can open the archive for up to ${LINK_HOURS} hours. A site update or an expired source link can end access sooner.</p>
    <p>The server keeps the source URLs and file index for up to a day. It fetches file content on demand.</p>
    <p>Recent archives stay in this tab. Clear them under Recent. Your browser also saves your theme and playback position.</p>`,
  ),
].join('');

function layout(title, content, bot, landing = false) {
  return `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="Stream video or download individual files from a ZIP, RAR, 7z or TAR link.">
  <title>${html(title)} · CF Stream</title>
  <link rel="icon" href="/assets/stream.svg" type="image/svg+xml">
  <link rel="preload" as="font" href="/fonts/dm-sans.woff2" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/style.css">
  <script src="/assets/browser.js"></script>
</head>
<body id="top" class="${landing ? 'landing' : 'workspace'}">
  <a class="skip" href="#main">Skip to content</a>
  <header>
    <nav class="shell bar" aria-label="Main">
      <a class="brand" href="/"><img src="/assets/stream.svg" alt="" width="42" height="39">CF Stream</a>
      <div class="nav">
        <button data-dialog="recent" aria-label="Recent archives" title="Recent archives">${icon('clock-counter-clockwise')}<span>Recent</span></button>
        <button data-dialog="guide" aria-label="Help" title="Help">${icon('question')}<span>Help</span></button>
        <button id="theme" class="square" aria-label="Dark mode" title="Change theme">${icon('moon')}${icon('sun')}</button>
        ${bot ? `<a class="telegram" href="/connect" aria-label="Open Telegram bot" title="Open Telegram bot">${icon('telegram-logo-fill')}<span>Telegram</span></a>` : ''}
      </div>
    </nav>
  </header>
  ${content}
  <footer class="shell bar">
    <span>${icon('clock')} Links expire after ${LINK_HOURS} hours</span>
    <button data-dialog="privacy">${icon('lock-simple')} Privacy</button>
  </footer>
  ${dialogs}
</body>
</html>`;
}

function scene(image, content) {
  return `<section class="scene">
    <div class="art" aria-hidden="true"><div class="object ${image}"></div></div>
    <div class="copy" data-step="${image}">${content}</div>
  </section>`;
}

export function home(bot) {
  const opener = `
    <h1>Stream from<br>archives<span>.</span></h1>
    <p>Play videos or save individual files without downloading the entire archive.</p>
    <form id="open" data-max="${MAX_LINKS}" autocomplete="off" novalidate>
      <div class="mode" role="group" aria-label="Archive type">
        <label><input type="radio" name="mode" value="single" checked>${icon('link-simple')} Single link</label>
        <label><input type="radio" name="mode" value="split" id="split">${icon('stack')} Split archive</label>
      </div>
      <div class="entry">
        <div class="field">
          <input id="source" type="url" placeholder="Paste a direct link" aria-label="Direct archive link"
            inputmode="url" autocapitalize="none" spellcheck="false" aria-describedby="feedback">
          <textarea id="parts" rows="3" placeholder="Paste one link per line, in order" aria-label="Archive part links"
            autocapitalize="none" spellcheck="false" aria-describedby="part-count feedback" hidden></textarea>
          <button id="paste" type="button" title="Paste from clipboard" aria-label="Paste from clipboard">${icon('clipboard')}</button>
          <button id="erase" type="button" class="square" aria-label="Clear links" hidden>${icon('x')}</button>
        </div>
        <div class="bar" id="part-count" hidden></div>
        <button id="submit" class="primary" type="submit">
          <span>Open archive</span>${icon('arrow-right')}${icon('spinner-gap')}
        </button>
      </div>
      <div id="feedback" role="alert"></div>
      <button class="formats" data-dialog="guide" type="button" aria-label="Supported formats and link requirements">
        Supports ZIP, RAR, 7z and TAR ${icon('info')}
      </button>
    </form>
    <noscript>Enable JavaScript to open an archive.</noscript>`;
  const browse = `
    <h2>Find the file<br>you need<span>.</span></h2>
    <p>Search by name or folder, then download just that file. For a split archive, paste all the links in order, one per line.</p>
    <div class="choices">
      <button class="primary" data-return="split">Open a split archive ${icon('stack')}</button>
      <button data-dialog="guide">Link requirements ${icon('info')}</button>
    </div>`;

  const watch = `
    <h2>Play in your<br>browser<span>.</span></h2>
    <p>Choose a video, adjust the speed or add subtitles. Your browser remembers where you paused so you can pick up where you left off.</p>
    <div class="choices">
      <button class="primary" data-return="open">Open an archive ${icon('arrow-up')}</button>
      <button data-dialog="recent">${icon('clock-counter-clockwise')} Recent archives</button>
    </div>`;

  return layout(
    'Stream from archives',
    `<main id="main">
      <div id="story" class="shell">
        ${scene('open', opener)}
        ${scene('browse', browse)}
        ${scene('watch', watch)}
      </div>
      <nav id="reel" aria-label="Archive walkthrough" hidden>
        <div class="shell bar">
          <button id="explore">${icon('arrow-down')}<span>Scroll to explore</span></button>
          <div class="pages">
            <span class="position" aria-live="polite">
              <span id="number">01</span><span class="progress" aria-hidden="true"></span><span class="sr"> of </span>03
            </span>
            <button id="prev" aria-label="Previous step">${icon('arrow-left')}</button>
            <button id="next" aria-label="Next step">${icon('arrow-right')}</button>
          </div>
        </div>
      </nav>
    </main>`,
    bot,
    true,
  );
}

const player = `
  <section id="watch" hidden aria-labelledby="filmname">
    <div class="bar">
      <h2 id="filmname"></h2><button id="close" class="square" aria-label="Close player">${icon('x')}</button>
    </div>
    <div id="screen"></div>
    <p id="playerstatus" role="status"></p>
    <div class="tools actions">
      <a id="savedl" class="secondary" download>${icon('download-simple')} Download</a>
      <a id="external" class="secondary">${icon('arrow-square-out')} External player</a>
      <button id="engine">Compatibility player</button>
    </div>
    <details>
      <summary>Player settings &amp; links</summary>
      <div class="tools" id="options">
        <label>Screen <select id="fit">
          <option value="contain">Fit</option><option value="cover">Crop</option><option value="fill">Stretch</option>
        </select></label>
        <label>Speed <select id="speed">
          <option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option>
        </select></label>
        <button id="subadd">Load subtitles</button>
        <input hidden type="file" id="subs" accept=".srt,.vtt,.ass,.ssa">
        <button id="suboff">Clear subtitles</button>
        <div>
          <button id="earlier" aria-label="Subtitles half a second earlier">−0.5 s</button>
          <output id="delay">0.0 s</output>
          <button id="later" aria-label="Subtitles half a second later">+0.5 s</button>
        </div>
      </div>
      <div class="tools">
        <button id="copy">${icon('copy')} Copy stream link</button>
        <button id="copydl">${icon('copy')} Copy download link</button>
      </div>
    </details>
  </section>`;

export function library(bot) {
  return layout(
    'Archive',
    `
  <main class="shell" id="main">
    <div class="bar back">
      <a href="/">${icon('arrow-left')} New archive</a>
      <button id="share">${icon('copy')} <span aria-live="polite">Copy archive link</span></button>
    </div>
    ${player}
    <section class="files" aria-labelledby="title">
      <div class="filehead bar">
        <div class="fileinfo">
          <div class="box">${icon('folder-open')}</div>
          <div>
            <h1 id="title" dir="auto">Reading archive…</h1>
            <div id="summary" role="status"></div>
          </div>
        </div>
        <label class="file-search">${icon('magnifying-glass')}
          <input id="find" type="search" maxlength="180" placeholder="Search files" aria-label="Search files" autocomplete="off">
        </label>
      </div>
      <div id="notice" role="status" hidden></div>
      <div id="filelist" aria-live="polite"></div>
      <button id="more" class="secondary" hidden>Load more files</button>
      <button id="retry" class="secondary" hidden>Try again</button>
    </section>
    <template id="row">
      <div class="filerow">
        <div class="fileicon">${icon('file')}</div>
        <div class="fname"><bdi></bdi><small dir="auto"></small></div><div class="size"></div>
        <div class="rowactions">
          <button class="secondary">${icon('play-fill')}Play</button>
          <a class="square" download>${icon('download-simple')}</a>
        </div>
      </div>
    </template>
  </main>`,
    bot,
  );
}

export function errorPage(title, message) {
  return layout(
    title,
    `<main id="main" class="shell error">
    ${icon('warning-circle')}<h1>${html(title)}</h1><p>${html(message)}</p>
    <a href="/" class="primary">Open an archive ${icon('arrow-right')}</a>
  </main>`,
  );
}
