<p align="center">
  <img src="assets/branding/readme-banner.svg" alt="VYRO — Beyond the Motion." width="1200">
</p>
<p align="center">
  <a href="#run-locally"><img alt="Version 0.8.1" src="https://img.shields.io/badge/version-0.8.1-D5FA55?style=flat-square"></a>
  <a href="#run-locally"><img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-26332A?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white"></a>
  <a href="#architecture"><img alt="Three.js" src="https://img.shields.io/badge/renderer-Three.js-202726?style=flat-square&amp;logo=threedotjs&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/license-Apache%202.0-202726?style=flat-square"></a>
</p>
<p align="center">
  <a href="#run-locally">Quick start</a> · <a href="#controls">Controls</a> · <a href="#architecture">Architecture</a> · <a href="#human-sync">Human Sync</a>
</p>

VYRO is a browser-first driving game. Explore the coast of **Aurelia** or the streets of **Neon District**, tune your view from cockpit to chase camera, and choose between four vehicles. Drive with a keyboard or pair a phone for tilt and touch steering. Optional Human Sync can change how closely NPC traffic follows.

[![Play VYRO in your browser](https://img.shields.io/badge/PLAY_LIVE-VYRO-D5FA55?style=for-the-badge)](https://playvyro.vercel.app/)
[![Watch the full demo on YouTube](https://img.shields.io/badge/WATCH_DEMO-YouTube-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/dvj5Eapo9R8)

## Trailer

[![VYRO Gameplay & SmartSpectra Demo Trailer](assets/screenshots/vyro-trailer.gif)](https://youtu.be/dvj5Eapo9R8)

*Click the preview above to watch the full narrated demo on YouTube ([youtu.be/dvj5Eapo9R8](https://youtu.be/dvj5Eapo9R8)).*

| Aurelia · Coastal highway | Neon District · Night |
| --- | --- |
| ![STRIX following a bend on Aurelia’s coastal highway](assets/screenshots/aurelia.png) | ![STRIX driving through Neon District at night](assets/screenshots/neon-district.png) |

## Run locally

Use Node.js 24 or later and desktop Chrome or Edge with WebGL 2.

```sh
npm ci
npm run build
npm run web
```

Open [the game at port 4318](http://127.0.0.1:4318). Choose **Start → Drive → Use keyboard → Drive camera-free**, then enter a world. This runs the web game in your browser. It needs no Electron install, camera, account, or SDK key.

For same-computer controller pairing, run `npm run relay` in a second terminal and open the controller link in another tab. A physical phone needs a reachable trusted HTTPS/WSS origin. For a hosted game, set `VYRO_PUBLIC_RELAY_URL` to the relay’s HTTPS origin at build time and set `RELAY_ALLOWED_DESKTOP_ORIGIN` to the exact hosted game origin on the relay. The relay’s sample configuration is in [deploy/launchpad](deploy/launchpad).

## Deploy the browser game

Build with Node.js 24 and `npm run build`, then serve **`dist/`** over HTTPS. For Vercel, use the Vite preset, `npm run build` as the build command, and `dist` as the output directory. The static site supports camera-free keyboard play. Enable phone pairing by connecting the separate relay described above. Keep SmartSpectra keys on the sensing host.

For public phone pairing, run one relay behind Caddy on a reachable HTTPS hostname. In the relay environment, set `RELAY_HOST=127.0.0.1`, `RELAY_PUBLIC_URL` to the relay HTTPS origin, `RELAY_ALLOWED_DESKTOP_ORIGIN=https://playvyro.vercel.app` and `RELAY_TRUST_LOCAL_PROXY=1`. Set `VYRO_RELAY_DOMAIN` in Caddy to the relay hostname. Set the same relay HTTPS origin as `VYRO_PUBLIC_RELAY_URL` in Vercel and rebuild. Then scan the QR from a phone using mobile data to verify WSS and motion input.

## Controls

| Action | Keyboard |
| --- | --- |
| Accelerate, brake, steer | W / S / A / D or arrow keys |
| Reverse | Hold brake after stopping |
| Handbrake | Space |
| Cycle camera | C |
| Map and activities | M |
| Headlights / recover vehicle / pause | H / R / Esc |

## Architecture

```mermaid
flowchart LR
    Game["Desktop browser<br/>React · Three.js"]
    Phone["Phone browser<br/>Tilt · touch · pedals"]
    Relay["Node.js relay<br/>Temporary QR sessions"]
    Worker["Separate sensing service<br/>Native SmartSpectra worker"]
    Game -->|QR invitation| Phone
    Phone <-->|Controller messages| Relay
    Relay <-->|Controller messages| Game
    Game -->|Frames after separate consent| Worker
    Worker -->|Measurement events| Game
```

The desktop browser owns gameplay, rendering and NPC traffic. The relay handles pairing and controller input. The sensing service returns measurement events to Human Sync, which validates them before the adaptive engine can change NPC following distance. The browser’s LiveSync preview renders from the local camera stream.

| Path | Responsibility |
| --- | --- |
| [apps/web](apps/web) | Game UI, renderer, controller and LiveSync |
| [packages](packages) | Vehicle dynamics, worlds, traffic, adaptation and controller protocol |
| [apps/relay](apps/relay) | Anonymous pairing and controller relay |
| [apps/sensing](apps/sensing) | Optional browser-frame processing service |
| [apps/desktop](apps/desktop) | Electron host and native camera adapter |

## Human Sync

The camera starts off. VYRO asks before each capture session. Facecam-only previews stay in the browser. Configured remote sensing discloses frame upload separately. Webcam footage is not recorded by VYRO. The phone relay receives controller input only. Private mode ends capture and processing. AfterDrive can include selected observations in an export when the player opts in.

<details>
<summary>Optional Windows Electron demo for native SmartSpectra</summary>

On Windows x64, launch the native demo with `npm start`. Set `SMARTSPECTRA_API_KEY` in your private environment or an untracked root `.env` using [the template](.env.example). In game, select **Human Adaptive → Allow camera**, review the disclosure, and choose **Start camera** to consent. Keep real credentials out of browser configuration.

</details>

The native Electron route has demonstrated a valid live pulse followed by NPC response and a LiveSync notification. The full browser adaptation chain and warning-free physical pairing remain unverified. VYRO disables SDK telemetry and accumulated metric output. Presage authentication and other SDK network functions are governed separately. [Presage SDK privacy policy](https://presagetech.com/legal/privacy-policy)

## Develop

`npm run check` checks types. `npm test` runs deterministic tests. To exercise browser flows, install Playwright Chromium with `npx playwright install chromium`, build, then run `npm run test:e2e`.

First-party code uses [Apache 2.0](LICENSE). [NOTICE](NOTICE) lists branding, asset, and dependency terms.
