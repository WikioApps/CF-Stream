var MOVI = 'https://cdn.jsdelivr.net/npm/movi-player@0.4.1/dist/';
var file = '',
  rest = [];
location.search
  .slice(1)
  .split('&')
  .forEach(function (kv) {
    if (kv.indexOf('file=') === 0) {
      try {
        file = decodeURIComponent(kv.slice(5).replace(/\+/g, ' '));
      } catch (e) {
        file = kv.slice(5);
      }
    } else if (kv) rest.push(kv);
  });
var q = rest.join('&');
var msg = document.getElementById('msg');
var base = file.split(/[\/\\]/).pop() || file;
document.getElementById('name').textContent = base;
document.getElementById('back').href = '/?' + q;
document.title = base || 'Browser player 2';

function getPos(n) {
  try {
    return parseFloat(localStorage.getItem('pos:' + n)) || 0;
  } catch (e) {
    return 0;
  }
}
function setPos(n, t) {
  try {
    localStorage.setItem('pos:' + n, String(t));
  } catch (e) {}
}

function start() {
  var el = document.createElement('movi-player');
  el.setAttribute('controls', '');
  el.setAttribute('autoplay', '');
  el.setAttribute('subtitlepicker', '');
  el.setAttribute('theme', 'dark');
  el.setAttribute('title', base);
  el.setAttribute('wasmurl', MOVI + 'movi.wasm');
  var p = getPos(file);
  if (p > 5) el.setAttribute('startat', String(Math.floor(p)));
  el.setAttribute('src', location.origin + '/video?file=' + encodeURIComponent(file) + '&' + q);
  var last = 0;
  el.addEventListener('timeupdate', function () {
    var now = Date.now();
    if (now - last > 5000 && el.currentTime > 0) {
      last = now;
      setPos(file, el.currentTime);
    }
  });
  el.addEventListener('ended', function () {
    setPos(file, 0);
  });
  el.addEventListener('errordisplay', function (e) {
    var d = e.detail || {};
    msg.textContent =
      'Player error: ' +
      (d.message || d.title || 'this file cannot be played here') +
      ' You can also open the stream in VLC / mpv.';
  });
  document.getElementById('wrap').appendChild(el);
  msg.textContent =
    'Use the gear menu to change the audio track or subtitles. "Add subtitle file" is in the subtitle menu.';
}

if (!file || !q) {
  msg.textContent = 'Open this page with the Browser player 2 button on the player page.';
} else {
  var sc = document.createElement('script');
  sc.src = MOVI + 'element.slim.global.js';
  sc.onload = function () {
    if (window.customElements) customElements.whenDefined('movi-player').then(start);
    else msg.textContent = 'This browser is too old for this player.';
  };
  sc.onerror = function () {
    msg.textContent =
      'Could not load the player library. Check your connection, or open the stream in VLC / mpv.';
  };
  document.head.appendChild(sc);
}
