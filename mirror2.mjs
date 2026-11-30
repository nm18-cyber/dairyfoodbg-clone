// Second pass: mirror dynamically-referenced assets (main.js + GSAP + .glb + fonts)
// and rewrite their references in main.js and index.html.
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const BASE = 'https://dairyfoodbg.com/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const log = (...a) => console.log(...a);

async function fetchBuf(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Referer': BASE } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}
function localRelFor(absUrl) {
  const u = new URL(absUrl);
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/') || p === '') p += 'index.html';
  return path.posix.join('assets', u.host, p).replace(/^\/+/, '');
}
function absLocalFor(absUrl) { return path.join(ROOT, localRelFor(absUrl).split('/').join(path.sep)); }
async function download(absUrl) {
  const localAbs = absLocalFor(absUrl);
  try { const s = await stat(localAbs); if (s.size > 0) return localAbs; } catch {}
  await mkdir(path.dirname(localAbs), { recursive: true });
  const buf = await fetchBuf(absUrl);
  await writeFile(localAbs, buf);
  log('DL', absUrl, '->', path.relative(ROOT, localAbs), `(${buf.length}b)`);
  return localAbs;
}
function collectCssUrls(css, baseForResolve) {
  const out = new Set();
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    const ref = m[1].trim(); if (!ref || ref.startsWith('data:')) continue;
    try { out.add(new URL(ref, baseForResolve).href); } catch {}
  }
  return out;
}

// ---- main.js ----
const mainUrl = 'https://dairy-food.pages.dev/main.js';
log('Downloading main.js...');
const mainLocal = await download(mainUrl);
let main = await readFile(mainLocal, 'utf8');

// find absolute URLs inside main.js
const jsUrls = new Set();
for (const m of main.matchAll(/https?:\/\/[^"'`\s)]+/g)) {
  let u; try { u = new URL(m[0]); } catch { continue; }
  if (u.host === 'www.w3.org') continue;
  jsUrls.add(u.href);
}
log(`main.js references ${jsUrls.size} absolute URLs`);
const fromDir = path.posix.dirname(localRelFor(mainUrl));
for (const url of jsUrls) {
  let local;
  try { local = await download(url); } catch (e) { log('  skip', url, e.message); continue; }
  const toRel = localRelFor(url);
  let rel = path.posix.relative(fromDir, toRel); if (!rel.startsWith('.')) rel = './' + rel;
  main = main.split(url).join(rel);
  // also handle protocol-relative / root-relative forms
  const noProto = url.replace(/^https?:/, ''); if (noProto !== url) main = main.split(noProto).join(rel);
}
await writeFile(mainLocal, main);

// ---- GSAP files + loader base in index.html ----
const gsapBase = 'https://cdn.prod.website-files.com/gsap/3.15.0/';
const gsapFiles = ['gsap', 'ScrollTrigger', 'Flip', 'SplitText', 'CustomEase'].map(n => `${gsapBase}${n}.min.js`);
for (const g of gsapFiles) { try { await download(g); } catch (e) { log('  gsap skip', g, e.message); } }

// ---- rewrite index.html string literals ----
let html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
const htmlRewrite = [
  [mainUrl, './' + localRelFor(mainUrl)],
  [gsapBase, './' + localRelFor(gsapBase)],
  // og image + jsonld logos (download then rewrite)
];
// download + rewrite og:image and JSON-LD logo absolute urls
for (const m of html.matchAll(/https?:\/\/[^"'`\s)]+/g)) {
  const u = new URL(m[0]);
  if (u.host === 'www.w3.org' || u.host === 'www.branda.bg') continue;
  if (u.pathname === '/' || u.pathname === '') continue;
  // only handle assets we can mirror (images)
  if (!/\.(webp|png|jpg|jpeg|svg|glb|woff2?|ico)$/i.test(u.pathname)) continue;
  try {
    await download(u.href);
    htmlRewrite.push([u.href, './' + localRelFor(u.href)]);
  } catch {}
}
for (const [from, to] of htmlRewrite) { if (from !== to) html = html.split(from).join(to); }
await writeFile(path.join(ROOT, 'index.html'), html);

log('\nSecond pass done.');
const leftover = new Set();
for (const m of html.matchAll(/https?:\/\/[^"'`\s)]+/g)) {
  const u = new URL(m[0]);
  if (u.host === 'www.w3.org' || u.host === 'www.branda.bg') continue;
  if (u.host.endsWith('dairyfoodbg.com') || u.host.endsWith('schema.org')) continue;
  if (u.host === 'www.googletagmanager.com' || u.host === 'www.clarity.ms') continue;
  leftover.add(m[0]);
}
if (leftover.size) { log('Remaining external in HTML:'); for (const l of leftover) log('  ', l); }
else log('No remaining external asset URLs in HTML.');