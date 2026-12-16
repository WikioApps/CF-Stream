import { html } from '../util.js';
import { LINK_HOURS, MAX_LINKS, TICKET_VERSION } from '../config.js';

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
    'privacy',
    'Privacy &amp; links',
    `
    <p>Anyone with a CF Stream link can open the archive for up to ${LINK_HOURS} hours. If the file host removes the file or its link expires, access ends sooner.</p>
    <p>The server keeps source links and the file list for up to a day. It reads small sections to check the archive, then fetches files as you request them.</p>
    <p>Recent archives stay in this tab. Clear them under Recent. Your browser remembers your theme and playback position.</p>`,
  ),
].join('');

const help = [
  ['Which links work?', 'Use a direct download link for a ZIP (Store or Deflate), a plain TAR, or an uncompressed RAR or 7z. For public Pixeldrain ZIPs in Store mode, your browser connects directly to Pixeldrain to check access and read the files.'],
  ['Why can I download the whole archive but not stream it?', 'The file host must allow partial downloads. Videos compressed with ZIP Deflate can only play from the beginning. Download the individual video to skip ahead, or create an archive in Store mode for seeking.'],
  ['How do I open a split archive?', `Choose Split archive and paste all the links in order, one per line. Include each part once, up to ${MAX_LINKS} parts. Open separate archives one at a time.`],
  ['Why is the video silent or blank?', 'Some browsers can play the picture but not the audio in an MKV file. Try the compatibility player below the video, or open the stream in a player such as VLC.'],
  ['Who can open a shared link?', `Anyone who has it can browse the whole archive for up to ${LINK_HOURS} hours. A time limit set by the file host can shorten that window. Once it expires, submit a fresh download link.`],
].map(([question, answer]) => `<details><summary>${question}${icon('plus')}</summary><p>${answer}</p></details>`).join('') +
  `<a href="/local" class="secondary">${icon('folder-open')} Open a saved ZIP</a>`;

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
<body id="top" class="${landing ? 'landing' : 'workspace'}" data-version="${TICKET_VERSION}">
  <a class="skip" href="#main">Skip to content</a>
  <header>
    <nav class="shell bar" aria-label="Main">
      <a class="brand" href="/">${icon('stream')}CF Stream</a>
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
    <span>${icon('clock')} Links last up to ${LINK_HOURS} hours</span>
    <button data-dialog="privacy">${icon('lock-simple')} Privacy</button>
  </footer>
  ${dialog('guide', 'Help', help)}
  ${dialogs}
</body>
</html>`;
}

export function home(bot) {
  return layout(
    'Stream from archives',
    `<main id="main" class="shell opener">
      <div class="intro">
        <h1>Stream from<br>archives<span>.</span></h1>
        <p>Play videos or save individual files without downloading the whole archive.</p>
        <ul class="formats" aria-label="Supported archive formats">
          ${['ZIP', 'RAR', '7z', 'TAR'].map((format) => `<li>${format}</li>`).join('')}
        </ul>
      </div>
      <form id="open" data-max="${MAX_LINKS}" autocomplete="off" novalidate>
        <div class="mode" role="group" aria-label="Archive type">
          <label>
            <input type="radio" name="mode" value="single" checked>
            ${icon('link-simple')} Single link
          </label>
          <label>
            <input type="radio" name="mode" value="split" id="split">
            ${icon('stack')} Split archive
          </label>
        </div>
        <div class="entry">
          <div class="field-title bar">
            <label for="source">Direct download link</label>
            <label for="parts">Download links</label>
            <span id="part-count" hidden></span>
          </div>
          <div class="field">
            <input id="source" type="url" placeholder="https://" aria-label="Direct archive link"
              inputmode="url" autocapitalize="none" spellcheck="false" aria-describedby="feedback">
            <textarea id="parts" rows="3" placeholder="One link per line, in order" aria-label="Archive part links"
              autocapitalize="none" spellcheck="false" aria-describedby="part-count feedback" hidden></textarea>
            <button id="paste" type="button" title="Paste from clipboard" aria-label="Paste from clipboard">${icon('clipboard')} Paste</button>
            <button id="erase" type="button" class="square" aria-label="Clear links" hidden>${icon('x')}</button>
          </div>
          <div id="feedback" role="alert"></div>
          <a class="local-link" id="fallback" hidden href="/local">${icon('folder-open')} Open a saved ZIP instead</a>
          <button id="submit" class="primary" type="submit">
            <span>Open archive</span>${icon('arrow-right')}${icon('spinner-gap')}
          </button>
          <button class="requirements" data-dialog="guide" data-requirements type="button">
            ${icon('info')} Which links work?
          </button>
          <noscript>Enable JavaScript to open an archive.</noscript>
        </div>
      </form>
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
    <div class="diagnosis"><p id="playerstatus" role="status"></p><button id="resume" class="secondary" hidden>Retry playback</button></div>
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

const chooser = `
  <section class="error" id="chooser">
    ${icon('folder-open')}<h1>Open a saved ZIP</h1>
    <p>Choose a ZIP from this device. Your browser reads uncompressed files directly. Nothing is uploaded.</p>
    <input type="file" id="localfile" accept=".zip,application/zip" hidden>
    <button id="choose" class="primary">Choose ZIP ${icon('arrow-right')}</button>
    <p role="alert" id="localerror"></p>
  </section>`;

export function library(bot, local = false) {
  return layout(
    'Archive',
    `
  <main class="shell" id="main">
    <div class="bar back">
      <a href="/">${icon('arrow-left')} New archive</a>
      ${local ? '<a href="/local" id="another">Another ZIP</a>' :
        `<button id="share">${icon('copy')} <span aria-live="polite">Copy archive link</span></button>`}
    </div>
    ${local ? chooser : ''}
    ${player}
    <section class="files" aria-labelledby="title" ${local ? 'hidden' : ''}>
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
      <div id="host-actions" hidden>
        <a class="secondary" id="host-page" target="_blank" rel="noopener noreferrer" hidden>Open Pixeldrain ${icon('arrow-square-out')}</a>
        <a class="secondary" href="/local">${icon('folder-open')} Open a saved ZIP</a>
      </div>
      <div id="filelist" aria-live="polite"></div>
      <button id="more" class="secondary" hidden>Load more files</button>
      <button id="retry" class="secondary" hidden>Try again</button>
    </section>
    <template id="row">
      <div class="filerow">
        <div class="fileicon">${icon('file')}</div>
        <div class="fname"><bdi></bdi><small dir="auto"></small></div><div class="size"></div>
        <div class="rowactions">
          <button class="secondary">${icon('play-fill')}${icon('arrow-up')}<span>Play</span></button>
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
