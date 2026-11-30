// Third pass: recursively scan mirrored .js/.css for absolute URLs, download + rewrite.
import { readdir, readFile, writeFile, stat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BASE = 'https://dairyfoodbg.com/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const log = (...a) => console.log(...a);

async function fetchBuf(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Referer': BASE } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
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
  log('DL', absUrl);
  return localAbs;
}

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else if (/\.(js|css)$/i.test(e.name)) out.push(p);
  }
  return out;
}

const files = await walk(path.join(ROOT, 'assets'));
log(`Scanning ${files.length} js/css files...`);
let totalNew = 0;
for (let iter = 0; iter < 6; iter++) {
  let newThisIter = 0;
  const current = await walk(path.join(ROOT, 'assets'));
  for (const file of current) {
    let txt = await readFile(file, 'utf8');
    let changed = false;
    const urls = new Set();
    for (const m of txt.matchAll(/https?:\/\/[^"'`\s)]+/g)) {
      let u; try { u = new URL(m[0]); } catch { continue; }
      if (u.host === 'www.w3.org' || u.host.endsWith('schema.org')) continue;
      if (u.pathname === '/' || u.pathname === '') continue;
      urls.add(u.href);
    }
    const fromDir = path.posix.dirname(localRelFor('x://x/' + path.relative(ROOT, file).split(path.sep).join('/')));
    // compute dir relative to assets root using the file's own mirrored path
    const relFile = path.relative(ROOT, file).split(path.sep).join('/');
    const dirRel = path.posix.dirname(relFile);
    for (const url of urls) {
      let local;
      try { local = await download(url); } catch { continue; }
      const toRel = localRelFor(url);
      let rel = path.posix.relative(dirRel, toRel); if (!rel.startsWith('.')) rel = './' + rel;
      if (txt.includes(url)) { txt = txt.split(url).join(rel); changed = true; newThisIter++; }
      const noProto = url.replace(/^https?:/, ''); if (noProto !== url && txt.includes(noProto)) { txt = txt.split(noProto).join(rel); changed = true; }
    }
    if (changed) await writeFile(file, txt);
  }
  totalNew += newThisIter;
  log(`iter ${iter}: ${newThisIter} refs rewritten`);
  if (newThisIter === 0) break;
}
log(`Done. Total refs rewritten across passes: ${totalNew}`);