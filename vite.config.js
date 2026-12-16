import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import { rolldown } from 'rolldown';

// Reuse the ZIP reader in browsers without exposing any Worker bindings.
for (const [name, format] of [['device', 'iife'], ['local', 'es']]) {
  const bundle = await rolldown({ input: 'src/web/' + name + '.js', platform: 'browser' });
  await bundle.write({ file: 'public/' + name + '.js', format, minify: true });
  await bundle.close();
}

// Ship one local sprite containing only the Phosphor glyphs used by the interface.
const icons = 'node_modules/@phosphor-icons/core';
const glyphs = [
  'plus',
  'arrow-up',
  'clock-counter-clockwise',
  'book-open',
  'speaker-high',
  'monitor-play',
  'arrow-up-right',
  'moon',
  'sun',
  'telegram-logo-fill',
  'x',
  'link-simple',
  'clipboard',
  'arrow-right',
  'clock',
  'lock-simple',
  'arrow-square-out',
  'download-simple',
  'arrow-left',
  'copy',
  'folder-open',
  'file-archive',
  'magnifying-glass',
  'file-video',
  'file-text',
  'subtitles',
  'file',
  'file-audio',
  'file-image',
  'play-fill',
  'warning-circle',
  'spinner-gap',
  'trash',
];
mkdirSync('public/icons', { recursive: true });
copyFileSync(icons + '/LICENSE', 'public/icons/LICENSE');
const symbols = glyphs.map((id) => {
  const style = id.endsWith('-fill') ? 'fill' : 'regular';
  const svg = readFileSync(`${icons}/assets/${style}/${id}.svg`, 'utf8');
  return svg
    .replace(/<svg [^>]*>/, `<symbol id="${id}" viewBox="0 0 256 256">`)
    .replace('</svg>', '</symbol>');
});
// The navigation mark and the favicon share the same folder-and-play glyph.
const mark = readFileSync('public/assets/stream.svg', 'utf8');
symbols.push(
  mark.replace(/<svg [^>]*>/, '<symbol id="stream" viewBox="0 0 48 44">').replace('</svg>', '</symbol>'),
);
writeFileSync(
  'public/icons/ui.svg',
  `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>`,
);

const font = 'node_modules/@fontsource-variable/dm-sans';
mkdirSync('public/fonts', { recursive: true });
copyFileSync(font + '/files/dm-sans-latin-wght-normal.woff2', 'public/fonts/dm-sans.woff2');
copyFileSync(font + '/LICENSE', 'public/fonts/LICENSE');

const library = 'node_modules/movi-player';
const vendor = 'public/player/0.4.1';
mkdirSync(vendor, { recursive: true });
copyFileSync(library + '/dist/movi.wasm', vendor + '/movi.wasm');
copyFileSync(library + '/LICENSE', vendor + '/LICENSE');
const player = readFileSync(library + '/dist/element.slim.global.js', 'utf8').replace(
  /@import url\('https:\/\/fonts\.googleapis\.com\/[^']+'\);/g,
  '@font-face{font-family:Inter;src:local(Arial)}',
);
writeFileSync(
  vendor + '/element.slim.global.js',
  '/* CF Stream modification: use locally installed fonts. */\n' + player,
);

export default defineConfig({
  plugins: [cloudflare({ inspectorPort: 0 })],
});
