function theme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  document.getElementById('theme')?.setAttribute('aria-pressed', String(dark));
}
try {
  theme(localStorage.getItem('theme') !== 'light');
} catch {}

const $ = (id) => document.getElementById(id);
const recentKey = 'cfstream:recent';
function recent() {
  try {
    return JSON.parse(sessionStorage.getItem(recentKey) || '[]').filter(
      ({ exp, query }) => exp > Date.now() / 1000 && new URLSearchParams(query).get('v') === document.body.dataset.version,
    );
  } catch {
    return [];
  }
}
function remember(title, params) {
  const item = {
    title,
    query: params.toString(),
    k: params.get('k'),
    exp: Number(params.get('exp')),
  };
  const entries = recent().filter((other) => other.k !== item.k);
  try {
    sessionStorage.setItem(recentKey, JSON.stringify([item, ...entries.slice(0, 7)]));
  } catch {}
}
function showHistory() {
  const entries = recent();
  $('history').replaceChildren();
  $('clear').hidden = !entries.length;
  if (!entries.length)
    $('history').textContent = 'No recent archives in this tab. Links stay here until they expire.';
  for (const entry of entries) {
    const a = document.createElement('a');
    a.href = '/archive?' + entry.query;
    const label = document.createElement('bdi');
    label.textContent = entry.title;
    const expiry = document.createElement('small');
    expiry.textContent =
      'Expires ' +
      new Date(entry.exp * 1000).toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
    a.append(label, expiry);
    $('history').append(a);
  }
}
function setupForm() {
  const form = $('open');
  const max = Number(form.dataset.max);
  const list = $('links');
  const sample = list.firstElementChild.cloneNode(true);
  const composer = list.parentElement;
  const feedback = $('feedback');
  const submit = $('submit');
  const fields = () => [...list.querySelectorAll('input')];
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let pending, transition;

  function update() {
    pending?.abort();
    pending = null;
    feedback.textContent = '';
    form.removeAttribute('aria-busy');
    submit.disabled = false;
    submit.querySelector('span').textContent = 'Open archive';
    const inputs = fields();
    const split = inputs.length > 1;
    $('part-info').hidden = !split;
    $('part-count').textContent = inputs.length + ' of ' + max + ' parts';
    $('add').disabled = inputs.length >= max;
    inputs.forEach((input, i) => {
      const row = input.parentElement;
      input.id = i ? 'source-' + (i + 1) : 'source';
      input.placeholder = split ? 'Paste a link' : 'Paste a direct download link';
      input.setAttribute('aria-label', split ? 'Link for part ' + (i + 1) : 'Direct archive link');
      input.removeAttribute('aria-invalid');
      row.querySelector('.number').textContent = i + 1;
      row.querySelector('.paste').hidden = !!input.value;
      const erase = row.querySelector('.erase');
      erase.hidden = !split && !input.value;
      erase.setAttribute('aria-label', split ? 'Remove part ' + (i + 1) : 'Clear link');
    });
  }

  // Measure again on each edit so rapid additions interrupt the transition cleanly.
  function editRows(edit) {
    const before = composer.offsetHeight;
    transition?.cancel();
    edit();
    update();
    if (motion.matches && composer.animate && before !== composer.offsetHeight)
      transition = composer.animate(
        [{ height: before + 'px' }, { height: composer.offsetHeight + 'px' }],
        { duration: 240, easing: 'cubic-bezier(.22,.72,.24,1)' },
      );
  }
  function addRow() {
    const row = sample.cloneNode(true);
    list.append(row);
    return row.querySelector('input');
  }
  function explain(message) {
    feedback.textContent = message;
    feedback.scrollIntoView({ block: 'nearest' });
  }
  function invalid(input, message) {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    explain(message);
  }

  function paste(input, text) {
    const inputs = fields();
    const lines = text.split(/\r\n?|\n/).map(pastedLink).filter(Boolean);
    if (!lines.length) return explain('Your clipboard is empty.');
    // A repeated copy of one URL is harmless. Keep duplicates in a split
    // archive visible so the viewer can repair a missing or repeated part.
    const links = inputs.length === 1 && new Set(lines).size === 1 ? [lines[0]] : lines;
    const index = inputs.indexOf(input);
    const parts = inputs.map((field) => field.value);
    // Fill consecutive blank rows first. Keep any later links in their original order.
    let replace = 1;
    while (replace < links.length && parts[index + replace] === '') replace++;
    parts.splice(index, replace, ...links);
    if (parts.length > max)
      return invalid(input, 'Use up to ' + max + ' parts of one archive. Open separate archives one at a time.');
    editRows(() => parts.forEach((link, i) => (inputs[i] || addRow()).value = link));
    if (!matchMedia('(pointer: coarse)').matches) input.focus();
  }
  list.oninput = update;
  list.onpaste = (event) => {
    const text = event.clipboardData?.getData('text/plain');
    if (text && (/\r|\n/.test(text) || pastedLink(text) !== text.trim())) {
      event.preventDefault();
      paste(event.target, text);
    }
  };
  list.onclick = async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const row = button.closest('.field');
    const input = row.querySelector('input');
    if (button.classList.contains('erase')) {
      const adjacent = row.previousElementSibling || row.nextElementSibling;
      editRows(() => {
        if (adjacent) row.remove();
        else input.value = '';
      });
      (adjacent || row).querySelector('input').focus();
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (input.isConnected && !input.value) paste(input, text);
    } catch {
      input.focus();
      explain('Clipboard access is unavailable. Paste directly into the field.');
    }
  };
  $('add').onclick = () => {
    if (list.childElementCount >= max) return;
    editRows(addRow);
    const blank = fields().find((input) => !input.value);
    blank.focus({ preventScroll: true });
    blank.scrollIntoView({ block: 'nearest' });
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (pending) return;
    const inputs = fields();
    const parts = inputs.map((input) => pastedLink(input.value));
    for (const [i, part] of parts.entries()) {
      const label = parts.length === 1 ? 'Paste' : 'Part ' + (i + 1) + ' needs';
      if (!part) return invalid(inputs[i], label + ' a direct download link.');
      if (!/^https?:\/\/\S+$/i.test(part) || (URL.canParse && !URL.canParse(part)))
        return invalid(inputs[i], label + ' a full link starting with https:// or http://.');
      if (parts.indexOf(part) !== i)
        return invalid(inputs[i], 'Parts ' + (parts.indexOf(part) + 1) + ' and ' + (i + 1) + ' have the same link. Check the order or remove the duplicate.');
    }
    const controller = new AbortController();
    pending = controller;
    feedback.textContent = '';
    form.setAttribute('aria-busy', 'true');
    submit.disabled = true;
    submit.querySelector('span').textContent = 'Opening…';
    try {
      const response = await fetch('/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parts }),
        signal: controller.signal,
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        update();
        explain(result.error || 'Could not read the archive. Check the link and try again.');
        return;
      }
      location.assign(result.url);
    } catch {
      if (controller.signal.aborted) return;
      update();
      explain('Could not reach CF Stream. Check your connection and try again.');
    }
  };
  update();
  window.addEventListener('pageshow', update);
}

document.addEventListener('DOMContentLoaded', () => {
  theme(document.documentElement.classList.contains('dark'));
  $('theme').onclick = () => {
    const dark = !document.documentElement.classList.contains('dark');
    theme(dark);
    try {
      localStorage.setItem('theme', dark ? 'dark' : 'light');
    } catch {}
  };
  for (const button of document.querySelectorAll('[data-dialog]')) {
    button.onclick = () => {
      if (button.dataset.dialog === 'recent') showHistory();
      const dialog = $(button.dataset.dialog);
      dialog.showModal();
      dialog.scrollTop = 0;
    };
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.onclick = (event) => {
      if (event.target !== dialog) return;
      const { top, bottom, left, right } = dialog.getBoundingClientRect();
      const { clientX: x, clientY: y } = event;
      if (x < left || x > right || y < top || y > bottom) dialog.close();
    };
  }
  $('clear').onclick = () => {
    try {
      sessionStorage.removeItem(recentKey);
    } catch {}
    showHistory();
  };
  if ($('open')) setupForm();
  if ($('filelist')) setupArchive();
});

// Read the destination of a Markdown link. Avoid re-encoding signed query strings.
function pastedLink(line) {
  const text = line.trim();
  const url = /^\[.*?\]\((https?:\/\/\S+)\)$/i.exec(text)?.[1] || text;
  return url.replace(/\\([()[\]_]|&(?=[\w.-]+=))/g, '$1');
}

// Only archives requiring browser-side reads install the device reader.
async function enableDeviceReader() {
  const sw = navigator.serviceWorker;
  if (!sw) throw new Error('Open this link in a full browser with service workers enabled.');
  await sw.register('/device.js', { updateViaCache: 'none' });
  if (sw.controller) return;
  await new Promise((resolve, reject) => {
    const finish = () => {
      sw.removeEventListener('controllerchange', finish);
      clearTimeout(timeout);
      if (sw.controller) resolve();
      else reject(new Error('The browser reader could not start. Reload or open this link in another browser.'));
    };
    const timeout = setTimeout(finish, 12000);
    sw.addEventListener('controllerchange', finish);
    if (sw.controller) finish();
  });
}

function setupArchive() {
  const query = new URLSearchParams(location.search);
  const params = new URLSearchParams();
  for (const key of ['k', 'v', 'exp', 'sig']) params.set(key, query.get(key));
  const picker = $('localfile');
  const requested = !picker && query.get('file');
  let savedZip;
  const localUrls = new Map();
  const deflated = new Set();
  let pixel, deviceReady = false, videoAllowed = true;
  const fileUrl = (path, name) => {
    if (picker) return localUrls.get(name);
    const p = new URLSearchParams(pixel || params);
    p.set('file', name);
    if (pixel || deflated.has(name)) path = '/device' + path;
    return path + '?' + p;
  };
  const leaf = (name) => name.split(/[\\/]/).pop() || name;
  const episodeCode = /(?:^|[^a-z0-9])s(\d{1,3})[ ._-]*e(\d{1,3})(?!\d)/i;
  const readableTitle = (name) => name.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim() || name;
  const download = (name) => fileUrl('/download/' + encodeURIComponent(leaf(name)), name);
  const playable = (name) => /\.(mp4|m4v|mkv|webm|mov|ogv)$/i.test(name);
  const byteSize = (n) => {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < 4) {
      n /= 1024;
      i++;
    }
    return (i ? n.toFixed(1) : n) + ' ' + units[i];
  };
  let files = [],
    next = null,
    active = '',
    media = null,
    extended = false,
    loadId = 0,
    scanAbort,
    lastSave = 0,
    engineLoad,
    searchTimer;
  const loc = () => 'cfstream:' + params.get('k') + ':' + active;
  const position = () => {
    if (picker) return 0;
    try {
      return Number(localStorage.getItem(loc())) || 0;
    } catch {
      return 0;
    }
  };
  function save(value) {
    if (picker) return;
    try {
      localStorage.setItem(loc(), String(value));
    } catch {}
  }
  function notice(text) {
    $('notice').textContent = text;
    $('notice').hidden = !text;
  }
  function fileIcon(name) {
    if (playable(name)) return 'file-video';
    if (/\.(vtt|srt|ass|ssa)$/i.test(name)) return 'subtitles';
    if (/\.(png|jpe?g|gif|webp|heic|avif)$/i.test(name)) return 'file-image';
    if (/\.(mp3|wav|aac|ogg|m4a|flac)$/i.test(name)) return 'file-audio';
    if (/\.(md|txt|csv|log|pdf)$/i.test(name)) return 'file-text';
    if (/\.(zip|tar|rar|7z)$/i.test(name)) return 'file-archive';
    return 'file';
  }
  function showPlayer() {
    $('watch').scrollIntoView({ block: 'start', behavior: 'instant' });
    $('close').focus({ preventScroll: true });
  }
  function markCurrent() {
    const rows = $('filelist').children;
    const selected = rows[files.findIndex((file) => file.name === active)];
    const previous = $('filelist').querySelector('[aria-current]');
    for (const row of new Set([previous, selected])) {
      const button = row?.querySelector('button');
      if (!button) continue;
      if (row === selected) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
      button.querySelector('span').textContent = row === selected ? 'Player' : 'Play';
      const action = row === selected ? 'Show player for ' : 'Play ';
      button.setAttribute('aria-label', action + button.dataset.name);
    }
  }
  function row(file) {
    const r = $('row').content.firstElementChild.cloneNode(true);
    const type = fileIcon(file.name);
    const thumbnail = r.querySelector('.fileicon');
    thumbnail.dataset.type = type;
    thumbnail.querySelector('use').setAttribute('href', '/icons/ui.svg#' + type);
    const name = leaf(file.name);
    const episode = type === 'file-video' && episodeCode.exec(name);
    const parent = file.name.slice(0, -name.length);
    const title = r.querySelector('bdi');
    const folder = r.querySelector('small');
    title.textContent = name;
    folder.textContent = parent;
    if (file.name.length > 52) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      details.className = 'fname';
      summary.title = file.name;
      r.querySelector('.fname').replaceWith(details);
      // Keep the exact path available even when a long episode title wraps.
      const caption = document.createElement('bdi');
      caption.textContent = episode ? readableTitle(name) : name;
      summary.append(caption);
      details.append(summary, folder);
      if (episode) folder.textContent = file.name;
    }
    r.querySelector('.size').textContent = byteSize(file.size);
    const play = r.querySelector('button');
    if (videoAllowed && type === 'file-video' && file.size) {
      if (episode) {
        thumbnail.classList.add('episode');
        thumbnail.textContent = 'S' + episode[1] + '\nE' + episode[2];
        thumbnail.setAttribute('aria-hidden', 'true');
      }
      play.setAttribute('aria-label', 'Play ' + file.name);
      play.dataset.name = file.name;
      play.onclick = () => (active === file.name ? showPlayer() : select(file.name));
    } else play.remove();
    const a = r.querySelector('a');
    a.href = download(file.name);
    if (pixel || file.deflated) a.removeAttribute('download');
    else a.download = name;
    a.setAttribute('aria-label', 'Download ' + file.name);
    a.title = 'Download ' + file.name;
    return r;
  }
  let firstLoad = true;
  async function load(append = false) {
    scanAbort?.abort();
    const ac = new AbortController();
    scanAbort = ac;
    const p = new URLSearchParams(pixel || params);
    p.set('offset', String(append ? next || 0 : 0));
    p.set('search', $('find').value.trim());
    $('more').hidden = true;
    $('retry').hidden = true;
    $('host-actions').hidden = true;
    notice('');
    $('filelist').setAttribute('aria-busy', 'true');
    if (!append) {
      files = [];
      $('filelist').replaceChildren();
    }
    try {
      const getPage = async (path) => {
        const res = await fetch(path, { signal: ac.signal });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) throw new Error(data?.error || 'The file list could not be loaded.');
        return data;
      };
      let data = picker
        ? savedZip.page(Number(p.get('offset')), p.get('search'))
        : await getPage((pixel ? '/device/list?' : '/list?') + p);
      if (ac.signal.aborted) return;
      if (!deviceReady && (data.pixel || data.deflated)) {
        await enableDeviceReader();
        deviceReady = true;
      }
      if (ac.signal.aborted) return;
      if (data.pixel) {
        pixel = new URLSearchParams({ id: data.pixel });
        $('host-page').href = 'https://pixeldrain.com/u/' + data.pixel;
        $('host-page').hidden = false;
        pixel.set('search', p.get('search'));
        data = await getPage('/device/list?' + pixel);
        pixel.delete('search');
      }
      if (ac.signal.aborted) return;
      if (pixel && data.sha) pixel.set('sha', data.sha);
      videoAllowed = data.videoAllowed !== false;
      $('title').textContent = data.title;
      document.title = data.title + ' · CF Stream';
      if (firstLoad && !picker) remember(data.title, params);
      if (picker) {
        await Promise.all(data.files.map(async ({ name }) => {
          if (localUrls.has(name)) return;
          const blob = await savedZip.blob(name);
          if (!ac.signal.aborted) localUrls.set(name, URL.createObjectURL(blob));
        }));
        if (ac.signal.aborted) return;
      }
      const expires = new Date(params.get('exp') * 1000).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
      $('summary').textContent =
        data.count +
        (data.count === 1 ? ' file' : ' files') +
        ' · ' +
        byteSize(data.total) +
        (picker ? ' · On this device' : ' · Expires ' + expires);
      const group = document.createDocumentFragment();
      for (const file of data.files) {
        if (file.deflated) deflated.add(file.name);
        if (file.size && fileIcon(file.name) === 'subtitles' && !sidecars.has(file.name)) {
          sidecars.set(file.name, file);
          subtitleGroup.append(new Option(file.name, 'file:' + file.name));
        }
        files.push(file);
        group.append(row(file));
      }
      $('filelist').append(group);
      renderTracks();
      if (active) markCurrent();
      next = data.next;
      $('more').hidden = next === null;
      const messages = [];
      if (pixel) messages.push('Your browser reads this ZIP directly from Pixeldrain.');
      if (!videoAllowed) messages.push('Pixeldrain only allows downloads for this file.');
      if (data.deflated) messages.push('Compressed ZIP files play from the start. Download a video to skip ahead or use another player.');
      if (!files.length)
        messages.push(
          $('find').value
            ? 'No files match that name.'
            : data.skipped
              ? 'No files can be opened from this archive. Use an unencrypted archive in Store mode.'
              : 'This archive has no available files.',
        );
      if (data.skipped && files.length) {
        const reasons = Object.entries(data.omitted || {}).filter(([, count]) => count)
          .map(([reason, count]) => count + ' ' + reason);
        const skipped = data.skipped + (data.skipped === 1 ? ' file skipped' : ' files skipped');
        messages.push(reasons.length ? skipped + ' (' + reasons.join(', ') + ').' : skipped + '.');
      }
      if (data.partial)
        messages.push('This list is partial. The archive reached the scanning limit.');
      notice(messages.join(' '));
      if (firstLoad && requested && videoAllowed && playable(requested) &&
          (!data.deflated || files.some((f) => f.name === requested)))
        select(requested, location.pathname.endsWith('/movi'));
      firstLoad = false;
    } catch (e) {
      if (ac.signal.aborted) return;
      if (firstLoad) $('title').textContent = 'File list unavailable';
      notice(e.message);
      $('host-actions').hidden = !!picker;
      $('retry').hidden = false;
    } finally {
      if (!ac.signal.aborted) $('filelist').removeAttribute('aria-busy');
    }
  }
  function teardown() {
    if (!media) return;
    try {
      media.pause?.();
      if (media.tagName === 'VIDEO') {
        media.removeAttribute('src');
        media.load();
      }
    } catch {}
    media.remove();
    media = null;
  }
  function openExternal(name) {
    const full = new URL(fileUrl('/video', name), location.origin);
    if (/Android/i.test(navigator.userAgent))
      return (
        'intent://' +
        full.host +
        full.pathname +
        full.search +
        '#Intent;scheme=' +
        full.protocol.slice(0, -1) +
        ';action=android.intent.action.VIEW;type=video/*;end'
      );
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent))
      return 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(full.href);
    return fileUrl('/playlist/' + encodeURIComponent(leaf(name)) + '.m3u', name);
  }
  async function loadEngine() {
    if (!engineLoad)
      engineLoad = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = '/player/0.4.1/element.slim.global.js';
        sc.onload = () =>
          customElements.get('movi-player') ? resolve() : reject(Error('Player unavailable'));
        sc.onerror = () => {
          sc.remove();
          reject(Error('Player unavailable'));
        };
        document.head.append(sc);
      }).catch((e) => {
        engineLoad = null;
        throw e;
      });
    return engineLoad;
  }
  // Browsers report the same media error for expired URLs and unsupported codecs.
  // Recheck one byte before suggesting a decoder or trying another player.
  async function diagnose(version, code, fallback) {
    if (version !== loadId) return;
    const status = $('playerstatus');
    status.textContent = 'Checking the video link…';
    const retry = (message) => {
      if (version !== loadId) return;
      status.textContent = message;
      $('resume').hidden = false;
    };
    try {
      const res = await fetch(fileUrl('/video', active), {
        method: deflated.has(active) ? 'HEAD' : 'GET',
        headers: { Range: 'bytes=0-0', Accept: 'text/plain' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        const reason = res.headers.get('Content-Type')?.startsWith('text/plain')
          ? await res.text()
          : '';
        if (version !== loadId) return;
        const message = reason || 'The video link could not be read. Try opening the archive again.';
        if (res.status >= 500 || [409, 429].includes(res.status)) retry(message);
        else status.textContent = message;
        return;
      }
      await res.body?.cancel();
    } catch {
      retry('The connection to the video stopped. Check your network and try again.');
      return;
    }
    if (version !== loadId) return;
    if (code === 2) return retry('The link works again. Retry playback to continue.');
    if (fallback) return select(active, true, media?.currentTime || position());
    status.textContent = picker || pixel || deflated.has(active)
      ? 'This browser can’t play the video. Download just this file and try a player such as VLC.'
      : extended
      ? 'The link works, but this video could not be decoded. Try an external player or download the file.'
      : 'The link works. Switch to Movi to try this video format.';
  }
  async function select(name, compat = extended, at, fallback = !compat) {
    const version = ++loadId,
      changed = active !== name;
    if (active && !media?.ended && media?.currentTime > 0) save(media.currentTime);
    teardown();
    resetTracks(changed);
    active = name;
    markCurrent();
    extended = compat;
    const linear = deflated.has(name);
    const local = !!picker || !!pixel || linear;
    const resume = linear ? 0 : (at ?? position());
    $('watch').hidden = false;
    const filename = leaf(name);
    $('filmname').textContent = episodeCode.test(filename) ? readableTitle(filename) : filename;
    $('filmname').title = filename;
    $('savedl').href = download(name);
    if (local && !picker) $('savedl').removeAttribute('download');
    else $('savedl').download = filename;
    $('external').hidden = local;
    $('copy').parentElement.hidden = local;
    if (!local) $('external').href = openExternal(name);
    $('engine').value = extended ? 'movi' : 'native';
    $('resume').hidden = true;
    $('playerstatus').textContent = extended ? 'Loading Movi…' : '';
    showPlayer();
    let adapter, blob;
    if (extended) {
      try {
        await loadEngine();
        if (picker) blob = await savedZip.blob(name);
      } catch {
        if (version === loadId)
          $('playerstatus').textContent =
            'Movi could not load. Switch to the browser player or open the file in VLC.';
        return;
      }
      if (loadId !== version) return;
      media = document.createElement('movi-player');
      for (const a of ['controls', 'autoplay', 'playsinline']) media.setAttribute(a, '');
      media.setAttribute('wasmurl', '/player/0.4.1/movi.wasm');
      media.setAttribute('themecolor', '#ff7539 #ff7539');
      media.setAttribute('title', leaf(name));
      media.objectFit = $('fit').value;
      if (resume > 0) media.setAttribute('startat', String(resume));
      const url = new URL(fileUrl('/video', name), location.origin).href;
      if (linear && window.Movi?.HttpSource) {
        // Movi 0.4.1 normally requests offsets. Deflate is a forward-only stream.
        class LinearSource extends window.Movi.HttpSource {
          async readStreamBackground(offset) {
            if (offset) throw new Error('Seeking is unavailable for Deflate.');
            const response = await fetch(this.url, { signal: this.streamSignal(), cache: 'no-store' });
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return this.consumeNonRangeStream(response);
          }
        }
        adapter = new LinearSource(url, {}, 16);
      } else if (!blob) media.setAttribute('src', url);
      media.addEventListener('loadedmetadata', () => {
        if (version !== loadId) return;
        media.playbackRate = Number($('speed').value);
        $('playerstatus').textContent = '';
      }, { once: true });
      media.addEventListener('errordisplay', () => diagnose(version, null, false), { once: true });
    } else {
      media = document.createElement('video');
      media.controls = true;
      media.playsInline = true;
      media.preload = 'metadata';
      media.style.objectFit = $('fit').value;
      media.src = fileUrl('/video', name);
      media.addEventListener(
        'loadedmetadata',
        () => {
          if (version !== loadId) return;
          if (resume > 0 && resume < media.duration - 3) media.currentTime = resume;
          media.playbackRate = Number($('speed').value);
        },
        { once: true },
      );
      media.addEventListener('error', (event) => {
        const code = event.target.error?.code;
        if (code !== 1) diagnose(version, code, fallback);
      }, { once: true });
      let tap;
      media.addEventListener('pointerup', (e) => {
        if (linear || e.pointerType !== 'touch') return;
        const r = media.getBoundingClientRect(),
          x = (e.clientX - r.left) / r.width;
        if (e.clientY > r.bottom - 54) return;
        const side = x < 0.32 ? -1 : x > 0.68 ? 1 : 0;
        if (
          side &&
          tap?.side === side &&
          performance.now() - tap.at < 320 &&
          Number.isFinite(media.duration)
        )
          media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + 10 * side));
        tap = { side, at: performance.now() };
      });
    }
    const current = media;
    bindTracks(current);
    current.addEventListener('playing', () => {
      if (version !== loadId) return;
      $('resume').hidden = true;
      $('playerstatus').textContent = current.muted
        ? 'Unmute the player to hear the audio.'
        : linear
          ? 'Switching players restarts this compressed video. Download it to skip ahead.'
        : !extended && /\.mkv$/i.test(name)
          ? 'For more audio and subtitle tracks, switch to Movi.'
          : '';
    });
    current.addEventListener('volumechange', () => {
      if (version === loadId && !current.muted && $('playerstatus').textContent.startsWith('Unmute'))
        $('playerstatus').textContent = '';
    });
    current.addEventListener('timeupdate', () => {
      if (media === current && Date.now() - lastSave > 4500 && current.currentTime > 0) {
        save(current.currentTime);
        lastSave = Date.now();
      }
    });
    current.addEventListener('ended', () => {
      if (media !== current) return;
      save(0);
      const ix = files.findIndex((f) => f.name === active);
      const following = ix >= 0 && files.slice(ix + 1).find((f) => f.size && playable(f.name));
      if (following) {
        active = '';
        select(following.name, extended);
      }
    });
    $('screen').append(current);
    if (adapter) current.sourceAdapter = adapter;
    if (blob) current.src = new File([blob], filename, { type: blob.type });
    if (!compat) current.play().catch((error) => {
      if (version === loadId && error.name === 'NotAllowedError')
        $('playerstatus').textContent = 'Press Play to start the video.';
    });
  }
  $('resume').onclick = () => select(active, extended, media?.currentTime || position());
  function switchPlayer(movi) {
    return select(active, movi, media?.currentTime ?? position(), false);
  }
  $('engine').onchange = () => switchPlayer($('engine').value === 'movi');
  $('close').onclick = () => {
    ++loadId;
    if (!media?.ended && media?.currentTime) save(media.currentTime);
    teardown();
    resetTracks(true);
    const trigger = $('filelist').querySelector('[aria-current] button');
    active = '';
    markCurrent();
    $('watch').hidden = true;
    if (requested) history.replaceState(null, '', '/archive?' + params);
    (trigger || $('share') || $('another')).focus();
  };
  $('fit').onchange = () => {
    if (!media) return;
    if (extended) media.objectFit = $('fit').value;
    else media.style.objectFit = $('fit').value;
  };
  $('speed').onchange = () => {
    if (media) media.playbackRate = Number($('speed').value);
  };
  if ($('share')) {
    $('share').onclick = async () => {
      const url = location.origin + '/archive?' + params;
      try {
        await navigator.clipboard.writeText(url);
        $('share').querySelector('span').textContent = 'Link copied';
        setTimeout(
          () => ($('share').querySelector('span').textContent = 'Copy archive link'),
          2000,
        );
      } catch {
        window.prompt('Copy this link', url);
      }
    };
  }
  async function copyLink(path) {
    const link = new URL(path, location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      $('playerstatus').textContent = 'Link copied.';
    } catch {
      window.prompt('Copy this link', link);
    }
  }
  $('copy').onclick = () => copyLink(fileUrl('/video', active));
  $('copydl').onclick = () => copyLink(download(active));
  $('find').oninput = () => {
    scanAbort?.abort();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => load(), 160);
  };
  $('more').onclick = () => load(true);
  $('retry').onclick = () => load(Boolean(files.length && next));
  // Only load subtitle bytes after the viewer chooses a file. A search or a
  // second page of results can add more choices without disturbing playback.
  const sidecars = new Map();
  const subtitleGroup = document.createElement('optgroup');
  subtitleGroup.label = 'From archive';
  const audio = $('audio'), captions = $('captions'), message = $('trackstatus');
  let upload, added, nativeTrack, pendingSub;
  const nativeCaptions = () => Array.from(media.textTracks || [])
    .filter((t) => t !== nativeTrack && ['subtitles', 'captions'].includes(t.kind));
  function resetTracks(changed) {
    pendingSub?.abort();
    nativeTrack = null;
    if (changed) upload = added = null;
    message.textContent = '';
    $('timing').hidden = true;
    audio.replaceChildren(new Option('Loading…', ''));
    captions.replaceChildren(new Option('Off', ''));
    audio.disabled = captions.disabled = $('subadd').disabled = true;
  }
  function renderTracks() {
    if (!media || $('subadd').disabled) return;
    // Movi 0.4.1 mirrors declared text tracks only. The demuxer exposes the
    // embedded tracks by stream ID, including same-language commentary.
    const player = extended ? media.player : null;
    const sounds = Array.from(media.audioTracks || []);
    const texts = extended ? player?.getSubtitleTracks() || [] : nativeCaptions();
    const selected = player?.trackManager.getActiveSubtitleTrack()?.id;
    if (added) added.enabled = extended
      ? media.getSubtitleLangs().some((t) => t.active && t.lang === 'custom')
      : nativeTrack?.mode === 'showing';
    const find = () => new Option('Find tracks in Movi…', 'movi');
    const soundLabels = trackLabels(sounds);
    const textLabels = trackLabels(texts);
    audio.replaceChildren();
    for (const [i, sound] of sounds.entries())
      audio.add(new Option(soundLabels[i], String(i), false, sound.enabled));
    if (!sounds.length) audio.add(new Option(extended ? 'No audio' : 'Default', ''));
    captions.replaceChildren(new Option('Off', ''));
    for (const [i, text] of texts.entries()) {
      const on = extended ? selected === text.id : text.mode === 'showing';
      captions.add(new Option(textLabels[i], String(i), false, on));
    }
    if (upload) captions.add(new Option(upload.name, 'upload'));
    if (sidecars.size) captions.append(subtitleGroup);
    if (added?.enabled) captions.value = added.key;
    if (!extended) {
      audio.add(find());
      captions.add(find());
    }
    audio.disabled = audio.options.length <= 1;
    captions.disabled = captions.options.length <= 1;
    $('timing').hidden = !added?.enabled;
    $('delay').textContent = (added?.offset || 0).toFixed(1) + ' s';
  }
  function bindTracks(current) {
    const refresh = () => {
      if (media === current) renderTracks();
    };
    if (extended) {
      for (const name of ['trackschange', 'audiotrackchange', 'subtitletrackchange'])
        current.addEventListener(name, refresh);
      current.addEventListener('aspectchange', () => {
        if (media === current) $('fit').value = current.objectFit;
      });
    } else {
      for (const list of [current.audioTracks, current.textTracks])
        for (const name of ['change', 'addtrack', 'removetrack']) list?.addEventListener(name, refresh);
    }
    current.addEventListener('loadedmetadata', () => {
      if (media !== current) return;
      if (extended) timedText(current);
      $('subadd').disabled = false;
      if (added) applySubtitles();
      refresh();
    }, { once: true });
  }
  // Movi buffers packets for the previous track. Refill the current window
  // immediately on a switch, except for forward-only Deflate streams.
  function refreshWindow(current) {
    if (media !== current || deflated.has(active)) return;
    const time = current.currentTime;
    if (Number.isFinite(time)) current.currentTime = time;
  }
  audio.onchange = () => {
    if (audio.value === 'movi') return switchPlayer(true);
    message.textContent = '';
    const sounds = Array.from(media.audioTracks || []);
    const chosen = sounds[Number(audio.value)];
    if (!chosen) return;
    if (extended) {
      chosen.enabled = true;
      refreshWindow(media);
    } else {
      for (const track of sounds) track.enabled = track === chosen;
    }
    renderTracks();
  };
  captions.onchange = async () => {
    pendingSub?.abort();
    message.textContent = '';
    const key = captions.value;
    if (key === 'movi') return switchPlayer(true);
    if (key === 'upload' || key.startsWith('file:')) {
      if (key !== added?.key) return addSubtitles(key === 'upload' ? upload : sidecars.get(key.slice(5)), key);
      added.enabled = true;
      applySubtitles();
      return;
    }
    const current = media;
    if (!extended) {
      if (nativeTrack) nativeTrack.mode = 'disabled';
      nativeCaptions().forEach((t, i) => t.mode = key === String(i) ? 'showing' : 'disabled');
    } else {
      const player = current.player;
      const id = key ? player.getSubtitleTracks()[Number(key)]?.id : null;
      try {
        await current.selectSubtitleLang(null);
        if (current !== media) return;
        if (!(await player.selectSubtitleTrack(id))) throw Error();
        if (id != null) refreshWindow(current);
      } catch {
        if (current === media) {
          await player.selectSubtitleTrack(null);
          message.textContent = 'This subtitle track could not be decoded. Try a subtitle file.';
        }
      }
    }
    if (current === media) renderTracks();
  };
  function applySubtitles() {
    const { cues, offset, enabled } = added;
    const shifted = cues.map(({ s, e, t }) => ({ start: Math.max(0, s + offset), end: e + offset, text: t }))
      .filter(({ start, end }) => end > start);
    if (extended) {
      // Shift the added cues, not the demuxer. A global delay triggers a
      // complete file scan when switching back to an embedded stream.
      media.removeSubtitleCues('custom');
      media.appendSubtitleCues(shifted, { lang: 'custom', label: 'Added subtitles', select: enabled });
    } else {
      if (enabled) for (const text of nativeCaptions()) text.mode = 'disabled';
      nativeTrack ??= media.addTextTrack('subtitles', 'Added subtitles', '');
      nativeTrack.mode = 'hidden';
      for (const cue of Array.from(nativeTrack.cues || [])) nativeTrack.removeCue(cue);
      for (const { start, end, text } of shifted)
        nativeTrack.addCue(new VTTCue(start, end, text.replace(/&/g, '&amp;').replace(/</g, '&lt;')));
      nativeTrack.mode = enabled ? 'showing' : 'disabled';
    }
    renderTracks();
  }
  async function addSubtitles(file, key) {
    pendingSub?.abort();
    const controller = new AbortController();
    pendingSub = controller;
    message.textContent = 'Reading subtitles…';
    try {
      if (file.size > 2_000_000) throw Error('Choose a subtitle file up to 2 MB.');
      let source = file;
      if (key !== 'upload') {
        const res = await fetch(download(file.name), { signal: controller.signal });
        if (!res.ok || Number(res.headers.get('Content-Length')) !== file.size) {
          await res.body?.cancel();
          throw Error('Could not read this subtitle file. Try downloading it and adding it from your device.');
        }
        source = res;
      }
      const text = await source.text();
      if (controller.signal.aborted) return;
      const cues = parseSubs(text, file.name);
      if (!cues.length) throw Error('No subtitles found. Choose an SRT, VTT, ASS or SSA file.');
      if (cues.length > 10000) throw Error('Choose a subtitle file with up to 10,000 cues.');
      if (key === 'upload') upload = file;
      added = { key, cues, offset: 0, enabled: true };
      applySubtitles();
      message.textContent = '';
    } catch (err) {
      if (controller.signal.aborted) return;
      message.textContent = err.message || 'Could not read these subtitles.';
      renderTracks();
    }
  }
  $('subadd').onclick = () => $('subs').click();
  $('subs').onchange = (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) addSubtitles(file, 'upload');
  };
  for (const [id, step] of [['earlier', -0.5], ['later', 0.5]])
    $(id).onclick = () => {
      if (!added?.enabled) return;
      added.offset += step;
      applySubtitles();
    };
  if (!picker) return load();
  $('choose').onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    $('choose').disabled = true;
    $('localerror').textContent = '';
    try {
      const { openZip } = await import('/local.js');
      savedZip = await openZip(file);
      $('chooser').hidden = true;
      document.querySelector('.files').hidden = false;
      await load();
    } catch (error) {
      $('localerror').textContent = error.message || 'The ZIP could not be opened.';
    } finally {
      $('choose').disabled = false;
      picker.value = '';
    }
  };
}

function trackLabels(tracks) {
  const labels = tracks.map(({ language, label }, index) => {
    let title = language && language !== 'und' ? language : '';
    if (title) {
      try { title = new Intl.DisplayNames(['en'], { type: 'language' }).of(title); } catch {}
    }
    const generic = /^(Track \d+|(Sound|Audio|Subtitle|Text|Video)\s*Handler)$/i;
    const name = label && !generic.test(label.trim()) ? label : '';
    if (title && name && title.toLowerCase() !== name.toLowerCase()) return title + ' · ' + name;
    return title || name || 'Track ' + (index + 1);
  });
  return labels.map((name, i) =>
    labels.indexOf(name) === labels.lastIndexOf(name) ? name : name + ' · ' + (i + 1)
  );
}

// Movi 0.4.1 demuxes MP4 timed text (tx3g) but its slim decoder omits it.
// Read the length-prefixed text, ignoring optional styling boxes.
function timedText(current) {
  const texts = current.player?.getSubtitleTracks();
  if (!texts?.length || !texts.every((t) => t.codec === 'mov_text')) return;
  current.setSubtitleRenderer({
    configure() {},
    render() {},
    setDelay() {},
    destroy() {},
    clear() {
      if (current.player?.trackManager.getActiveSubtitleTrack())
        current.player.videoRenderer?.clearSubtitles();
    },
    pushPacket({ data, timestamp: start, duration }) {
      if (data.length < 2 || !(duration > 0)) return;
      const length = data[0] * 256 + data[1];
      if (!length || length > data.length - 2) return;
      const encoding = data[2] === 0xfe && data[3] === 0xff ? 'utf-16be'
        : data[2] === 0xff && data[3] === 0xfe ? 'utf-16le' : 'utf-8';
      const text = new TextDecoder(encoding).decode(data.subarray(2, 2 + length));
      current.player?.videoRenderer?.setSubtitleCues([{ start, end: start + duration, text }]);
    },
  });
}

// Convert timestamps and strip styling for native and Movi cues.
function stamp(value) {
  const fields = value.trim().replace(',', '.').split(':');
  if (fields.length < 2 || fields.length > 3) return NaN;
  return fields.reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

function parseSubs(text, name) {
  const events = [];
  function cue(start, end, body) {
    const s = stamp(start),
      e = stamp(end);
    const t = body
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
    if (Number.isFinite(s) && Number.isFinite(e) && e > s && t) events.push({ s, e, t });
  }

  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/\.(ass|ssa)$/i.test(name) || /\[events\]/i.test(text)) {
    let inEvents = false;
    let start = 1,
      end = 2,
      body = 9;
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (line.startsWith('[')) inEvents = /^\[events\]/i.test(line);
      if (!inEvents) continue;
      if (/^format\s*:/i.test(line)) {
        const fields = line
          .slice(line.indexOf(':') + 1)
          .toLowerCase()
          .split(',')
          .map((f) => f.trim());
        start = fields.indexOf('start');
        end = fields.indexOf('end');
        body = fields.indexOf('text');
      } else if (/^dialogue\s*:/i.test(line) && body >= 0) {
        // ASS text is the final field and can contain commas.
        const fields = line.slice(line.indexOf(':') + 1).split(',');
        cue(fields[start] || '', fields[end] || '', fields.slice(body).join(','));
      }
    }
  } else {
    for (const block of text.split(/\n\s*\n/)) {
      const match = block.match(/^([0-9:.,]+)\s*-->\s*([0-9:.,]+)[^\n]*\n([\s\S]+)/m);
      if (match) cue(match[1], match[2], match[3]);
    }
  }
  return events.sort((a, b) => a.s - b.s);
}
