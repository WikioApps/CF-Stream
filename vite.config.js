import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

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
  assetsInclude: ['**/*.zip'],
  plugins: [cloudflare({ inspectorPort: 0 })],
});
