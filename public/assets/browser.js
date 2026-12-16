function theme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  document.getElementById('theme')?.setAttribute('aria-pressed', String(dark));
}
try {
  theme(localStorage.getItem('theme') === 'dark');
} catch {}

const $ = (id) => document.getElementById(id);
const recentKey = 'cfstream:recent';
function recent() {
  try {
    return JSON.parse(sessionStorage.getItem(recentKey) || '[]').filter(
      ({ exp }) => exp > Date.now() / 1000,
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
    $('history').textContent =
      'Archives you open in this tab will appear here until their links expire.';
  for (const entry of entries) {
    const a = document.createElement('a');
    a.href = '/archive?' + entry.query;
    a.textContent = entry.title;
    $('history').append(a);
  }
}
function setupForm() {
  const form = $('open');
  const source = form.querySelector('input');
  const parts = $('parts');
  const feedback = $('feedback');
  const max = Number(form.dataset.max);
  let pending;
  const reset = () => {
    pending?.abort();
    feedback.textContent = '';
    $('submit').disabled = false;
    $('submit').querySelector('span').textContent = 'Open';
    const fields = parts.querySelectorAll('input');
    $('add').disabled = fields.length >= max;
    fields.forEach((field, i) => {
      field.placeholder = fields.length === 1 ? 'Paste archive link' : 'Part ' + (i + 1) + ' link';
      field.setAttribute('aria-label', field.placeholder);
    });
  };
  form.oninput = reset;
  $('paste').onclick = async () => {
    reset();
    source.focus();
    try {
      source.value = (await navigator.clipboard.readText()).trim();
      if (!source.value) feedback.textContent = 'Your clipboard is empty.';
    } catch {
      feedback.textContent = 'Paste the link directly into the field.';
    }
  };
  $('add').onclick = () => {
    const row = $('part').content.firstElementChild.cloneNode(true);
    row.querySelector('button').onclick = () => {
      row.remove();
      reset();
      $('add').focus();
    };
    parts.append(row);
    reset();
    row.querySelector('input').focus();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const links = Array.from(parts.querySelectorAll('input'), (field) => field.value.trim());
    feedback.textContent = '';
    const controller = new AbortController();
    pending = controller;
    $('submit').disabled = true;
    $('submit').querySelector('span').textContent = 'Opening…';
    try {
      const res = await fetch('/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parts: links }),
        signal: controller.signal,
      });
      const result = await res.json();
      if (!res.ok) {
        reset();
        feedback.textContent = result.error;
        return;
      }
      location.assign(result.url);
    } catch {
      if (controller.signal.aborted) return;
      reset();
      feedback.textContent = 'Could not reach CF Stream. Check your connection and try again.';
    }
  };
  window.addEventListener('pageshow', reset);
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
      $(button.dataset.dialog).showModal();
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

function setupArchive() {
  const main = $('main'),
    demo = main.dataset.demo === 'true',
    params = new URLSearchParams($('open') ? '' : location.search);
  const requested = params.get('file');
  for (const key of ['file', 'offset', 'search']) params.delete(key);
  const base = demo ? '/demo' : '';
  const fileUrl = (path, name) => {
    const p = new URLSearchParams(params);
    p.set('file', name);
    return base + path + '?' + p;
  };
  const leaf = (name) => name.split(/[\\/]/).pop() || name;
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
  function element(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  let files = [],
    next = null,
    active = '',
    media = null,
    extended = false,
    loadId = 0,
    scanAbort,
    track = null,
    cues = [],
    offset = 0,
    lastSave = 0,
    engineLoad,
    searchTimer;
  const loc = () => 'cfstream:' + (params.get('k') || 'demo') + ':' + active;
  const position = () => {
    try {
      return Number(localStorage.getItem(loc())) || 0;
    } catch {
      return 0;
    }
  };
  function save(value) {
    try {
      localStorage.setItem(loc(), String(value));
    } catch {}
  }
  function notice(text) {
    $('notice').textContent = text;
    $('notice').hidden = !text;
  }
  function row(file) {
    const r = $('row').content.firstElementChild.cloneNode(true);
    const type = playable(file.name)
      ? 'video'
      : /\.(vtt|srt|ass|ssa)$/i.test(file.name)
        ? 'subtitles'
        : 'file';
    const thumbnail = r.querySelector('.fileicon');
    thumbnail.classList.add(type);
    if (demo && type === 'video') thumbnail.classList.add('poster');
    r.querySelector('.fname').textContent = file.name;
    r.querySelector('.size').textContent = byteSize(file.size);
    const play = r.querySelector('button');
    if (type === 'video') {
      play.setAttribute('aria-label', 'Play ' + file.name);
      play.onclick = () => select(file.name);
    } else play.remove();
    const a = r.querySelector('a');
    a.href = download(file.name);
    a.download = leaf(file.name);
    a.setAttribute('aria-label', 'Download ' + file.name);
    a.title = 'Download ' + file.name;
    return r;
  }
  let firstLoad = true;
  async function load(append = false) {
    scanAbort?.abort();
    const ac = new AbortController();
    scanAbort = ac;
    const p = new URLSearchParams(params);
    p.set('offset', String(append ? next || 0 : 0));
    p.set('search', $('find').value.trim());
    $('more').hidden = true;
    $('retry').hidden = true;
    notice('');
    $('filelist').setAttribute('aria-busy', 'true');
    if (!append) {
      files = [];
      $('filelist').replaceChildren();
    }
    try {
      const res = await fetch(base + '/list?' + p, { signal: ac.signal });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.error || 'The file list could not be loaded.');
      }
      const data = await res.json();
      if (ac.signal.aborted) return;
      $('title').textContent = data.title;
      if (!$('open')) document.title = data.title + ' · CF Stream';
      if (firstLoad && !demo) remember(data.title, params);
      $('summary').textContent =
        data.count +
        ' ' +
        (data.count === 1 ? 'file' : 'files') +
        ' · ' +
        byteSize(data.total) +
        (demo
          ? ''
          : ' · Expires ' +
            new Date(params.get('exp') * 1000).toLocaleString(undefined, {
              dateStyle: 'short',
              timeStyle: 'short',
            }));
      const group = document.createDocumentFragment();
      for (const file of data.files) {
        files.push(file);
        group.append(row(file));
      }
      $('filelist').append(group);
      next = data.next;
      $('more').hidden = next === null;
      const messages = [];
      if (!files.length)
        messages.push(
          $('find').value
            ? 'No files match that name.'
            : data.skipped
              ? 'No files can be opened from this archive. Use an unencrypted archive in Store mode.'
              : 'This archive has no available files.',
        );
      if (data.skipped && files.length)
        messages.push(data.skipped + ' compressed, encrypted or incomplete files were left out.');
      if (data.partial)
        messages.push('This list is partial. The archive reached the scanning limit.');
      notice(messages.join(' '));
      if (firstLoad && requested && playable(requested))
        select(requested, location.pathname.endsWith('/movi'));
      firstLoad = false;
    } catch (e) {
      if (ac.signal.aborted) return;
      $('summary').textContent = 'File list unavailable';
      notice(e.message);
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
    track = null;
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
  async function select(name, compat = false, at) {
    const version = ++loadId,
      changed = active !== name;
    if (active && !media?.ended && media?.currentTime > 0) save(media.currentTime);
    teardown();
    if (changed) {
      cues = [];
      offset = 0;
      $('delay').textContent = '0.0 s';
    }
    active = name;
    extended = compat;
    const resume = at ?? position();
    $('watch').hidden = false;
    $('filmname').textContent = leaf(name);
    $('savedl').href = download(name);
    $('savedl').download = leaf(name);
    $('external').href = openExternal(name);
    $('engine').textContent = extended ? 'Use standard player' : 'Compatibility player';
    $('options').hidden = extended;
    $('playerstatus').textContent = extended ? 'Loading the compatibility player…' : '';
    $('watch').scrollIntoView({ block: 'start', behavior: 'instant' });
    $('close').focus({ preventScroll: true });
    if (extended) {
      try {
        await loadEngine();
      } catch {
        if (version === loadId)
          $('playerstatus').textContent =
            'Compatibility player could not load. Try the standard player or open the file in VLC.';
        return;
      }
      if (loadId !== version) return;
      media = document.createElement('movi-player');
      for (const a of ['controls', 'autoplay', 'subtitlepicker']) media.setAttribute(a, '');
      media.setAttribute('wasmurl', '/player/0.4.1/movi.wasm');
      media.setAttribute('title', leaf(name));
      if (resume > 4) media.setAttribute('startat', String(Math.floor(resume)));
      media.setAttribute('src', new URL(fileUrl('/video', name), location.origin).href);
      $('playerstatus').textContent = 'Use the player settings for audio tracks and subtitles.';
      media.addEventListener('errordisplay', () => {
        $('playerstatus').textContent =
          'This format could not be played here. Try the external player or download the file.';
      });
    } else {
      media = element('video');
      media.controls = true;
      media.playsInline = true;
      media.preload = 'metadata';
      media.style.objectFit = $('fit').value;
      media.src = fileUrl('/video', name);
      media.addEventListener(
        'loadedmetadata',
        () => {
          if (version !== loadId) return;
          if (resume > 4 && resume < media.duration - 3) media.currentTime = resume;
          media.playbackRate = Number($('speed').value);
          media.play().catch(() => {});
          applySubtitles();
        },
        { once: true },
      );
      media.addEventListener('error', () => {
        if (version === loadId)
          $('playerstatus').textContent =
            'Playback stopped. Check the source link, or try the compatibility player for other audio and video formats.';
      });
      let tap;
      media.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'touch') return;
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
      const following = ix >= 0 && files.slice(ix + 1).find((f) => playable(f.name));
      if (following) {
        active = '';
        select(following.name);
      }
    });
    $('screen').append(current);
  }
  $('engine').onclick = () => select(active, !extended, media?.currentTime || position());
  $('close').onclick = () => {
    ++loadId;
    if (!media?.ended && media?.currentTime) save(media.currentTime);
    teardown();
    active = '';
    $('watch').hidden = true;
    $('find').focus();
  };
  $('fit').onchange = () => {
    if (media) media.style.objectFit = $('fit').value;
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
  $('retry').onclick = () => load();
  function applySubtitles() {
    if (!media || extended || !media.addTextTrack) return;
    if (!track && !cues.length) return;
    if (!track) track = media.addTextTrack('subtitles', 'Uploaded subtitles', '');
    track.mode = 'hidden';
    for (const cue of Array.from(track.cues || [])) track.removeCue(cue);
    for (const c of cues) {
      const start = Math.max(0, c.s + offset),
        end = c.e + offset;
      if (end > start)
        track.addCue(new VTTCue(start, end, c.t.replace(/&/g, '&amp;').replace(/</g, '&lt;')));
    }
    track.mode = cues.length ? 'showing' : 'disabled';
  }
  $('subadd').onclick = () => $('subs').click();
  $('subs').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw Error('Choose a subtitle file smaller than 2 MB.');
      const version = loadId,
        parsed = parseSubs(await file.text(), file.name);
      if (version !== loadId) return;
      if (!parsed.length)
        throw Error('No subtitle cues found. Choose an SRT, VTT, ASS or SSA file.');
      cues = parsed;
      applySubtitles();
      $('playerstatus').textContent = 'Subtitles loaded · ' + file.name;
    } catch (err) {
      $('playerstatus').textContent = err.message;
    }
  };
  $('suboff').onclick = () => {
    cues = [];
    applySubtitles();
    $('playerstatus').textContent = 'Subtitles off.';
  };
  for (const [id, step] of [
    ['earlier', -0.5],
    ['later', 0.5],
  ])
    $(id).onclick = () => {
      offset += step;
      $('delay').textContent = offset.toFixed(1) + ' s';
      applySubtitles();
    };
  load();
}
// Subtitle files stay on this device. Convert timestamps and strip styling for native cues.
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
