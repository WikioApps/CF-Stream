var cues = [],
  subOffset = 0,
  subsOn = false,
  lastText = '';
var cont = null,
  subBox = null,
  subSpan = null,
  hudL = null,
  hudR = null;

function stamp(t) {
  var b = t.trim().replace(',', '.').split(':'),
    o = 0;
  for (var i = 0; i < b.length; i++) o = o * 60 + parseFloat(b[i]);
  return isFinite(o) ? o : 0;
}
function clean(s) {
  return s
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean)
    .join('\n');
}
function parseSubs(text, name) {
  text = text.replace(/^\uFEFF/, '').replace(/\r/g, '');
  var out = [],
    i,
    lines;
  if (/\.(ass|ssa)$/i.test(name) || /\[events\]/i.test(text)) {
    lines = text.split('\n');
    var inEv = false,
      si = 1,
      ei = 2,
      ti = 9,
      n = 10;
    for (i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (/^\[events\]/i.test(l)) {
        inEv = true;
        continue;
      }
      if (/^\[/.test(l) && inEv) {
        inEv = false;
        continue;
      }
      if (!inEv) continue;
      if (/^format\s*:/i.test(l)) {
        var p = l
          .replace(/^format\s*:/i, '')
          .split(',')
          .map(function (s) {
            return s.trim().toLowerCase();
          });
        si = p.indexOf('start');
        ei = p.indexOf('end');
        ti = p.indexOf('text');
        n = p.length;
      } else if (/^dialogue\s*:/i.test(l)) {
        var cur = l.replace(/^dialogue\s*:\s*/i, ''),
          parts = [];
        for (var k = 0; k < n - 1; k++) {
          var c = cur.indexOf(',');
          if (c < 0) {
            parts.push(cur);
            cur = '';
            break;
          }
          parts.push(cur.slice(0, c));
          cur = cur.slice(c + 1);
        }
        parts.push(cur);
        var s = stamp(parts[si] || ''),
          e = stamp(parts[ei] || ''),
          t = clean(parts[ti] || '');
        if (e > s && t) out.push({ s: s, e: e, t: t });
      }
    }
  } else {
    var blocks = text.split(/\n\s*\n/);
    for (i = 0; i < blocks.length; i++) {
      lines = blocks[i].trim().split('\n');
      for (var j = 0; j < lines.length; j++) {
        if (lines[j].indexOf('-->') > -1) {
          var h = lines[j].split('-->');
          var s2 = stamp(h[0]),
            e2 = stamp(h[1].trim().split(/\s+/)[0]),
            t2 = clean(lines.slice(j + 1).join('\n'));
          if (e2 > s2 && t2) out.push({ s: s2, e: e2, t: t2 });
          break;
        }
      }
    }
  }
  out.sort(function (a, b) {
    return a.s - b.s;
  });
  return out;
}
function showSub(txt) {
  if (!subBox || txt === lastText) return;
  lastText = txt;
  subSpan.textContent = txt;
  subBox.style.display = txt ? 'block' : 'none';
}
function paintSub() {
  if (!subsOn || !cues.length) {
    showSub('');
    return;
  }
  var t = player.currentTime - subOffset,
    out = [];
  for (var i = 0; i < cues.length; i++) {
    var c = cues[i];
    if (t >= c.s && t <= c.e) out.push(c.t);
    else if (c.s > t + 2) break;
  }
  showSub(out.join('\n'));
}
setInterval(paintSub, 150);

function syncLabel() {
  document.getElementById('subval').textContent =
    (subOffset >= 0 ? '+' : '') + subOffset.toFixed(1) + 's';
}
document.getElementById('subbtn').onclick = function () {
  document.getElementById('subfile').click();
};
document.getElementById('subfile').onchange = function () {
  var f = this.files && this.files[0];
  if (!f) return;
  var rd = new FileReader();
  rd.onload = function () {
    var parsed = parseSubs(String(rd.result), f.name);
    if (!parsed.length) {
      st.textContent = 'Could not read subtitles from ' + f.name;
      return;
    }
    cues = parsed;
    subsOn = true;
    lastText = '\u0000';
    st.textContent = 'Subtitles loaded: ' + f.name;
    paintSub();
  };
  rd.readAsText(f, 'utf-8');
  this.value = '';
};
document.getElementById('suboff').onclick = function () {
  subsOn = false;
  paintSub();
};
document.getElementById('subm').onclick = function () {
  subOffset = Math.round((subOffset - 0.5) * 10) / 10;
  syncLabel();
  paintSub();
};
document.getElementById('subp').onclick = function () {
  subOffset = Math.round((subOffset + 0.5) * 10) / 10;
  syncLabel();
  paintSub();
};
document.getElementById('aspect').onchange = function () {
  if (cont) cont.style.setProperty('--fit', this.value);
};
