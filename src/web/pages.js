import views from './views.html?raw';
import { html } from '../util.js';

const [, shell, homeView, browseView, problemView] = views.split(
  /<!--\s*@(?:shell|home|browse|problem)\s*-->/,
);
const layout = (title, content, client = false) =>
  shell
    .replace('__TITLE__', () => html(title))
    .replace('<!-- CONTENT -->', () => content)
    .replace(
      '<!-- SCRIPT -->',
      client ? '<script type="module" src="/assets/browser.js"></script>' : '',
    );
export function home(hasBot) {
  return layout('CF Stream | Open an archive', homeView
    .replace('__INTRO__', hasBot
      ? 'Stream a video or download just the file you need. Start with an archive link in Telegram.'
      : 'Open the sample archive to watch a short film or download an individual file.')
    .replace('__PRIMARY_URL__', hasBot ? '/connect' : '/demo')
    .replace('__PRIMARY__', hasBot ? 'Open Telegram bot' : 'Open sample archive')
    .replace('__SECONDARY_URL__', hasBot ? '/demo' : '#how')
    .replace('__SECONDARY__', hasBot ? 'Try the demo' : 'How it works'));
}
export function library(demo = false) {
  return layout(
    (demo ? 'Field notes' : 'Archive') + ' | CF Stream',
    browseView
      .replace('__DEMO__', String(demo))
      .replace('__CAPTION__', demo ? 'Sample archive' : 'Archive browser')
      .replace('__ARCHIVE__', demo ? 'Field notes.zip' : 'Your archive'),
    true,
  );
}
export function errorPage(title, message, botUnavailable = false) {
  return layout(
    title + ' | CF Stream',
    problemView
      .replace('__ACTION_URL__', botUnavailable ? '/demo' : '/connect')
      .replace('__ACTION__', botUnavailable ? 'Explore the demo' : 'Open Telegram bot')
      .replace('__TITLE__', () => html(title))
      .replace('__MESSAGE__', () => html(message)),
  );
}
export const mark =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#23443e"/><path d="m8 15 12-6 12 6-12 6zM8 21l12 6 12-6m-24 6 12 6 12-6" fill="none" stroke="#fff5db" stroke-width="2.2" stroke-linejoin="round"/></svg>';
