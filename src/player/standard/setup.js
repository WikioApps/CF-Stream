var q = location.search.slice(1);
var st = document.getElementById('status');
var list = document.getElementById('list');
var copyBtn = document.getElementById('copy');
var names = [],
  buttons = [],
  idx = -1,
  lastSave = 0;
var dlBtn = document.getElementById('dl');
var copyDl = document.getElementById('copydl');
var extBtn = document.getElementById('ext');
var moviBtn = document.getElementById('movi');

var player = new Plyr('#v', {
  controls: [
    'play-large',
    'rewind',
    'play',
    'fast-forward',
    'progress',
    'current-time',
    'duration',
    'mute',
    'volume',
    'settings',
    'pip',
    'fullscreen',
  ],
  settings: ['speed'],
  speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] },
  seekTime: 10,
  keyboard: { focused: true, global: true },
});
