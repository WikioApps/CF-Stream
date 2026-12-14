function srcFor(name) {
  return '/video?file=' + encodeURIComponent(name) + '&' + q;
}
function rfc(s) {
  return encodeURIComponent(s).replace(/['()*]/g, function (c) {
    return '%' + c.charCodeAt(0).toString(16).toUpperCase();
  });
}
function baseName(name) {
  return name.split(/[\/\\]/).pop() || 'file';
}
function extFor(name) {
  var full = location.origin + srcFor(name),
    ua = navigator.userAgent;
  if (/Android/i.test(ua)) {
    return {
      href:
        'intent://' +
        full.replace(/^https?:\/\//, '') +
        '#Intent;scheme=' +
        location.protocol.replace(':', '') +
        ';action=android.intent.action.VIEW;type=video/*;end',
      text: 'Open in VLC / MX Player',
    };
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return {
      href: 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(full),
      text: 'Open in VLC',
    };
  }
  return {
    href:
      '/playlist/' +
      rfc(baseName(name).replace(/\.[^.]+$/, '')) +
      '.m3u?file=' +
      rfc(name) +
      '&' +
      q,
    text: 'Open in VLC / mpv (playlist)',
  };
}
function dlFor(name) {
  return '/download/' + rfc(baseName(name)) + '?file=' + rfc(name) + '&' + q;
}
function playable(name) {
  return /\.(mp4|m4v|webm|ogv|mkv|mov)$/i.test(name);
}
function sizeText(n) {
  var u = ['B', 'KB', 'MB', 'GB', 'TB'],
    i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return (i ? n.toFixed(1) : n) + ' ' + u[i];
}
function mimeFor(name) {
  return /\.webm$/i.test(name) ? 'video/webm' : /\.ogv$/i.test(name) ? 'video/ogg' : 'video/mp4';
}
function getPos(name) {
  try {
    return parseFloat(localStorage.getItem('pos:' + name)) || 0;
  } catch (e) {
    return 0;
  }
}
function setPos(name, t) {
  try {
    localStorage.setItem('pos:' + name, String(t));
  } catch (e) {}
}

function play(i) {
  idx = i;
  var name = names[i];
  cues = [];
  subsOn = false;
  paintSub();
  buttons.forEach(function (b, k) {
    b.className = k === i ? 'name active' : 'name';
  });
  st.textContent = 'Playing: ' + name;
  copyBtn.style.display = copyDl.style.display = dlBtn.style.display = 'inline-block';
  dlBtn.href = dlFor(name);
  var x = extFor(name);
  extBtn.href = x.href;
  extBtn.textContent = x.text;
  extBtn.style.display = 'inline-block';
  moviBtn.href = '/movi?file=' + encodeURIComponent(name) + '&' + q;
  moviBtn.style.display = 'inline-block';
  player.once('loadedmetadata', function () {
    var p = getPos(name);
    if (p > 5 && p < player.duration - 10) player.currentTime = p;
    player.play();
  });
  player.source = {
    type: 'video',
    title: name,
    sources: [{ src: srcFor(name), type: mimeFor(name) }],
  };
}

player.on('timeupdate', function () {
  if (idx < 0) return;
  var now = Date.now();
  if (now - lastSave > 5000) {
    lastSave = now;
    setPos(names[idx], player.currentTime);
  }
});
player.on('error', function () {
  st.textContent =
    'This browser cannot play this file. Try Browser player 2, or open it in VLC / mpv.';
});
player.on('ended', function () {
  if (idx >= 0) setPos(names[idx], 0);
  for (var n = idx + 1; n < names.length; n++) {
    if (playable(names[n])) {
      play(n);
      break;
    }
  }
});

function copyText(btn, path) {
  var link = location.origin + path,
    label = btn.textContent;
  var manual = function () {
    prompt('Copy this link:', link);
  };
  if (!navigator.clipboard) return manual();
  navigator.clipboard.writeText(link).then(function () {
    btn.textContent = 'Copied!';
    setTimeout(function () {
      btn.textContent = label;
    }, 2000);
  }, manual);
}
copyBtn.onclick = function () {
  copyText(copyBtn, srcFor(names[idx]));
};
copyDl.onclick = function () {
  copyText(copyDl, dlFor(names[idx]));
};

if (!q) {
  st.textContent = 'Open this page using the link your Telegram bot sends you.';
} else {
  fetch('/list?' + q)
    .then(function (r) {
      if (!r.ok)
        return r.text().then(function (t) {
          throw new Error(t);
        });
      return r.json();
    })
    .then(function (files) {
      names = files.map(function (f) {
        return f.name;
      });
      st.textContent = files.length
        ? 'Tap a video to play, or download any file:'
        : 'No files found (they may be compressed inside the archive).';
      files.forEach(function (f, i) {
        var row = document.createElement('div');
        row.className = 'row';
        var b = document.createElement(playable(f.name) ? 'button' : 'span');
        b.className = 'name';
        b.textContent = f.name;
        if (playable(f.name))
          b.onclick = function () {
            play(i);
          };
        var size = document.createElement('small');
        size.textContent = sizeText(f.size);
        var a = document.createElement('a');
        a.className = 'btn';
        a.href = dlFor(f.name);
        a.download = baseName(f.name);
        a.textContent = 'Download';
        row.appendChild(b);
        row.appendChild(size);
        row.appendChild(a);
        list.appendChild(row);
        buttons.push(b);
      });
    })
    .catch(function (e) {
      st.textContent = 'Error: ' + e.message;
    });
}
