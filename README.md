# EchoField Sonic Archive

An interactive spatial audio installation where sounds are mapped to a two-dimensional color field. Move through the field — with a cursor or a body tracked by a Microsoft Azure Kinect or a webcam — to tune into layered audio memories like a radio.

Built with React + Vite.

---

## What it does

- Sounds are placed at positions in a 2D color field based on their emotional/tonal character
- Moving near a sound fades it in; moving away fades it out
- Multiple sounds can overlap and blend
- Descriptions and metadata appear when a sound is active
- Supports one or two people tracked simultaneously via a Kinect **or** a webcam (MediaPipe), toggleable in the UI
- Pre-loaded sample palettes are available in the Library; participants can also build their own from the shared sound library

---

## Setup

### Prerequisites

- [Node.js](https://nodejs.org/) (v18 or later)
- npm (included with Node.js)

### Install

```bash
npm install
```

### Run (development)

```bash
npm run dev
```

Then open `http://localhost:5173` in a browser.

### Build for production

```bash
npm run build
```

---

## Configuration — `.env.local`

Copy `.env.example` to `.env.local` in the project root and edit it. It must be a **plain-text** file named exactly `.env.local` (not `.env.local.rtf` or `.txt`); it is git-ignored and never committed. Restart the dev server after changing it.

```
# Which body-tracking source is active on load: 'kinect' (default), 'webcam', or 'off'
VITE_TRACKING_SOURCE=kinect

# IP of the computer running Kinectron Server (127.0.0.1 = this computer)
VITE_KINECTRON_IP=127.0.0.1

# Which point on the body the Kinect tracks: 'pelvis' (default), 'ankles' or 'feet'
VITE_KINECT_JOINT=pelvis

# Simulated Kinect: false = real Kinect, true = wandering path, mouse = follows the mouse
VITE_KINECT_SIMULATE=false

# Use a simulated wandering path instead of the real webcam (true/false)
VITE_WEBCAM_SIMULATE=false

# Track up to two bodies simultaneously (true/false)
VITE_MULTI_PERSON=false
```

**Typical configurations:**

| Situation | Settings |
|---|---|
| Live installation with Kinect | `VITE_TRACKING_SOURCE=kinect`, `VITE_KINECT_SIMULATE=false` |
| Development, no hardware | `VITE_KINECT_SIMULATE=true` |
| Trying calibration without hardware | `VITE_KINECT_SIMULATE=mouse` (move the mouse to "walk") |
| Testing two-person mode | Add `VITE_MULTI_PERSON=true` |
| Webcam (Kinect backup) | `VITE_TRACKING_SOURCE=webcam` |
| Mouse only, no body tracking | `VITE_TRACKING_SOURCE=off` |

With no `.env.local` at all, EchoField starts with the real Kinect at `127.0.0.1`.

The Radio (Kinect) and Camera (webcam) icons in the bottom-right corner toggle between sources at runtime — clicking one disables the other. While a body-tracking source is on, the mouse does not drive the field (so a stray mouse over the projection can't fight the tracking).

At startup the effective settings are logged to the browser console as `[EchoField] tracking config`.

> `VITE_KINECT_ON` from older `.env.local` files is still read as a fallback if `VITE_TRACKING_SOURCE` is unset (`true` → `kinect`, `false` → `off`).

---

## Kinect setup

EchoField uses [Kinectron 1.0](https://github.com/kinectron/kinectron) with a **Microsoft Azure Kinect** sensor.

### Requirements

- A Windows machine with the Azure Kinect sensor attached
- The Kinectron 1.0 server app running on that machine
- EchoField served locally (`npm run dev` or `npm run build && npm run preview`). An HTTPS copy (e.g. GitHub Pages) will likely be blocked from connecting to a local Kinectron server.

### IP address

In priority order:

1. `?kinectron=<ip>` in the page URL, e.g. `http://localhost:5173/?kinectron=192.168.1.20`
2. `VITE_KINECTRON_IP` in `.env.local`
3. `127.0.0.1` (Kinectron on the same computer)

### Status pill

A small status pill in the bottom-left corner shows what tracking is doing. Press **S** to show or hide it. It is shown by default in development, and it always appears when something is wrong or simulated.

| Pill says | Meaning |
|---|---|
| Connecting to Kinectron at … | Waiting for the server. After 5 s it turns red with a hint |
| Can't reach Kinectron at … | The server isn't running, or the IP is wrong |
| Connected, but no body data | Connected, but no body frames for 3 s: check the Kinect and body tracking in Kinectron |
| Connected · nobody in view | Working; nobody in the space |
| Tracking N · M out of bounds | Working; M people are outside the calibrated area |
| Kinect SIMULATED | `VITE_KINECT_SIMULATE` is on: this is not real data |

The browser console also logs `[Kinect] first body frame` once per connection, showing which joint fields the server sends.

When nobody has been tracked for 1 s, the tracking dot disappears and the sound fades out.

### Calibration: stand on the targets

Calibration maps the Kinect's floor coordinates (`cameraX`, `cameraZ`, in mm) to the projected field. It handles any Kinect position, rotation, mirroring or keystone, so there are no bounds to edit by hand.

1. With Kinect tracking on, press **C** (or click the Crosshair icon). The field dims and shows a target near the top-left corner, plus live Kinect readings.
2. Stand on the target and hold still. A ring fills over 2 s, then it captures with a chime. (A helper at the laptop can press **Space** to capture instead.)
3. Walk to each of the next three corner targets and repeat. Only one person should be in the space.
4. After the fourth corner the calibration is saved and applied. A centre target appears: stand on it to check, and the panel reports the error in cm. Under about 20 cm is good.
5. Press **Enter** to close.

Other keys while calibrating: **Backspace** redo the previous target · **R** clear the saved calibration and start over · **E** copy the calibration as JSON · **Esc** close.

Calibrate with the same `VITE_KINECT_JOINT` you will use in the show.

Where calibration is stored, highest priority first:

1. The browser's localStorage on this computer (saved automatically). This is per browser and per address, so `localhost:5173` (dev) and `localhost:4173` (preview) keep separate copies.
2. `src/kinect-calibration.json`, committed to the repo. To make a calibration permanent, press **E** and paste the JSON into this file (replacing `null`), then commit it.
3. Neither: the legacy bounds in `src/useKinectron.js` (`cameraMinZ`/`cameraMaxZ` in mm and `cameraMinX`/`cameraMaxX` in depthX, with the Kinect at the left edge of the projection).

### Day-of checklist

1. Install Node 20+; `git pull`; `npm install`.
2. Copy `.env.example` to `.env.local` and check `VITE_KINECT_SIMULATE=false`.
3. Start Kinectron Server; confirm it shows a skeleton; note its IP.
4. `npm run dev`; open Chrome; move the window to the projector; press F11.
5. Click the page once (browsers only allow audio after a click).
6. Check the status pill: Connected, not SIMULATED.
7. Press **C** and calibrate. Walk the edges: the dot should stay under you.
8. Leave the space: the dot clears and the sound fades.
9. Press **E** and commit the calibration JSON to `src/kinect-calibration.json`.

---

## Webcam setup (MediaPipe) — Kinect backup

If the Kinect/Kinectron setup is unavailable, EchoField can track body position using **this computer's built-in (or USB) webcam** via [MediaPipe Pose Landmarker](https://developers.google.com/mediapipe/solutions/vision/pose_landmarker), running fully locally in the browser (no internet connection required — the model and runtime are bundled in `public/`).

### Requirements

- A webcam (built-in laptop camera works)
- A browser that supports `getUserMedia` and WebAssembly (Chrome, Edge, Firefox, Safari)

### Enabling it

1. Open EchoField in a browser
2. Click the **Camera icon** (bottom right) to enable webcam tracking — this also opens a small calibration preview
3. Allow camera access when prompted

Only one tracking source is active at a time — enabling the webcam disables the Kinect, and vice versa. MediaPipe and the camera only load when webcam tracking is selected.

### Coordinate mapping & calibration

The webcam faces horizontally across the floor area, e.g. an open laptop at one edge of the space, facing in.

- **Left/right:** the hip midpoint's horizontal position in the image, between `camMinX` and `camMaxX`.
- **Near/far:** estimated from torso height (shoulder-to-hip distance in the image), which shrinks with distance, between `camFarTorso` (far edge) and `camNearTorso` (near edge).
- **Arm raise:** raising both wrists above the hips pushes the position toward the bottom of the field.
- Positions are clamped to the field and smoothed. Bodies without visible hips and shoulders are skipped.

To calibrate (do this with only one person in frame):

1. Enable webcam tracking. The **Webcam Calibration** preview opens (the **Crosshair icon** toggles it).
2. Stand at the edge of the floor area that should be the left of the projection; write down the `left/right` number. Repeat at the right edge.
3. Stand at the nearest realistic spot; write down the `near/far` number. Repeat at the farthest spot.
4. In `src/useMediaPipePose.js`, set `camMinX` (left), `camMaxX` (right), `camNearTorso` (near) and `camFarTorso` (far). With `npm run dev` running, the page reloads on save.
5. Walk around to check. If an axis feels reversed or cramped, redo that axis.

### Assets

The pose model and WASM runtime are bundled locally so the installation works offline:

- `public/models/pose_landmarker_lite.task` — pose detection model
- `public/mediapipe/wasm/` — MediaPipe WASM runtime

---

## Sound library

Audio files live in `public/audio/`. They are served as static files and referenced by path — no upload or backend required.

### Adding sounds

1. Drop the audio file into `public/audio/`
2. Add an entry to `src/soundLibrary.js`:

```js
{ fileName: 'your-file.wav', displayName: 'Your Display Name' },
```

That's it — the new sound will appear in the participant sound picker immediately.

Supported formats: anything the browser supports (`.mp3`, `.wav`, `.m4a`, `.ogg`).

---

## Sample palettes

Pre-loaded palettes are defined in `src/samplePalettes.js`. Each palette is an array of nodes:

```js
{
  id: 'unique-id',
  name: 'Palette Name',
  date: 'Sample',
  nodes: [
    {
      id: 'node-id',
      text: 'Poetic description shown when active',
      color: '#3b82f6',           // hex color — also determines visual position
      audioUrl: '/audio/file.wav', // path to file in public/audio/
      fileName: 'Display name',
      x: 22,                      // position in field (0–100)
      y: 35,
      date: 'Sample',
    },
    // ...
  ],
}
```

To add a new sample palette, append an object to the array in `samplePalettes.js` and restart the dev server.

---

## Souvenir links (view-only palettes)

Anyone who builds a palette can get a personal link back to it later — a
"souvenir" page showing **only** the explorable color field for that one
palette, with none of the creation, archive, or library controls. It works
with the mouse or, on a phone, by dragging a finger across the screen.

### The full flow

1. **Build** a palette in the studio. Once enough sounds are placed, a
   **"Complete & Archive"** button appears (top right).
2. Click **Complete & Archive** — this saves the palette into the Library
   (stored locally in the participant's browser, no server involved).
3. Open the **Library** (archive icon, bottom right) and click the
   **download icon** on that palette's card. This:
   - downloads a `<slug>.json` file (e.g. `midnight-rain-123456.json`) to
     the participant's computer/phone, and
   - copies a view link to the clipboard, e.g.
     `https://yoursite.example/?palette=midnight-rain-123456`.
4. **Publish it** — the link doesn't work until you (the site operator)
   take that downloaded file and add it to this repo:

   ```
   public/palettes/midnight-rain-123456.json
   ```

   then rebuild/redeploy (see **Deploying** below).

Until step 4 is done, visiting the link shows "This souvenir isn't ready
yet" rather than an error — so it's fine to hand someone their link right
away and publish the file later (e.g. in a batch).

### Souvenir file format

Same shape as a sample palette (see above):

```json
{
  "id": 1750000123456,
  "name": "Midnight Rain",
  "date": "6/14/2026",
  "nodes": [
    {
      "id": "1750000123456",
      "text": "Poetic description shown when active",
      "color": "#3b82f6",
      "audioUrl": "/audio/file.wav",
      "fileName": "Display name",
      "x": 22,
      "y": 35,
      "date": "6/14/2026"
    }
  ]
}
```

`audioUrl` paths point at files already in `public/audio/`.

---

## Deploying (GitHub Pages)

This is a static site — `npm run build` produces a `dist/` folder that can be
hosted anywhere. `base: './'` in `vite.config.js` makes all asset paths
relative, so the build works whether it's served from a domain root or a
subpath like `https://<user>.github.io/<repo>/`.

```bash
npm run deploy
```

This builds the app and pushes `dist/` to the `gh-pages` branch (via the
[`gh-pages`](https://www.npmjs.com/package/gh-pages) package). In the repo's
**Settings → Pages**, set the source to the `gh-pages` branch (run the
command once first so the branch exists).

There's no automatic deploy on push — run `npm run deploy` again any time you
want to publish updates, including after adding a new file to
`public/palettes/`. GitHub Pages can take a minute or two (longer with CDN
caching) to reflect a new deploy.

---

## Two-person mode

When `VITE_MULTI_PERSON=true`:

- Up to two bodies are tracked simultaneously (works with either Kinect or webcam tracking)
- Each person independently activates their nearest sound
- If two people stand on the same sound, their gain contributions add together (louder)
- Two tracking cursor dots appear on the field
- Both active sound descriptions are shown stacked vertically
- The simulation (`VITE_KINECT_SIMULATE=true`) generates two independent wandering paths for testing

---

## Project structure

```
public/
  audio/          ← sound files served as static assets
  models/         ← bundled MediaPipe pose detection model
  mediapipe/wasm/ ← bundled MediaPipe WASM runtime
  palettes/       ← published souvenir palettes (<slug>.json), served at /?palette=<slug>

src/
  App.jsx           ← main application, all UI components, audio engine, and the standalone PaletteView (souvenir page)
  assetPath.js      ← resolves root-relative asset paths against the configured base URL
  colorWords.js     ← word-to-color dictionary for the algorithmic color picker
  samplePalettes.js ← pre-loaded palettes available in the Library
  soundLibrary.js   ← manifest of available sounds for the participant picker
  useKinectron.js   ← Kinect integration hook (real + simulated), joint choice, status
  kinectCalibration.js ← 4-point floor-to-field calibration maths, save/load
  KinectCalibrationOverlay.jsx ← status pill and stand-on-the-targets calibration UI
  kinect-calibration.json ← committed default calibration (null until one is pasted in)
  useMediaPipePose.js ← webcam body-tracking hook (real + simulated)
  main.jsx          ← React entry point
```

---

## Credits

Created by Alice Chan, Jordan Wirfs-Brock, and William Bares. Built with [React](https://react.dev/), [Vite](https://vitejs.dev/), [Tailwind CSS](https://tailwindcss.com/), [Kinectron](https://github.com/kinectron/kinectron), and [MediaPipe](https://developers.google.com/mediapipe), using Gemini and Claude Code.
