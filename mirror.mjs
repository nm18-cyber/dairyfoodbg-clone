// Mirror dairyfoodbg.com into a self-contained local clone.
// Downloads HTML + all referenced assets, mirrors them under ./assets/<host>/<path>,
// and rewrites absolute URLs to local relative paths in HTML and CSS.
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const ASSETS = path.join(ROOT, 'assets');
const BASE = 'https://dairyfoodbg.com/';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// Hosts we keep as external (consent-gated tracking) — do not mirror, leave as-is.
const EXTERNAL_KEEP = new Set(['www.googletagmanager.com', 'www.clarity.ms', 'www.google-analytics.com']);

const verbose = process.argv.includes('-v');
const log = (...a) => { if (verbose) console.log(...a); };
const always = console.log;

async function fetchBuf(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Referer': BASE } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function localRelFor(absUrl) {
  const u = new URL(absUrl);
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/') || p === '') p += 'index.html';
  // namespace by host to avoid collisions
  const rel = path.posix.join('assets', u.host, p);
  return rel.replace(/^\/+/, '');
}

function absLocalFor(absUrl) {
  return path.join(ROOT, localRelFor(absUrl).split('/').join(path.sep));
}

async function download(absUrl) {
  const u = new URL(absUrl);
  if (EXTERNAL_KEEP.has(u.host)) return { skipped: true };
  const localAbs = absLocalFor(absUrl);
  try {
    const s = await stat(localAbs);
    if (s.size > 0) return { path: localAbs, cached: true };
  } catch {}
  await mkdir(path.dirname(localAbs), { recursive: true });
  const buf = await fetchBuf(absUrl);
  await writeFile(localAbs, buf);
  log('DL', absUrl, '->', path.relative(ROOT, localAbs), `(${buf.length}b)`);
  return { path: localAbs, buf };
}

// ---------- 1. HTML ----------
always('Fetching HTML...');
const htmlBuf = await fetchBuf(BASE);
let html = htmlBuf.toString('utf8');
await writeFile(path.join(ROOT, 'index.html'), html);

// collect asset URLs from HTML
function collectHtmlUrls(src) {
  const urls = new Set();
  const add = (v) => {
    if (!v) return;
    v = v.trim();
    if (v.startsWith('data:')) return;
    let abs;
    try { abs = new URL(v, BASE).href; } catch { return; }
    const u = new URL(abs);
    if (u.pathname === '/' || u.pathname === '') return; // skip host roots (preconnect/canonical)
    urls.add(abs);
  };
  // src / poster attributes (images, scripts, videos)
  for (const m of src.matchAll(/\b(?:src|poster)="(https?:\/\/[^"]+)"/g)) add(m[1]);
  // <link href> only for real asset rels
  for (const m of src.matchAll(/<link\b[^>]*>/g)) {
    const tag = m[0];
    if (/rel=["'](preconnect|dns-prefetch|canonical|alternate|manifest)["']/i.test(tag)) continue;
    const h = tag.match(/href="(https?:\/\/[^"]+)"/); if (h) add(h[1]);
  }
  // data-*-src attributes (hero/about/products, incl -mobile)
  for (const m of src.matchAll(/\bdata-[a-z-]*src(?:-mobile)?="(https?:\/\/[^"]+)"/g)) add(m[1]);
  // srcset
  for (const m of src.matchAll(/\bsrcset="([^"]+)"/g)) {
    for (const part of m[1].split(',')) { const u = part.trim().split(/\s+/)[0]; add(u); }
  }
  // inline <style> url()
  for (const m of src.matchAll(/<style[\s\S]*?<\/style>/g)) {
    for (const u of collectCssUrls(m[0])) urls.add(u);
  }
  // inline style="" attributes
  for (const m of src.matchAll(/style="([^"]*)"/g)) {
    for (const u of collectCssUrls(m[1])) urls.add(u);
  }
  return urls;
}

function collectCssUrls(css, baseForResolve = BASE) {
  const out = new Set();
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    let ref = m[1].trim();
    if (!ref || ref.startsWith('data:')) continue;
    try { out.add(new URL(ref, baseForResolve).href); } catch {}
  }
  return out;
}

// ---------- 2. download HTML assets ----------
const htmlUrls = collectHtmlUrls(html);
always(`HTML references ${htmlUrls.size} unique asset URLs`);

const cssFiles = [];
for (const url of htmlUrls) {
  const r = await download(url);
  if (r.path && /\.css$/i.test(new URL(url).pathname)) cssFiles.push({ url, local: r.path });
}

// ---------- 3. recurse CSS ----------
const seenCss = new Set(cssFiles.map(c => c.local));
let cssQueue = [...cssFiles];
while (cssQueue.length) {
  const item = cssQueue.shift();
  let css;
  try { css = await readFile(item.local, 'utf8'); } catch { continue; }
  const cssUrls = collectCssUrls(css, item.url);
  let changed = false;
  for (const url of cssUrls) {
    const r = await download(url);
    if (r.skipped) continue;
    // rewrite absolute/relative refs in this CSS to a path relative to the CSS file
    const fromDir = path.posix.dirname(localRelFor(item.url));
    const toRel = localRelFor(url);
    const rel = path.posix.relative(fromDir, toRel) || './';
    const relUrl = rel.startsWith('.') ? rel : './' + rel;
    // replace all occurrences of the original ref string forms
    const u = new URL(url);
    const forms = new Set([url, u.pathname + u.search, u.pathname]);
    for (const f of forms) {
      if (f && css.includes(f)) { css = css.split(f).join(relUrl); changed = true; }
    }
    if (/\.css$/i.test(u.pathname) && r.path && !seenCss.has(r.path)) {
      seenCss.add(r.path); cssQueue.push({ url, local: r.path });
    }
  }
  if (changed) await writeFile(item.local, css);
}

// ---------- 4. rewrite HTML absolute URLs -> local relative ----------
always('Rewriting HTML URLs...');
for (const url of htmlUrls) {
  const u = new URL(url);
  if (EXTERNAL_KEEP.has(u.host)) continue;
  const rel = localRelFor(url);
  const relUrl = './' + rel;
  // replace the exact absolute URL string
  html = html.split(url).join(relUrl);
  // also protocol-relative and root-relative variants if present
  const noProto = url.replace(/^https?:/, '');
  if (noProto !== url) html = html.split(noProto).join(relUrl);
}
await writeFile(path.join(ROOT, 'index.html'), html);

// ---------- 5. report leftovers ----------
const leftover = new Set();
for (const m of html.matchAll(/https?:\/\/[^"')\s]+/g)) {
  const u = new URL(m[0]);
  if (!EXTERNAL_KEEP.has(u.host) && !u.host.endsWith('schema.org') && !u.host.endsWith('dairyfoodbg.com')) leftover.add(m[0]);
}
always('\nDone.');
always('External (kept, non-mirrored):', [...EXTERNAL_KEEP].join(', '));
if (leftover.size) { always('\nRemaining external URLs in HTML (review):'); for (const l of leftover) always('  ', l); }
else always('No remaining external asset URLs in HTML (except schema/tracking).');