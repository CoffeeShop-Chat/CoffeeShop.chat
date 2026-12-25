#!/usr/bin/env node
// The CoffeeShop mark — a cup that is also a speech bubble — and every static
// file cut from it. One drawing on a 24 x 24 grid; this script writes the SVG
// sources and renders the PNGs, so the website, both apps and the store icon
// cannot drift apart.
//
//   node scripts/renderBrandAssets.mjs
//
// Needs Google Chrome (headless) for the PNGs; CHROME_BIN overrides its path.
// The share card loads its three web fonts from Google Fonts while rendering.
// The hand-written copies of the drawing (the React component, the Android
// vector drawables) are pinned to the same paths by tests/unit/cupMark.test.ts
// and mobile/src/utils/brandAssets.test.ts.
//
// Design: docs/design/2026-12-25-cup-mark-claude-design-prompt.md

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- The drawing -----------------------------------------------------------

export const CUP = 'M4.5 9.5h12V15a4.5 4.5 0 0 1-4.5 4.5H9.5L6 22v-3.2A4.5 4.5 0 0 1 4.5 15z';
export const HANDLE = 'M16.5 11h1a2.3 2.3 0 0 1 0 4.6h-1';
// Glyph cut (under 40 px): two thick wisps, one colour.
export const STEAM_GLYPH = ['M8.5 3c-1 1.2 1 2.3 0 3.6', 'M12.5 3c-1 1.2 1 2.3 0 3.6'];
// Display cut (40 px and up): three thin wisps, in crema.
export const STEAM_DISPLAY = [
  'M7.5 7.6C6.3 6.1 8.9 5.1 7.5 3.1',
  'M10.5 7.6C9.3 5.9 11.9 4.9 10.5 2.6',
  'M13.5 7.6C12.3 6.1 14.9 5.1 13.5 3.1',
];

const INK = '#221912';
const PAPER = '#F2EBDD';
const CARD = '#E8DEC9';
const LINE = '#D1C2A4';
const CREMA = '#C8623B';
const CREMA_TEXT = '#9A4526';
const MUTED_TEXT = '#5A4A3C';
const DARK_INK = '#EFE4D0';
const DARK_CREMA = '#E37A4D';

// The mark's optical centre on the 24 grid (the handle pulls it right of 12).
const CENTRE_X = 12.65;
const CENTRE_Y = 12;

function mark({ cut, cup, steam, indent = '  ' }) {
  const wisps = cut === 'glyph' ? STEAM_GLYPH : STEAM_DISPLAY;
  const width = cut === 'glyph' ? 2 : 1.3;
  return [
    `<g stroke="${steam}" stroke-width="${width}" stroke-linecap="round">`,
    ...wisps.map((d) => `  <path d="${d}"></path>`),
    '</g>',
    `<path d="${CUP}" fill="${cup}"></path>`,
    `<path d="${HANDLE}" stroke="${cup}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>`,
  ].map((line) => indent + line).join('\n');
}

function bareSvg({ cut, cup, steam, size = 96 }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">
${mark({ cut, cup, steam })}
</svg>
`;
}

// The mark on a 64 x 64 tile. `fill` is the share of the tile's width the
// 24-unit drawing takes.
function tileSvg({ shape, fill, cut, ground, cup, steam }) {
  const scale = +((fill * 64) / 24).toFixed(3);
  const x = +(32 - CENTRE_X * scale).toFixed(2);
  const y = +(32 - CENTRE_Y * scale).toFixed(2);
  const back = {
    rounded: `<rect width="64" height="64" rx="14" fill="${ground}"></rect>`,
    circle: `<circle cx="32" cy="32" r="32" fill="${ground}"></circle>`,
    square: `<rect width="64" height="64" fill="${ground}"></rect>`,
  }[shape];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none">
  ${back}
  <g transform="translate(${x} ${y}) scale(${scale})">
${mark({ cut, cup, steam, indent: '    ' })}
  </g>
</svg>
`;
}

const APP_ICON = { fill: 0.675, cut: 'display', ground: INK, cup: PAPER, steam: CREMA };

const shareCardSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" fill="none">
  <rect width="1200" height="630" fill="${PAPER}"></rect>
  <rect x="720" y="0" width="480" height="630" fill="${CARD}"></rect>
  <line x1="720" y1="0" x2="720" y2="630" stroke="${LINE}"></line>

  <text x="80" y="120" font-family="JetBrains Mono, monospace" font-size="18" letter-spacing="3" fill="${CREMA_TEXT}">—— ANONYMOUS CAFÉ · EST. 2026 ——</text>
  <text x="74" y="322" font-family="Bricolage Grotesque, Geist, sans-serif" font-size="150" font-weight="600" letter-spacing="-3" fill="${INK}">Pull up</text>
  <text x="74" y="462" font-family="Bricolage Grotesque, Geist, sans-serif" font-size="150" font-weight="600" letter-spacing="-3" fill="${INK}">a chair.</text>
  <text x="80" y="528" font-family="Geist, sans-serif" font-size="23" fill="${MUTED_TEXT}">Strangers, short notes, slow talk — over a warm cup.</text>
  <text x="80" y="580" font-family="JetBrains Mono, monospace" font-size="15" letter-spacing="1.5" fill="${MUTED_TEXT}">coffeeshop.chat · no email · anonymous by default</text>

  <g transform="translate(770.25 135) scale(15)">
${mark({ cut: 'display', cup: INK, steam: CREMA, indent: '    ' })}
  </g>
</svg>
`;

// --- The files ---------------------------------------------------------------

const svgFiles = {
  // Browser tab: the glyph cut on an ink tile, so it shows on light and dark tabs.
  'client/public/favicon.svg': tileSvg({ shape: 'rounded', fill: 0.79, cut: 'glyph', ground: INK, cup: PAPER, steam: PAPER }),
  'client/public/assets/logo-cup-light.svg': bareSvg({ cut: 'display', cup: INK, steam: CREMA }),
  'client/public/assets/logo-cup-dark.svg': bareSvg({ cut: 'display', cup: DARK_INK, steam: DARK_CREMA }),
  'client/public/assets/icons/logo-cup.svg': bareSvg({ cut: 'display', cup: 'currentColor', steam: CREMA }),
  'client/public/assets/og-card.svg': shareCardSvg,
  'mobile/assets/icon/app-icon.svg': tileSvg({ shape: 'rounded', ...APP_ICON }),
};

const ANDROID_RES = 'mobile/android/app/src/main/res';
const IOS_ASSETS = 'mobile/ios/CoffeeShopMobile/Images.xcassets';
const LEGACY_SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

const pngFiles = [
  // Browser notifications and the PNG tab-icon fallback: the app icon.
  { out: 'client/public/favicon.png', size: 512, svg: tileSvg({ shape: 'rounded', ...APP_ICON }) },
  { out: 'client/public/assets/og-card.png', width: 1200, height: 630, svg: shareCardSvg, webFonts: true },
  { out: 'mobile/assets/icon/play-store-icon-512.png', size: 512, svg: tileSvg({ shape: 'rounded', ...APP_ICON }) },
  // An iPhone icon is a full square with no transparency; iOS rounds it.
  { out: `${IOS_ASSETS}/AppIcon.appiconset/AppIcon.png`, size: 1024, svg: tileSvg({ shape: 'square', ...APP_ICON }), opaque: true },
  // Android 7.x only (8 and later use the adaptive vector drawables).
  ...Object.entries(LEGACY_SIZES).flatMap(([density, size]) => [
    { out: `${ANDROID_RES}/mipmap-${density}/ic_launcher.png`, size, svg: tileSvg({ shape: 'rounded', ...APP_ICON }) },
    { out: `${ANDROID_RES}/mipmap-${density}/ic_launcher_round.png`, size, svg: tileSvg({ shape: 'circle', ...APP_ICON, fill: 0.615 }) },
  ]),
  // In-app glyph: white on transparent, tinted by the app (CupGlyph).
  ...[1, 2, 3].map((n) => ({
    out: `mobile/src/assets/brand/cup-glyph${n === 1 ? '' : `@${n}x`}.png`,
    size: 48 * n,
    svg: bareSvg({ cut: 'glyph', cup: '#FFFFFF', steam: '#FFFFFF' }),
  })),
  // iPhone launch screen: the display cut, light and dark.
  ...[1, 2, 3].flatMap((n) => [
    { out: `${IOS_ASSETS}/LaunchMark.imageset/launch-mark${n === 1 ? '' : `@${n}x`}.png`, size: 96 * n, svg: bareSvg({ cut: 'display', cup: INK, steam: CREMA }) },
    { out: `${IOS_ASSETS}/LaunchMark.imageset/launch-mark-dark${n === 1 ? '' : `@${n}x`}.png`, size: 96 * n, svg: bareSvg({ cut: 'display', cup: DARK_INK, steam: DARK_CREMA }) },
  ]),
];

// --- Rendering ---------------------------------------------------------------

function chromePath() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Google Chrome not found. Set CHROME_BIN to a Chrome or Chromium binary.');
  return found;
}

const FONT_LINK = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600&family=Geist:wght@400&family=JetBrains+Mono:wght@400&display=block">';

function renderPng(chrome, workDir, { out, svg, size, width = size, height = size, webFonts = false, opaque = false }) {
  const page = path.join(workDir, 'page.html');
  fs.writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8">${webFonts ? FONT_LINK : ''}
<style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:${width}px;height:${height}px}</style>
</head><body>${svg}</body></html>`);
  const target = path.join(ROOT, out);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--default-background-color=00000000',
    `--window-size=${width},${height}`,
    ...(webFonts ? ['--virtual-time-budget=8000'] : []),
    `--screenshot=${target}`,
    `file://${page}`,
  ], { stdio: 'ignore' });
  if (opaque) fs.writeFileSync(target, withoutAlpha(fs.readFileSync(target)));
}

// --- PNG: drop the alpha channel (8-bit RGBA in, 8-bit RGB out) -----------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

export function withoutAlpha(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (png[24] === 8 && png[25] === 2) return png; // already RGB: Chrome writes a fully opaque page that way
  if (png[24] !== 8 || png[25] !== 6 || png[28] !== 0) throw new Error('expected a non-interlaced 8-bit RGBA PNG');
  const parts = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  const rgb = Buffer.alloc(height * (1 + width * 3));
  let previous = Buffer.alloc(stride);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)];
    const line = Buffer.from(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? line[i - 4] : 0;
      const up = previous[i];
      const upLeft = i >= 4 ? previous[i - 4] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      line[i] = (line[i] + add) & 0xff;
    }
    const start = row * (1 + width * 3);
    for (let x = 0; x < width; x++) line.copy(rgb, start + 1 + x * 3, x * 4, x * 4 + 3);
    previous = line;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rgb, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Run ---------------------------------------------------------------------

function main() {
  for (const [file, svg] of Object.entries(svgFiles)) {
    fs.writeFileSync(path.join(ROOT, file), svg);
    console.log('wrote   ', file);
  }
  const chrome = chromePath();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-assets-'));
  try {
    for (const job of pngFiles) {
      renderPng(chrome, workDir, job);
      console.log('rendered', job.out);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
