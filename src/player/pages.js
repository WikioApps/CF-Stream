import standardPage from './standard/page.html?raw';
import standardStyles from './standard/style.css?raw';
import setup from './standard/setup.js?raw';
import subtitles from './standard/subtitles.js?raw';
import gestures from './standard/gestures.js?raw';
import playback from './standard/playback.js?raw';
import moviPage from './movi/page.html?raw';
import moviStyles from './movi/style.css?raw';
import moviScript from './movi/player.js?raw';

function renderPage(page, styles, ...scripts) {
  return page
    .replace('/* @inline styles */', () => styles)
    .replace('/* @inline script */', () => scripts.join('\n'));
}

export const PAGE = renderPage(standardPage, standardStyles, setup, subtitles, gestures, playback);
export const MOVI_PAGE = renderPage(moviPage, moviStyles, moviScript);
