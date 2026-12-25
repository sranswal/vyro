<p align="center">
  <img src="assets/branding/readme-banner.svg" alt="VYRO — Beyond the Motion." width="1200">
</p>

<p align="center">
  <strong>Your phone becomes the steering wheel. Your live physiology shapes the traffic around you.</strong>
</p>

<p align="center">
  <a href="https://playvyro.vercel.app/"><img alt="Play VYRO Live" src="https://img.shields.io/badge/PLAY_LIVE-VYRO-D5FA55?style=for-the-badge"></a>&nbsp;
  <a href="https://youtu.be/dvj5Eapo9R8"><img alt="Watch Full Demo on YouTube" src="https://img.shields.io/badge/WATCH_DEMO-YouTube-FF0000?style=for-the-badge&amp;logo=youtube&amp;logoColor=white"></a>
</p>

<p align="center">
  <a href="#run-locally"><img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-26332A?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white"></a>
  <a href="#architecture"><img alt="Three.js" src="https://img.shields.io/badge/Three.js-WebGL%202-202726?style=flat-square&amp;logo=threedotjs&amp;logoColor=white"></a>
  <a href="#human-sync"><img alt="Presage SmartSpectra" src="https://img.shields.io/badge/Presage-SmartSpectra-26332A?style=flat-square"></a>
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/License-Apache%202.0-202726?style=flat-square"></a>
</p>

<p align="center">
  <a href="#trailer">Trailer</a> ·
  <a href="#what-you-can-drive">Features</a> ·
  <a href="#worlds">Worlds</a> ·
  <a href="#run-locally">Run Locally</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#human-sync">Human Sync</a>
</p>

---

## Trailer

<p align="center">
  <a href="https://youtu.be/dvj5Eapo9R8">
    <img src="assets/screenshots/vyro-trailer.gif" alt="VYRO Gameplay & SmartSpectra Demo Trailer" width="840">
  </a>
</p>

<p align="center">
  <sub>Click the preview above to watch the full narrated demo on YouTube — <a href="https://youtu.be/dvj5Eapo9R8"><strong>youtu.be/dvj5Eapo9R8</strong></a></sub>
</p>

## How It Works

| 1. QR Phone Wheel | 2. LiveSync Vitals | 3. AfterDrive Recap |
| :---: | :---: | :---: |
| ![QR phone touch steering and pedals controlling STRIX on Aurelia](assets/screenshots/qr-wheel.jpg) | ![LiveSync webcam overlay streaming pulse and breathing waveforms while driving](assets/screenshots/livesync.jpg) | ![AfterDrive route map, speed trace, and validated Human Sync summary](assets/screenshots/afterdrive.jpg) |
| Scan an anonymous QR code to steer and drive from your phone with zero installs | Consented SmartSpectra sensing streams pulse, breathing rate, and live waveforms | Review your route, speed profile, discoveries, and validated biometric stats |

---

## What You Can Drive

VYRO is a browser-first and Windows desktop 3D driving game built from the ground up for effortless pickup play—whether you want a calm coastal cruise, an urban job, or live biometric traffic adaptation.

| | Feature | Highlights |
| :--- | :--- | :--- |
| **1** | **Four Distinct Cars** | Pick **STRIX**, **NOMAD**, **RIFT**, or **METRO** in the garage—each tuned with unique handling, cockpit presentation, and procedural engine audio. |
| **2** | **QR Phone Steering** | Scan a temporary anonymous QR code to turn any mobile browser into a low-latency touch or tilt wheel with pedals, camera toggle, and handbrake—zero app install required. |
| **3** | **Presage SmartSpectra** | Enable **Human Sync** with explicit per-session consent to stream live **pulse**, **breathing rate**, and SDK waveforms in **LiveSync** while **Human Adaptive** traffic gently widens NPC following gaps above your baseline. |
| **4** | **Jobs, PitStops & AfterDrive** | Take on **Taxi Service**, **Traffic Flow**, **Precision Parking**, and **Delivery Run**, stop at breathing-paced **PitStops**, and review your route and validated vitals in **AfterDrive**. |

> **Camera-Free First:** Every road, vehicle, job, and controller mode works 100% without a webcam, account, or API key.

---

## Worlds

Switch freely between **Daylight**, **Sunset**, and **Night** lighting across two connected road networks with two-way NPC traffic, dynamic headlights, and a road-derived live minimap.

| Aurelia · Coastal Highway | Neon District · Night |
| :---: | :---: |
| ![STRIX following a bend on Aurelia's coastal highway](assets/screenshots/aurelia.png) | ![STRIX driving through Neon District at night](assets/screenshots/neon-district.png) |
| Winding seaside cliffs, overlooks, Saltglass Marina & roadside PitStops | City junctions, lantern-lit avenues, Taxi fares & Traffic Flow checkpoints |

---

## Controls

| Action | Keyboard | Phone Controller |
| :--- | :--- | :--- |
| **Accelerate / Brake / Reverse** | `W` / `S` or `↑` / `↓` *(hold brake to reverse)* | Right pedal (`Accelerate`) / Left pedal (`Brake`) |
| **Steer** | `A` / `D` or `←` / `→` | Center touch wheel or **Tilt** steering |
| **Handbrake** | `Space` | `Handbrake` button |
| **Cycle Cameras** *(Cockpit · Hood · Close · Far)* | `C` | `Camera` button |
| **Map, Destinations & Activities** | `M` | Desktop HUD |
| **Headlights / Recover / Pause** | `H` / `R` / `Esc` | `Pause` button |

---

## Run Locally

Requires **Node.js 24+** and desktop Chrome or Edge with WebGL 2.

### Browser Edition (Camera-Free & Phone Pairing)

```sh
npm ci
npm run build
npm run web
```

Open **`http://127.0.0.1:4318`** and choose **Start → Drive → Use keyboard → Drive camera-free**. No Electron install, camera permission, or SDK key is needed.

To pair a controller on the same machine, run `npm run relay` in a second terminal and open the pairing link in another tab.

### Windows Desktop Edition (Embedded QR Relay + Local SmartSpectra)

On Windows x64, VYRO includes an Electron shell with an embedded local phone-pairing relay (`apps/desktop/relay.cjs`) and native SmartSpectra integration:

```sh
npm ci
npm start
```

Set `SMARTSPECTRA_API_KEY` in a private root `.env` (using [`.env.example`](.env.example) as a template) or in your launch environment, then choose **Human Adaptive → Allow camera → Start camera** in-game.

<details>
<summary>Deploying the browser edition & public HTTPS phone relay (Vercel + Caddy)</summary>

1. **Static Web App (Vercel):** Use the Vite preset, `npm run build` as the build command, and `dist` as the output directory.
2. **Public Phone Relay:** Run `npm run relay` behind Caddy on a reachable HTTPS hostname (`deploy/launchpad`). Set `RELAY_HOST=127.0.0.1`, `RELAY_PUBLIC_URL` to the relay HTTPS origin, `RELAY_ALLOWED_DESKTOP_ORIGIN=https://playvyro.vercel.app`, and `RELAY_TRUST_LOCAL_PROXY=1`.
3. **Connect Web Build to Relay:** Set `VYRO_PUBLIC_RELAY_URL` to the relay HTTPS origin in Vercel, rebuild, and scan the QR code from your phone over mobile data or Wi-Fi.

</details>

---

## Architecture

```mermaid
flowchart LR
    Game["Desktop Browser / Electron<br/>React · Three.js"]
    Phone["Phone Browser<br/>Touch · Tilt · Pedals"]
    Relay["WebSocket Relay<br/>Expiring QR Sessions"]
    Worker["SmartSpectra Worker<br/>Native C++ / Node SDK"]

    Game -->|QR session invite| Phone
    Phone <-->|Normalized control packets| Relay
    Relay <-->|Controller state| Game
    Game -->|Consented frames| Worker
    Worker -->|Validated vitals & waveforms| Game
```

| Path | Responsibility |
| :--- | :--- |
| [apps/web](apps/web) | Three.js renderer, vehicles, worlds, HUD, phone controller UI & LiveSync |
| [packages](packages) | Physics, road networks, NPC traffic, adaptive policy & controller protocol |
| [apps/desktop](apps/desktop) | Electron host, embedded QR relay (`relay.cjs`) & local SmartSpectra adapter |
| [apps/relay](apps/relay) | Standalone anonymous QR pairing & WebSocket controller relay |
| [apps/sensing](apps/sensing) | Optional remote sensing worker host for browser Human Sync |

---

## Human Sync

VYRO integrates **`@smartspectra/node-sdk`** inside an isolated local worker (`apps/desktop/sensing.cjs` / `apps/sensing`) to extract contactless physiological signals from a standard webcam—**Pulse (BPM)**, **Breathing Rate (breaths/min)**, waveforms, and optional extended observations—and calibrate them against a short stationary baseline before adapting NPC following distance in **Human Adaptive** mode.

> VYRO is an interactive driving game and entertainment demo, not a medical device. It does not diagnose, treat, or monitor any health condition.

- **Explicit Consent:** The camera always starts off and asks for fresh confirmation before every capture session. **Private** stops capture immediately.
- **No Raw Media Retention:** VYRO does not record or export webcam images. Active waveform windows stay in memory; **AfterDrive** exports selected summary observations only if you explicitly opt in.
- **Zero Sensor Leakage on Relay:** The phone controller relay carries steering/pedal packets only—never camera frames or physiological data.
- **SDK Telemetry Disabled:** Both SmartSpectra adapters configure `enableTelemetry: false` and `enableAccumulatedOutput: false`. Authentication and SDK network behavior remain governed by the [Presage SDK Privacy Policy](https://presagetech.com/legal/privacy-policy).

---

## Develop & Verify

```sh
npm run check      # TypeScript typecheck
npm test           # 36 deterministic unit & integration tests
npm run test:e2e   # Playwright end-to-end suite (requires: npx playwright install chromium)
```

First-party code is licensed under **[Apache 2.0](LICENSE)**. See [NOTICE](NOTICE) for branding, asset, and third-party dependency attributions.
