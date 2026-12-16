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

const steps = [
  ['Copy the download link', 'The link should start a download without asking you to sign in.'],
  ['Paste the link', 'For split files, paste one link per line in order. Select Open archive.'],
  ['Browse the files', 'Choose Play beside a video or use the download arrow to save a file.'],
];
const instructions = steps.map(([title, body]) =>
  `<li><h3>${title}</h3><p>${body}</p></li>`
).join('');

function help(bot) {
  const topics = [
    ['Where do I get a direct link?', 'On the file host, press and hold the download button or right-click it and copy its link. Test it in a private tab. The download should start without a login, a preview page or a countdown. Cancel the download once it starts.'],
    ['Which archives can I open?', 'Use ZIP (Store or Deflate), plain TAR, or a RAR or 7z archive made in Store mode. Store means the files were packed without compression. Password-protected entries are skipped.'],
    ['How do I open several parts?', `Paste all the links at once, one per line, or choose Add part for each extra link. Check the order, then select Open archive. Use up to ${MAX_LINKS} parts of the same archive. Open unrelated archives separately.`],
    ['What if the ZIP is on my device?', 'Choose <a href="/local">Open a saved ZIP</a> and select your file. Your browser reads uncompressed entries on this device. Nothing is uploaded. Use an archive app to extract compressed or encrypted entries first.'],
    ['Why can I download a file but not play it?', 'The host has to let CF Stream request small sections of the file. Some hosts only allow a full download or block other websites. If the link has expired, copy a new one. With a compressed ZIP video, playback starts at the beginning. Save that video to skip ahead.'],
    ['How do I change audio or turn on subtitles?', 'Start a video and choose a language under Audio or Subtitles below it. If a track is missing, change Player to Movi. To turn subtitles off, choose Off.'],
    ['How do I add my own subtitles?', 'Choose Add subtitles and select an SRT, VTT, ASS or SSA file on your device (up to 2 MB and 10,000 cues). It stays on this device. If the file is in the archive, find it with Search files, then choose it under Subtitles. Use −0.5 s to show the text earlier or +0.5 s to show it later.'],
    ['What if I get a blank screen or no sound?', 'Switch between Browser and Movi under Player. Some devices can’t decode every video or audio format. If available, use External player to open the stream in a media app. You can also download the video and play it in VLC.'],
    ['Can I share one video?', `A CF Stream link gives access to the whole archive, even if it opens a particular video. Only share it with people who should see all the files. Links last up to ${LINK_HOURS} hours and can end sooner if the host link expires.`],
  ];
  if (bot) topics.push(['How do I use Telegram?', 'Send a download link to the <a href="/connect">Telegram bot</a> and choose Browse files. For a split archive, send /parts and reply with the links in order, one per line.']);
  return `<p>An archive bundles several files into one download. CF Stream reads the list of files inside so you can open just the one you need.</p>
    <ol class="steps">${instructions}</ol>
    <h3>Common questions</h3>
    ${topics.map(([question, answer]) => `<details><summary>${question}${icon('plus')}</summary><p>${answer}</p></details>`).join('')}`;
}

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
        <button data-dialog="guide" aria-label="Guide" title="Guide">${icon('book-open')}<span>Guide</span></button>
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
  ${dialog('guide', 'Using CF Stream', help(bot))}
  ${dialogs}
</body>
</html>`;
}

// A short waveform responds to focus and to the time spent opening a link.
const peaks = [6,10,5,14,20,12,8,15,24,17,32,19,15,10,24,36,27,16,32,52,40,23,35,18,27,48,66,46,24,42,30,20,10,26,17,8];
const signal = peaks.map((h, i) => `<i style="--h:${h}%;--i:${i}"></i>`).join('');

export function home(bot) {
  return layout(
    'Open an archive',
    `<main id="main" class="shell opener">
      <section class="entry" aria-labelledby="heading">
        <div class="signal" aria-hidden="true"><div>${signal}</div>${icon('play-fill')}<div>${signal}</div></div>
        <h1 id="heading">Archive player</h1>
        <p>Stream a video or download a single file from an archive.</p>
        <form id="open" data-max="${MAX_LINKS}" autocomplete="off" novalidate>
          <div id="part-info" class="bar" hidden>
            <span>Split archive</span><span id="part-count" role="status"></span>
          </div>
          <div class="composer">
            <div id="links">
              <div class="field">
                ${icon('link-simple')}<span class="number" aria-hidden="true"></span>
                <input id="source" type="url" placeholder="Paste a direct download link" aria-label="Direct archive link"
                  inputmode="url" autocapitalize="none" spellcheck="false" aria-describedby="feedback">
                <button class="paste" type="button" title="Paste from clipboard" aria-label="Paste from clipboard">${icon('clipboard')}<span>Paste</span></button>
                <button class="erase square" type="button" aria-label="Clear link" hidden>${icon('x')}</button>
              </div>
            </div>
            <button id="submit" class="primary" type="submit">
              <span>Open archive</span>${icon('arrow-right')}${icon('spinner-gap')}
            </button>
          </div>
          <div id="feedback" role="alert"></div>
          <div class="bar extras">
            <button id="add" type="button" title="Add a link for the next part of a split archive">${icon('plus')} Add part</button>
            <a class="local-link" href="/local">${icon('folder-open')} Open a saved ZIP</a>
          </div>
          <noscript>Enable JavaScript to open an archive.</noscript>
        </form>
      </section>
      <section class="walkthrough" aria-labelledby="instructions">
        <div class="bar">
          <h2 id="instructions">How it works</h2>
          <button data-dialog="guide">Full guide ${icon('arrow-up-right')}</button>
        </div>
        <ol class="steps">${instructions}</ol>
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
    <div class="tracks">
      <label><span>${icon('monitor-play')} Player</span>
        <select id="engine"><option value="native">Browser</option><option value="movi">Movi</option></select>
      </label>
      <label><span>${icon('speaker-high')} Audio</span><select id="audio"></select></label>
      <label><span>${icon('subtitles')} Subtitles</span><select id="captions"></select></label>
      <button class="secondary" id="subadd">${icon('plus')} Add subtitles</button>
      <input hidden type="file" id="subs" accept=".srt,.vtt,.ass,.ssa">
    </div>
    <p id="trackstatus" role="status"></p>
    <div id="timing" hidden>
      <span>Subtitle timing</span>
      <button id="earlier" aria-label="Subtitles half a second earlier">−0.5 s</button>
      <output id="delay">0.0 s</output>
      <button id="later" aria-label="Subtitles half a second later">+0.5 s</button>
    </div>
    <div class="tools actions">
      <div class="tools" id="options">
        <label>Screen <select id="fit">
          <option value="contain">Fit</option><option value="cover">Crop</option><option value="fill">Stretch</option>
        </select></label>
        <label>Speed <select id="speed">
          <option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option>
        </select></label>
      </div>
      <a id="savedl" class="secondary" download>${icon('download-simple')} Download</a>
      <a id="external" class="secondary">${icon('arrow-square-out')} External player</a>
    </div>
    <div class="tools">
      <button id="copy">${icon('copy')} Copy stream link</button>
      <button id="copydl">${icon('copy')} Copy download link</button>
    </div>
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
