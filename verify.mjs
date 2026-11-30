// Verify every local ./assets reference in index.html and CSS exists on disk.
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
const refs = new Set();
for (const m of html.matchAll(/(\.\/assets\/[^"')\s]+)/g)) refs.add(m[1]);
// css url() refs
for (const m of html.matchAll(/url\(\s*['"]?(\.\/assets\/[^'")]+)['"]?\s*\)/g)) refs.add(m[1]);
let missing = 0;
for (const r of refs) {
  const abs = path.join(ROOT, r.replace(/^\.\//, '').split('/').join(path.sep));
  try { const s = await stat(abs); if (!s.size) { console.log('EMPTY', r); missing++; } }
  catch { console.log('MISSING', r); missing++; }
}
console.log(`\nChecked ${refs.size} local refs; ${missing} missing/empty.`);
// also check CSS files' url() refs resolve
const cssFiles = [
  'assets/cdn.prod.website-files.com/6a450773d63ee937af4d28ea/css/dairy-food.shared.100ad62aa.min.css',
  'assets/cdn.prod.website-files.com/6a450773d63ee937af4d28ea/css/dairy-food.6a450776d63ee937af4d29d7.352308a95.opt.min.css',
  'assets/dairy-food.pages.dev/motion.css',
];
let cssMissing = 0, cssTotal = 0;
for (const cf of cssFiles) {
  let css; try { css = await readFile(path.join(ROOT, cf), 'utf8'); } catch { continue; }
  const dir = path.posix.dirname(cf);
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    let ref = m[1].trim(); if (!ref || ref.startsWith('data:')) continue;
    cssTotal++;
    let abs;
    if (ref.startsWith('./assets/')) abs = path.join(ROOT, ref.replace(/^\.\//,'').split('/').join(path.sep));
    else if (/^https?:/.test(ref)) { console.log('CSS-EXTERNAL', cf, ref); cssMissing++; continue; }
    else abs = path.join(ROOT, dir, ref.split('/').join(path.sep));
    try { const s = await stat(abs); if (!s.size) { console.log('CSS-EMPTY', ref); cssMissing++; } }
    catch { console.log('CSS-MISSING', cf, '->', ref); cssMissing++; }
  }
}
console.log(`CSS: checked ${cssTotal} url() refs; ${cssMissing} missing/external.`);