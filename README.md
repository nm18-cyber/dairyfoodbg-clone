# Dairy Food Bulgaria — Static Clone

A self-contained static mirror of `https://dairyfoodbg.com/` (a Webflow site for a
private-label UHT dairy manufacturer). All HTML, CSS, JS, fonts, images, videos and
3D models are hosted locally under `assets/`; no external network requests are needed
to render the page (only inert, consent-gated analytics remain).

## Run locally

```bash
python -m http.server 8099
# open http://127.0.0.1:8099
```

Any static file server works. Serve over HTTP (not `file://`) so the ES modules,
`fetch()` calls and video/3D assets load correctly.

## Structure

- `index.html` — the original page markup, with all URLs rewritten to local relative paths
- `assets/<host>/<path>` — mirrored assets, namespaced by their original CDN host
- `mirror*.mjs`, `verify.mjs` — helper scripts used to mirror and validate the site

## Deploy

- **Cloudflare Pages:** `npx wrangler pages deploy . --project-name dairyfoodbg-clone`
- Any static host (GitHub Pages, Netlify, Vercel, S3) works as-is.