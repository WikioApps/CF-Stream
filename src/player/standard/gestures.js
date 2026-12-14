var lastTap = 0,
  lastZone = null,
  burst = 0,
  burstZone = null,
  burstUntil = 0,
  touchAt = 0,
  hudTimer = null;

function zoneOf(x) {
  var r = cont.getBoundingClientRect();
  if (!r.width) return null;
  var rel = x - r.left;
  if (rel < r.width * 0.35) return 'l';
  if (rel > r.width * 0.65) return 'r';
  return null;
}
function onControls(el) {
  return (
    el && el.closest && el.closest('.plyr__controls, .plyr__control, button, input, select, a')
  );
}
function seekSide(z) {
  var step = 10,
    dur = player.duration || 0;
  var t = player.currentTime + (z === 'l' ? -step : step);
  player.currentTime = dur ? Math.max(0, Math.min(dur, t)) : Math.max(0, t);
  var now = Date.now();
  if (burstZone === z && now < burstUntil) burst += step;
  else {
    burstZone = z;
    burst = step;
  }
  burstUntil = now + 750;
  hudL.classList.remove('show');
  hudR.classList.remove('show');
  var h = z === 'l' ? hudL : hudR;
  h.textContent = z === 'l' ? '\u00AB ' + burst + 's' : burst + 's \u00BB';
  h.classList.add('show');
  clearTimeout(hudTimer);
  hudTimer = setTimeout(function () {
    h.classList.remove('show');
    burst = 0;
    burstZone = null;
  }, 750);
}

function setupOverlays() {
  if (cont) return;
  var c = player.elements && player.elements.container;
  if (!c) return;
  cont = c;
  subBox = document.createElement('div');
  subBox.id = 'subs';
  subSpan = document.createElement('span');
  subBox.appendChild(subSpan);
  cont.appendChild(subBox);
  hudL = document.createElement('div');
  hudL.className = 'hud l';
  hudR = document.createElement('div');
  hudR.className = 'hud r';
  cont.appendChild(hudL);
  cont.appendChild(hudR);

  cont.addEventListener(
    'touchend',
    function (e) {
      if (onControls(e.target)) return;
      var tch = (e.changedTouches && e.changedTouches[0]) || null;
      var z = zoneOf(tch ? tch.clientX : 0);
      var now = Date.now();
      if (z && z === lastZone && now - lastTap < 320) {
        e.preventDefault();
        e.stopPropagation();
        lastTap = now;
        touchAt = now;
        seekSide(z);
        return;
      }
      lastTap = now;
      lastZone = z;
    },
    { passive: false, capture: true },
  );

  cont.addEventListener(
    'dblclick',
    function (e) {
      if (onControls(e.target)) return;
      var z = zoneOf(e.clientX);
      if (Date.now() - touchAt < 500) {
        if (z) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (!z) return;
      e.preventDefault();
      e.stopPropagation();
      seekSide(z);
    },
    true,
  );
}
setupOverlays();
player.on('ready', setupOverlays);
