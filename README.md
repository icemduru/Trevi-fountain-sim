# Fontana di Trevi Simulation

> *Skip the plane ticket — make a wish and toss a coin.*

A lightweight, static, build-step-free interactive 3D Trevi Fountain coin-toss simulation built with Three.js. Works smoothly on desktop and mobile browsers.

*Fan-made interactive tribute — not affiliated with the City of Rome.*

---

## Features

- **No build step, no trackers** — plain `index.html`, `style.css`, and `main.js` using Three.js r170 via ES module importmap CDN (`GLTFLoader`, `DRACOLoader`, `RoomEnvironment`).
- **Walkable first-person piazza view** — eye-level perspective looking across the basin toward Oceanus and the central arches, with `WASD` / Arrow key walking, click/touch-drag look, and boundary clamping.
- **Real-time Trevi water shader** — planar reflection of the 3D fountain and Mediterranean sky, multi-octave animated normal map, domain-warped Voronoi caustics, Beer-Lambert aquamarine depth absorption, aerated waterfall cascade foam, and physically perturbed ripples.
- **Stamped bi-metallic €2 coins** — procedural 512×512 PBR normal/roughness/albedo maps, true `metalness: 1.0` lit by a sunlit Roman HDR environment map, 96-groove reeded milled edges, parabolic toss physics, fine droplet/mist splashes, and underwater fluttering.
- **Persistent wishes & coins** — settled coins are rendered efficiently with `InstancedMesh` (up to 2,000 coins) and saved in `localStorage` across refreshes.
- **Fast loading (~2.1 MiB model)** — compressed with Draco geometry + 4K WebP textures, plus a single-pass ~20 ms terrain/depth grid baker (no heavy runtime mesh raycasting).

## Controls

| Action | Input |
| --- | --- |
| Look around | Click/touch and drag |
| Walk | `WASD` or Arrow keys (`Shift` to move faster) |
| Toss a coin | Click **Toss a Coin**, press `Space`, or tap/click the water |
| Attach a wish | Type in the wish input before tossing |
| Reset view | Click **Reset View** |

## Run Locally

```bash
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000).

## Credits & License

- **Code** (`index.html`, `style.css`, `main.js`): [MIT License](./LICENSE) — done by [icemduru](https://github.com/icemduru/) (built with the assistance of Google Antigravity IDE).
- **3D Model** (`fontana_di_trevi_raiz_opt.glb`): [“Fontana di Trevi - Rome, Italy - 1732”](https://skfb.ly/6RKoL) by [Raiz](https://sketchfab.com/RaizVR), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  - *Modifications:* compressed for web delivery with Draco geometry compression and 4096px WebP texture encoding via `@gltf-transform/cli` (`34.18 MB → 2.22 MB`).
