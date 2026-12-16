import { html } from '../util.js';
import { LINK_HOURS, MAX_LINKS } from '../config.js';

const paths = {
  external: 'M14 4h6v6M10 14 20 4M10 5H4v15h15v-6',
  clock: 'M3 4v5h5 M3 9a9 9 0 1 1 0 6 M12 7v5l3 2',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2.2c-1.5 1-2 1.3-2 2.5 M12 17h.01',
  moon: 'M20.9 13.4A9.1 9.1 0 0 1 10.6 3.1 9 9 0 1 0 20.9 13.4Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  telegram: 'M2 11 22 3l-4 18-6-5-4 3v-5l10-8-12 7Z',
  link: 'm10 14 4-4 M8 11l-3 3a4.2 4.2 0 0 0 6 6l3-3 M16 13l3-3a4.2 4.2 0 0 0-6-6l-3 3',
  clipboard:
    'M8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2 M9 2h6l1 4H8Z',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M6 18 18 6',
  archive:
    'M3 3h18a1 1 0 0 1 1 1v4H2V4a1 1 0 0 1 1-1ZM4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8m-11 5h6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  video: 'M3 5h18v14H3ZM7 5v14M17 5v14M3 10h4m10 0h4M3 14h4m10 0h4',
  file: 'M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 4h6',
  subtitles: 'M2 5h20v14H2ZM6 11h3m4 0h5M6 15h7m3 0h2',
  play: 'M6 4.5a1 1 0 0 1 1.5-.9l13 7.5a1 1 0 0 1 0 1.8l-13 7.5A1 1 0 0 1 6 19.5Z',
};
const icon = (id) =>
  `<svg class="icon ${id}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[id]}"/></svg>`;
const dialog = (id, title, content) => `
  <dialog id="${id}" aria-labelledby="${id}-title">
    <div class="bar"><h2 id="${id}-title">${title}</h2>
      <button class="square" data-close aria-label="Close">${icon('x')}</button>
    </div>
    ${content}
  </dialog>`;

function layout(title, content, bot = false) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="description" content="Stream videos or download individual files from ZIP, RAR, 7z and TAR links.">
  <title>${html(title)} · CF Stream</title>
  <link rel="icon" href="/assets/mark.svg">
  <link rel="preload" as="font" href="/fonts/dm-sans.woff2" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/style.css">
  <script src="/assets/browser.js"></script>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header>
    <nav class="shell bar">
      <a class="brand" href="/"><img src="/assets/mark.svg" width="32" height="32" alt="">CF Stream</a>
      <div class="nav">
        <button data-dialog="recent" aria-label="Recent archives">${icon('clock')}<span>Recent</span></button>
        <button data-dialog="guide" aria-label="How it works">${icon('help')}<span>How it works</span></button>
        ${bot ? `<a class="telegram" href="/connect" aria-label="Telegram bot">${icon('telegram')}<span>Telegram</span></a>` : ''}
        <span class="divider"></span>
        <button id="theme" class="square" aria-label="Dark mode">${icon('moon')}${icon('sun')}</button>
      </div>
    </nav>
  </header>
  ${content}
  <footer class="shell bar">
    <span>CF Stream</span>
    <button data-dialog="privacy">Privacy</button>
  </footer>
  ${dialog(
    'recent',
    'Recent archives',
    `
    <div id="history"></div><button id="clear" class="secondary">Clear history</button>`,
  )}
  ${dialog(
    'guide',
    'How it works',
    `
    <h3>Paste a direct link</h3>
    <p>Use a public URL that downloads the archive without a sign-in page. The host must support HTTP byte ranges so we can request part of the file.</p>
    <h3>Opening a split archive?</h3>
    <p>Choose <strong>Add part</strong> and enter each link in order, up to ${MAX_LINKS} parts. Open unrelated archives separately.</p>
    <h3>Choose a file</h3>
    <p>Play a video here or download any available file. ZIP, RAR and 7z entries must be unencrypted and stored without compression. Plain TAR also works.</p>
    <a class="secondary" href="/demo">Try the sample ${icon('arrow')}</a>`,
  )}
  ${dialog(
    'privacy',
    'Privacy',
    `
    <p>CF Stream keeps the source URLs and file index on the server for up to one day after submission. File content streams from the host on demand.</p>
    <p>Anyone with the archive link can open its files for up to ${LINK_HOURS} hours. Share it only with people you trust.</p>
    <p>Recent archives stay in this browser tab. You can clear them under Recent. This browser also remembers your theme and playback position.</p>`,
  )}
</body>
</html>`;
}

const hero = `
  <section class="hero">
    <div class="intro">
      <h1>Open an archive</h1>
      <p>Stream videos or download individual files without saving the entire archive.</p>
      <form id="open" data-max="${MAX_LINKS}" autocomplete="off">
        <div class="entry">
          <div id="parts">
            <div class="source">
              ${icon('link')}
              <input aria-label="Archive link" placeholder="Paste archive link" required type="url"
                maxlength="8192" inputmode="url" spellcheck="false" autocapitalize="none">
              <button class="square" type="button" id="paste" aria-label="Paste from clipboard" title="Paste from clipboard">${icon('clipboard')}</button>
            </div>
          </div>
          <button id="submit" class="primary"><span>Open</span>${icon('arrow')}</button>
        </div>
        <div class="bar hints">
          <button type="button" id="add">${icon('plus')} Add part</button>
          <span>ZIP <i>·</i> RAR <i>·</i> 7Z <i>·</i> TAR</span>
        </div>
        <div id="feedback" role="alert"></div>
      </form>
      <template id="part">
        <div class="source">${icon('link')}
          <input required type="url" maxlength="8192" inputmode="url" spellcheck="false" autocapitalize="none">
          <button type="button" class="square" aria-label="Remove part">${icon('x')}</button>
        </div>
      </template>
    </div>
    <div class="art"><img alt="" src="/assets/folder.webp" width="900" height="600" fetchpriority="high"></div>
  </section>`;

const player = `
  <section id="watch" hidden aria-labelledby="filmname">
    <div class="bar">
      <h2 id="filmname"></h2><button id="close" class="square" aria-label="Close player">${icon('x')}</button>
    </div>
    <div id="screen"></div>
    <p id="playerstatus" role="status"></p>
    <div class="tools actions">
      <a id="savedl" class="secondary" download>${icon('download')} Download</a>
      <a id="external" class="secondary">${icon('external')} External player</a>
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
        <button id="copy">${icon('link')} Copy stream link</button>
        <button id="copydl">${icon('link')} Copy download link</button>
      </div>
    </details>
  </section>`;

export function library(demo, bot, home = false) {
  const heading = home ? 'h2' : 'h1';
  return layout(
    home ? 'Open an archive' : demo ? 'Field notes.zip' : 'Archive',
    `
  <main class="shell" id="main" data-demo="${demo}">
    ${
      home
        ? hero
        : `<div class="bar back"><a href="/">${icon('plus')} Open another archive</a>
      ${demo ? '' : `<button id="share">${icon('link')} <span>Copy archive link</span></button>`}</div>`
    }
    ${player}
    <section class="files" aria-labelledby="title">
      <div class="filehead bar">
        <div class="fileinfo">
          <div class="box">${icon('archive')}</div>
          <div>
            <div class="heading">
              <${heading} id="title">${demo ? 'Field notes.zip' : 'Opening archive…'}</${heading}>
              ${demo ? '<span class="badge">Sample</span>' : ''}
            </div>
            <div id="summary" role="status">Reading files…</div>
          </div>
        </div>
        <label class="file-search">${icon('search')}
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
        <div class="fileicon">${icon('video')}${icon('file')}${icon('subtitles')}</div>
        <div class="fname" dir="auto"></div><div class="size"></div>
        <div class="rowactions">
          <button class="secondary">${icon('play')}Play</button>
          <a class="square" download>${icon('download')}</a>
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
    <h1>${html(title)}</h1><p>${html(message)}</p>
    <a href="/" class="primary">Open an archive ${icon('arrow')}</a>
  </main>`,
  );
}
