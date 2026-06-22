# SKS Redactor

A small, **offline, zero-build** web app to anonymize faces with a directional
"smear" blur and stamp a consistent photographer credit. Everything runs in the
browser — no photos ever leave your machine.

![reticle](assets/icon.svg)

## What it does

- **Load a photo** (drag-and-drop, *Load photo*, or *Open folder* to step through a whole directory).
- **Click the face** to drop the blur center.
- **Directional smear blur** inside a feathered oval — the signature "SKS" look:
  - drag the **oval edges** to resize width / height,
  - drag the **bearing arrow** to aim the smear,
  - **Intensity / Spread / Edge** sliders fine-tune it.
- **Photographer credit** — type a name; it's stamped as `© by <name> for SKS` in
  the bottom-right of every photo, identically sized on each one.
- **Save** the result into an `edited/` subfolder (Chrome/Edge) or **download** it.
- **Settings carry over** between photos and sessions, so a folder of images only
  needs a click on each new face.

## Running it

ES modules don't load from a `file://` double-click (browser security), so the app
needs to be served. Pick whichever you have:

**Python** (installed here):
```
py -m http.server 8123
```
then open <http://localhost:8123>.

**Node** (optional, zero dependencies):
```
npm start
```
then open <http://localhost:8080>.

Both `localhost` and `https://` are "secure contexts", so the folder workflow and
offline service worker work.

## Deploy to GitHub Pages (recommended)

1. Create a repo and push these files.
2. **Settings → Pages →** deploy from `main` / root.
3. Open the `https://<you>.github.io/<repo>/` URL.

After the first visit it works **fully offline** (a service worker caches the app),
and you can **Install** it from the browser as a desktop app.

## Browser support

| Feature | Chrome / Edge | Firefox / Safari |
|---|---|---|
| Load photo, blur, credit, download | ✅ | ✅ |
| Open folder → arrow through → **save into `edited/`** | ✅ | ⤵ falls back to multi-file open + downloads |
| Offline / installable (PWA) | ✅ | ✅ (install varies) |

The status bar shows **Full folder access** or **Download mode** so you always know
which path you're on.

## Keyboard

- `←` / `→` — previous / next photo (folder mode)
- `S` — save / download the current photo

## How the blur works

For each pixel inside the oval, the GPU averages samples along the smear direction
(plus a few perpendicular ones for softness) and blends the result into the original
through a smoothstep feather based on the elliptical distance — so the blur fades
out smoothly at the edge. Pixels outside the oval are untouched, so it's fast even
on large photos. WebGL2 is used when available, with a Canvas-2D fallback.

EXIF orientation is honored on load (`createImageBitmap({imageOrientation:'from-image'})`),
so phone photos are never sideways; exports are full resolution.

## Project layout

```
index.html              UI (console + stacked canvas layers)
styles.css              instrument theme (gunmetal + coyote)
manifest.webmanifest    PWA manifest
sw.js                   service worker (offline cache)
serve.js                optional zero-dependency Node static server
src/
  app.js                wiring, state, navigation, export
  store.js              state + persistence + kernel math
  image-io.js           EXIF-correct load, encode, download
  blur-webgl.js         WebGL2 smear + feathered-ellipse shader
  blur-canvas2d.js      Canvas-2D fallback
  overlay.js            interactive reticle (handles, arrow, ticks)
  attribution.js        consistent bottom-right credit
  fs-folder.js          File System Access folder workflow + fallback
test/verify_blur.py     algorithm verification harness (not part of the app)
```

## Notes

- No automatic face detection — you place the center yourself (keeps it fully
  offline and predictable). Could be added later.
- Output goes to an `edited/` subfolder; originals are never modified.
- The credit uses a system font; for byte-identical rendering across operating
  systems you could bundle a web font later.
