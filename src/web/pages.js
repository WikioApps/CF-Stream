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
    <p>Recent archives stay in this tab. Clear them under Recent. Your browser remembers your background, theme and playback position.</p>`,
  ),
].join('');

const help = [
  ['Which links work?', 'Use the direct download link for a plain TAR or an unencrypted ZIP, RAR or 7z saved in Store mode. If the link opens a preview or asks you to sign in, look for a direct download option on the file host.'],
  ['Why can I download the whole archive but not stream it?', 'Streaming needs access to small parts of a file. The host must support HTTP byte ranges. Files inside the archive must also be stored without compression. If you created the archive, choose Store when you save it.'],
  ['How do I open a split archive?', `Choose Split archive and paste all the links in order, one per line. Include each part once, up to ${MAX_LINKS} parts. Open separate archives one at a time.`],
  ['Why is the video silent or blank?', 'Some browsers can play the picture but not the audio in an MKV file. Try the compatibility player below the video, or open the stream in a player such as VLC.'],
  ['Who can open a shared link?', `Anyone who has it can browse the whole archive for up to ${LINK_HOURS} hours. A time limit set by the file host can shorten that window. Once it expires, submit a fresh download link.`],
].map(([question, answer]) => `<details><summary>${question}${icon('plus')}</summary><p>${answer}</p></details>`).join('');

const privacy = `<div class="privacy">
  <span>${icon('clock')} Links last up to ${LINK_HOURS} hours</span>
  <button data-dialog="privacy">${icon('lock-simple')} Privacy</button>
</div>`;

function layout(title, content, bot, landing = false) {
  return `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="Stream video or download individual files from a ZIP, RAR, 7z or TAR link.">
  <title>${html(title)} · CF Stream</title>
  ${landing ? '<link rel="preload" as="image" href="/assets/fjord.webp">' : ''}
  <link rel="icon" href="/assets/stream.svg" type="image/svg+xml">
  <link rel="preload" as="font" href="/fonts/dm-sans.woff2" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/style.css">
  <script src="/assets/browser.js"></script>
</head>
<body id="top" class="${landing ? 'landing' : 'workspace'}" data-version="${TICKET_VERSION}">
  <a class="skip" href="#main">Skip to content</a>
  <header>
    <nav class="shell bar" aria-label="Main">
      <a class="brand" href="/"><img src="/assets/stream.svg" alt="" width="42" height="39">CF Stream</a>
      <div class="nav">
        <button data-dialog="recent" aria-label="Recent archives" title="Recent archives">${icon('clock-counter-clockwise')}<span>Recent</span></button>
        <button ${landing ? 'data-help="guide"' : 'data-dialog="guide"'} aria-label="Help" title="Help">${icon('question')}<span>Help</span></button>
        <button id="theme" class="square" aria-label="Dark mode" title="Change theme">${icon('moon')}${icon('sun')}</button>
        ${bot ? `<a class="telegram" href="/connect" aria-label="Open Telegram bot" title="Open Telegram bot">${icon('telegram-logo-fill')}<span>Telegram</span></a>` : ''}
      </div>
    </nav>
  </header>
  ${content}
  ${landing ? '' : `<footer class="shell">${privacy}</footer>${dialog('guide', 'Help', help)}`}
  ${dialogs}
</body>
</html>`;
}

const scenes = [
  ['fjord', 'Mountain lake'],
  ['dunes', 'Desert sunset'],
  ['rain', 'Rain at night'],
];

export function home(bot) {
  return layout(
    'Open an archive',
    `<main id="main">
      <section id="opener">
        <div class="landscape" aria-hidden="true">
          ${scenes.map(([name], i) => `<img src="/assets/${name}.webp" alt="" fetchpriority="${i ? 'low' : 'high'}" class="${i ? '' : 'chosen'}">`).join('')}
        </div>
        <div class="shell opener-inner">
          <div class="prompt">
            <h1>Open an archive</h1>
            <p>Stream a video or download individual files without saving the whole archive.</p>
            <form id="open" data-max="${MAX_LINKS}" autocomplete="off" novalidate>
              <div class="mode" role="group" aria-label="Archive type">
                <label><input type="radio" name="mode" value="single" checked>${icon('link-simple')} Single link</label>
                <label><input type="radio" name="mode" value="split" id="split">${icon('stack')} Split archive</label>
              </div>
              <div class="entry">
                <div class="field">
                  <input id="source" type="url" placeholder="Paste a direct download link" aria-label="Direct archive link"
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
              <button class="formats" data-help="formats" type="button" aria-label="Supported formats and link requirements">
                ZIP, RAR, 7z and TAR ${icon('info')}
              </button>
            </form>
            <noscript>Enable JavaScript to open an archive.</noscript>
          </div>
          <div class="bar lower">
            ${privacy}
            <div class="stills" role="group" aria-label="Choose background">
              ${scenes.map(([name, label], i) => `<button aria-pressed="${!i}" aria-label="${label}" title="${label}" data-scene="${name}"><img alt="" src="/assets/${name}.webp"></button>`).join('')}
            </div>
          </div>
        </div>
      </section>
      <section class="shell" id="guide" tabindex="-1">
        <div><h2>Link &amp; playback help</h2><button id="return">${icon('arrow-up')} Back to the form</button></div>
        <div>${help}</div>
      </section>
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
