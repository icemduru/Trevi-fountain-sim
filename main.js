import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// ---------------------------------------------------------------------------
// Constants & Configuration
// ---------------------------------------------------------------------------
const MODEL_URL = './fontana_di_trevi_raiz_opt.glb';
const STORAGE_KEY = 'trevi_fountain_coins_raiz_v1';
const MAX_INSTANCED_COINS = 2000;
const MAX_RIPPLES = 12;
const GRAVITY = -9.81;

const WATER_Y = 2.95;
const WATER_BOUNDS = {
  centerX: 5.45,
  centerZ: -0.8,
  width: 14.2,
  depth: 32.0,
};
const WATER_MIN_X = WATER_BOUNDS.centerX - WATER_BOUNDS.width / 2;
const WATER_MIN_Z = WATER_BOUNDS.centerZ - WATER_BOUNDS.depth / 2;

// Open water clamp for forward first-person coin tosses
const COIN_TARGET_BOUNDS = {
  minX: 0.5,
  maxX: 7.0,
  minZ: -12.5,
  maxZ: 11.0,
};

// Floor fallback clamp for sinking coins (matches visible pool floor at Y ≈ 2.05–2.18)
const FLOOR_CLAMP = { min: 2.08, max: 2.35 };

// First-person player configuration
const EYE_HEIGHT = 1.7;
const START_PLAYER = {
  x: -5.2,
  z: -1.2,
  yaw: 0.0,
  pitch: 0.14,
};
const WALK_SPEED = 4.2;
const SPRINT_SPEED = 6.2;
const LOOK_SENSITIVITY = 0.0038;
const PITCH_LIMIT = 1.12;

// Tight front-plaza walkable corridor facing the fountain (+X)
const WALK_BOUNDS = {
  minX: -9.5,
  maxX: -2.6,
  minZ: -11.5,
  maxZ: 9.5,
};

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const canvas = document.getElementById('scene-canvas');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingText = document.getElementById('loading-text');
const coinCountEl = document.getElementById('coin-count');
const coinLabelEl = document.getElementById('coin-label');
const tossBtn = document.getElementById('toss-btn');
const wishInput = document.getElementById('wish-input');
const resetCameraBtn = document.getElementById('reset-camera');
const wishToastEl = document.getElementById('wish-toast');

// ---------------------------------------------------------------------------
// Renderer, Scene, Camera & First-Person State
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.shadowMap.enabled = false;
renderer.localClippingEnabled = true;

const scene = new THREE.Scene();

const SUN_POS = new THREE.Vector3(-22, 36, 14);
const SUN_DIR = SUN_POS.clone().normalize();

// PMREMGenerator: subtle studio env for travertine stone + high-contrast HDR sunlit env for coins
const pmremGenerator = new THREE.PMREMGenerator(renderer);
const sharedEnvMap = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = sharedEnvMap;
scene.environmentIntensity = 0.45;

function createSunnyRomanEnvMap() {
  const envScene = new THREE.Scene();

  // High-contrast Mediterranean sky & warm travertine ground sphere
  const envSkyGeo = new THREE.SphereGeometry(40, 32, 24);
  const envSkyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 zenith = vec3(0.05, 0.24, 0.72);
        vec3 horizon = vec3(0.85, 0.94, 1.05);
        vec3 groundDark = vec3(0.11, 0.09, 0.07);
        vec3 groundWarm = vec3(0.78, 0.68, 0.52);

        vec3 sky = mix(horizon, zenith, pow(clamp(d.y, 0.0, 1.0), 0.55));
        vec3 gnd = mix(groundWarm, groundDark, pow(clamp(-d.y, 0.0, 1.0), 0.7));
        vec3 col = d.y >= 0.0 ? sky : gnd;

        // Crisp HDR sun glow for metallic glints
        float s = max(dot(d, normalize(uSunDir)), 0.0);
        col += vec3(1.8, 1.45, 1.0) * pow(s, 18.0);
        col += vec3(12.0, 10.6, 7.8) * pow(s, 220.0);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(envSkyGeo, envSkyMat));

  // Sunlit Palazzo Poli bounce panels (creates realistic light/dark bands on brushed coins)
  const marbleBright = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.0, 1.72) });
  const facadePanel = new THREE.Mesh(new THREE.PlaneGeometry(36, 18), marbleBright);
  facadePanel.position.set(18, 8, 0);
  facadePanel.lookAt(0, 4, 0);
  envScene.add(facadePanel);

  // Overhead blazing HDR sun disc
  const sunDisc = new THREE.Mesh(
    new THREE.CircleGeometry(3.2, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(14.0, 12.2, 9.0) })
  );
  sunDisc.position.copy(SUN_DIR).multiplyScalar(28);
  sunDisc.lookAt(0, 0, 0);
  envScene.add(sunDisc);

  // Dark bronze shadow strip on opposite rim for crisp metallic contrast
  const darkPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(32, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.05, 0.06) })
  );
  darkPanel.position.set(-18, 1.5, -10);
  darkPanel.lookAt(0, 2, 0);
  envScene.add(darkPanel);

  const envTex = pmremGenerator.fromScene(envScene, 0.015).texture;
  envSkyGeo.dispose();
  envSkyMat.dispose();
  return envTex;
}

const coinEnvMap = createSunnyRomanEnvMap();
pmremGenerator.dispose();

const dayFogColor = new THREE.Color(0xdfeaf5);
scene.fog = new THREE.FogExp2(dayFogColor.getHex(), 0.0022);

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  400
);

const player = {
  x: START_PLAYER.x,
  z: START_PLAYER.z,
  yaw: START_PLAYER.yaw,
  pitch: START_PLAYER.pitch,
  targetYaw: START_PLAYER.yaw,
  targetPitch: START_PLAYER.pitch,
  groundY: 3.6,
  vx: 0,
  vz: 0,
};

const lookTarget = new THREE.Vector3();
const groundRaycaster = new THREE.Raycaster();
const downDir = new THREE.Vector3(0, -1, 0);
const fountainMeshes = [];
const pressedKeys = new Set();
let playerResetAnim = null;

function clampPlayerPosition(x, z) {
  return {
    x: THREE.MathUtils.clamp(x, WALK_BOUNDS.minX, WALK_BOUNDS.maxX),
    z: THREE.MathUtils.clamp(z, WALK_BOUNDS.minZ, WALK_BOUNDS.maxZ),
  };
}

const WALK_W = 48;
const WALK_H = 96;
const WALK_GRID_MIN_X = WALK_BOUNDS.minX - 1.0;
const WALK_GRID_MIN_Z = WALK_BOUNDS.minZ - 1.0;
const WALK_GRID_W = WALK_BOUNDS.maxX - WALK_BOUNDS.minX + 2.0;
const WALK_GRID_H = WALK_BOUNDS.maxZ - WALK_BOUNDS.minZ + 2.0;

let bakedWalkY = null;
let bakedBasinFloor = null;
let bakedDepthGrid = null;
let lastBakeMs = 0;

function sampleGridBilinear(grid, w, h, minX, minZ, spanX, spanZ, x, z, fallback) {
  if (!grid) return fallback;
  const fx = THREE.MathUtils.clamp(((x - minX) / spanX) * w - 0.5, 0, w - 1);
  const fz = THREE.MathUtils.clamp(((z - minZ) / spanZ) * h - 0.5, 0, h - 1);
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(w - 1, x0 + 1);
  const z1 = Math.min(h - 1, z0 + 1);
  const tx = fx - x0;
  const tz = fz - z0;
  const v00 = grid[z0 * w + x0];
  const v10 = grid[z0 * w + x1];
  const v01 = grid[z1 * w + x0];
  const v11 = grid[z1 * w + x1];
  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * tz;
}

function sampleGroundY(x, z) {
  return sampleGridBilinear(
    bakedWalkY,
    WALK_W,
    WALK_H,
    WALK_GRID_MIN_X,
    WALK_GRID_MIN_Z,
    WALK_GRID_W,
    WALK_GRID_H,
    x,
    z,
    3.6
  );
}

function sampleBasinDepth(x, z) {
  return sampleGridBilinear(
    bakedDepthGrid,
    DEPTH_W,
    DEPTH_H,
    WATER_MIN_X,
    WATER_MIN_Z,
    WATER_BOUNDS.width,
    WATER_BOUNDS.depth,
    x,
    z,
    0.7
  );
}

function applyPlayerCamera() {
  camera.position.set(player.x, player.groundY + EYE_HEIGHT, player.z);
  const cosPitch = Math.cos(player.pitch);
  lookTarget.set(
    camera.position.x + cosPitch * Math.cos(player.yaw),
    camera.position.y + Math.sin(player.pitch),
    camera.position.z + cosPitch * Math.sin(player.yaw)
  );
  camera.lookAt(lookTarget);
}

applyPlayerCamera();

// ---------------------------------------------------------------------------
// Sky Dome Gradient Shader (Bright Mediterranean Daytime)
// ---------------------------------------------------------------------------
const skyUniforms = {
  uDayHorizon: { value: new THREE.Color(0xd8eeff) },
  uDayMid: { value: new THREE.Color(0x76b4ef) },
  uDayZenith: { value: new THREE.Color(0x286ec7) },
  uSunDir: { value: SUN_DIR.clone() },
};

const skyGeo = new THREE.SphereGeometry(220, 48, 32);
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: skyUniforms,
  vertexShader: /* glsl */ `
    varying vec3 vWorldDir;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(position);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uDayHorizon;
    uniform vec3 uDayMid;
    uniform vec3 uDayZenith;
    uniform vec3 uSunDir;
    varying vec3 vWorldDir;

    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, 0.0, 1.0);

      vec3 col = mix(uDayHorizon, uDayMid, smoothstep(0.0, 0.28, h));
      col = mix(col, uDayZenith, smoothstep(0.22, 0.92, h));

      float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
      col += vec3(1.0, 0.88, 0.68) * pow(sunAmt, 14.0) * 0.22;
      col += vec3(1.0, 0.96, 0.86) * pow(sunAmt, 180.0) * 0.45;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const skyDome = new THREE.Mesh(skyGeo, skyMat);
scene.add(skyDome);

// Subtle ground plane far below piazza edges to prevent void peeking
const groundMat = new THREE.MeshBasicMaterial({ color: 0x8b8278 });
const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), groundMat);
groundMesh.rotation.x = -Math.PI / 2;
groundMesh.position.y = -0.15;
scene.add(groundMesh);

// ---------------------------------------------------------------------------
// Lighting Setup (Sunny Roman Daytime — Matte Travertine, Blazing Coin Glints)
// ---------------------------------------------------------------------------
const hemiLight = new THREE.HemisphereLight(0xd4eaff, 0xead8be, 1.05);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff4e0, 2.2);
sunLight.position.copy(SUN_POS);
sunLight.castShadow = false;
scene.add(sunLight);

// ---------------------------------------------------------------------------
// Procedural Seamlessly Tileable Water Normal Map (512x512 Multi-Octave)
// ---------------------------------------------------------------------------
function createWaterNormalMap(size = 512) {
  const height = new Float32Array(size * size);

  // Strictly periodic wave harmonics (integer frequencies kX, kY) so edges wrap seamlessly
  const waves = [
    { kx: 2, ky: 1, amp: 0.32, ph: 0.4 },
    { kx: -1, ky: 3, amp: 0.26, ph: 1.7 },
    { kx: 3, ky: -2, amp: 0.22, ph: 2.9 },
    { kx: 4, ky: 3, amp: 0.14, ph: 0.8 },
    { kx: -5, ky: 2, amp: 0.12, ph: 4.1 },
    { kx: 6, ky: -5, amp: 0.08, ph: 2.2 },
    { kx: 9, ky: 7, amp: 0.055, ph: 3.5 },
    { kx: -8, ky: -11, amp: 0.048, ph: 0.3 },
    { kx: 13, ky: -9, amp: 0.036, ph: 5.0 },
    { kx: 17, ky: 11, amp: 0.025, ph: 1.2 },
    { kx: -19, ky: 15, amp: 0.021, ph: 2.7 },
    { kx: 23, ky: -17, amp: 0.015, ph: 4.6 },
    { kx: -29, ky: 21, amp: 0.011, ph: 0.9 },
  ];

  const twoPi = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Subtle periodic domain warp for organic liquid chop
      const wx = 0.028 * Math.sin(twoPi * (2 * v + 1 * u) + 0.7);
      const wy = 0.028 * Math.cos(twoPi * (2 * u - 1 * v) + 1.9);
      let h = 0;
      for (let i = 0; i < waves.length; i++) {
        const w = waves[i];
        const a = twoPi * (w.kx * (u + wx) + w.ky * (v + wy)) + w.ph;
        // Slightly peaked trochoid-like crests
        const s = Math.sin(a);
        h += w.amp * (s + 0.22 * s * s);
      }
      height[y * size + x] = h;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.needsUpdate = true;
  return tex;
}

const waterNormalTex = createWaterNormalMap(512);

// ---------------------------------------------------------------------------
// Pre-Baked Basin Depth & Rocky Cascade Foam Texture
// ---------------------------------------------------------------------------
const DEPTH_W = 72;
const DEPTH_H = 160;
const defaultDepthData = new Uint8Array(DEPTH_W * DEPTH_H * 4);
for (let i = 0; i < DEPTH_W * DEPTH_H; i++) {
  defaultDepthData[i * 4] = 180;     // R: normalized depth
  defaultDepthData[i * 4 + 1] = 0;   // G: cascade foam proximity
  defaultDepthData[i * 4 + 2] = 0;   // B: general shoreline contact
  defaultDepthData[i * 4 + 3] = 255;
}
const basinDepthTex = new THREE.DataTexture(
  defaultDepthData,
  DEPTH_W,
  DEPTH_H,
  THREE.RGBAFormat
);
basinDepthTex.minFilter = THREE.LinearFilter;
basinDepthTex.magFilter = THREE.LinearFilter;
basinDepthTex.wrapS = THREE.ClampToEdgeWrapping;
basinDepthTex.wrapT = THREE.ClampToEdgeWrapping;
basinDepthTex.needsUpdate = true;

function blurFloatGrid(src, w, h, passes = 2) {
  let cur = Float32Array.from(src);
  let nxt = new Float32Array(w * h);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += cur[yy * w + xx];
            cnt++;
          }
        }
        nxt[y * w + x] = sum / cnt;
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }
  return cur;
}

function inpaintGrid(grid, w, h, isEmpty, fallback, passes = 8) {
  const out = Float32Array.from(grid);
  const nxt = Float32Array.from(grid);
  for (let p = 0; p < passes; p++) {
    let filledAny = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!isEmpty(out[idx])) {
          nxt[idx] = out[idx];
          continue;
        }
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const v = out[yy * w + xx];
            if (!isEmpty(v)) {
              sum += v;
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          nxt[idx] = sum / cnt;
          filledAny = true;
        } else {
          nxt[idx] = out[idx];
        }
      }
    }
    out.set(nxt);
    if (!filledAny) break;
  }
  for (let i = 0; i < out.length; i++) {
    if (isEmpty(out[i])) out[i] = fallback;
  }
  return out;
}

function buildTerrainGrids() {
  if (fountainMeshes.length === 0) return;
  const t0 = performance.now();

  const basinMaxY = new Float32Array(DEPTH_W * DEPTH_H).fill(-Infinity);
  const basinFloorRaw = new Float32Array(DEPTH_W * DEPTH_H).fill(-Infinity);
  const walkMaxY = new Float32Array(WALK_W * WALK_H).fill(-Infinity);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const vMid = new THREE.Vector3();

  const stampSample = (wx, wy, wz) => {
    // Basin depth & rockwork grid
    if (
      wx >= WATER_MIN_X &&
      wx < WATER_MIN_X + WATER_BOUNDS.width &&
      wz >= WATER_MIN_Z &&
      wz < WATER_MIN_Z + WATER_BOUNDS.depth &&
      wy <= WATER_Y + 3.2
    ) {
      const ix = Math.floor(((wx - WATER_MIN_X) / WATER_BOUNDS.width) * DEPTH_W);
      const iz = Math.floor(((wz - WATER_MIN_Z) / WATER_BOUNDS.depth) * DEPTH_H);
      if (ix >= 0 && ix < DEPTH_W && iz >= 0 && iz < DEPTH_H) {
        const idx = iz * DEPTH_W + ix;
        if (wy > basinMaxY[idx]) basinMaxY[idx] = wy;
        // Take the TOP of the visible underwater floor so coins never sink underneath it
        if (wy < WATER_Y - 0.18 && wy >= FLOOR_CLAMP.min - 0.5) {
          if (wy > basinFloorRaw[idx]) basinFloorRaw[idx] = wy;
        }
      }
    }

    // Walkable piazza ground grid
    if (
      wx >= WALK_GRID_MIN_X &&
      wx < WALK_GRID_MIN_X + WALK_GRID_W &&
      wz >= WALK_GRID_MIN_Z &&
      wz < WALK_GRID_MIN_Z + WALK_GRID_H &&
      wy >= 3.15 &&
      wy <= 5.75
    ) {
      const wxIdx = Math.floor(((wx - WALK_GRID_MIN_X) / WALK_GRID_W) * WALK_W);
      const wzIdx = Math.floor(((wz - WALK_GRID_MIN_Z) / WALK_GRID_H) * WALK_H);
      if (wxIdx >= 0 && wxIdx < WALK_W && wzIdx >= 0 && wzIdx < WALK_H) {
        const idx = wzIdx * WALK_W + wxIdx;
        if (wy > walkMaxY[idx]) walkMaxY[idx] = wy;
      }
    }
  };

  for (const mesh of fountainMeshes) {
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) continue;
    const mat = mesh.matrixWorld;
    const index = mesh.geometry.index;

    for (let i = 0; i < pos.count; i++) {
      vA.fromBufferAttribute(pos, i).applyMatrix4(mat);
      stampSample(vA.x, vA.y, vA.z);
    }

    if (index) {
      const triCount = index.count;
      for (let i = 0; i < triCount; i += 3) {
        vA.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, index.getX(i + 1)).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, index.getX(i + 2)).applyMatrix4(mat);
        vMid.set(
          (vA.x + vB.x + vC.x) / 3,
          (vA.y + vB.y + vC.y) / 3,
          (vA.z + vB.z + vC.z) / 3
        );
        stampSample(vMid.x, vMid.y, vMid.z);
      }
    }
  }

  const filledBasinMax = inpaintGrid(basinMaxY, DEPTH_W, DEPTH_H, (v) => v === -Infinity, WATER_Y - 1.3, 10);
  const filledBasinFloor = inpaintGrid(basinFloorRaw, DEPTH_W, DEPTH_H, (v) => v === -Infinity, 1.95, 10);
  const filledWalk = inpaintGrid(walkMaxY, WALK_W, WALK_H, (v) => v === -Infinity, 3.6, 10);

  bakedWalkY = blurFloatGrid(filledWalk, WALK_W, WALK_H, 1);
  bakedBasinFloor = new Float32Array(DEPTH_W * DEPTH_H);

  const rawDepth = new Float32Array(DEPTH_W * DEPTH_H);
  const rawCascade = new Float32Array(DEPTH_W * DEPTH_H);
  const rawShore = new Float32Array(DEPTH_W * DEPTH_H);

  for (let iz = 0; iz < DEPTH_H; iz++) {
    for (let ix = 0; ix < DEPTH_W; ix++) {
      const idx = iz * DEPTH_W + ix;
      const wx = WATER_MIN_X + ((ix + 0.5) / DEPTH_W) * WATER_BOUNDS.width;
      const hitY = filledBasinMax[idx];
      const depth = THREE.MathUtils.clamp((WATER_Y - hitY) / 1.65, 0.0, 1.0);
      rawDepth[idx] = depth;

      const nearContact =
        hitY > WATER_Y - 0.36
          ? 1.0 - THREE.MathUtils.clamp((WATER_Y - hitY) / 0.36, 0.0, 1.0)
          : 0.0;
      rawShore[idx] = nearContact;

      const cascadeZone = THREE.MathUtils.smoothstep(wx, 5.2, 7.6);
      const rockLedge = hitY > WATER_Y - 0.55 ? 1.0 : 0.0;
      rawCascade[idx] = cascadeZone * rockLedge;

      bakedBasinFloor[idx] = THREE.MathUtils.clamp(
        filledBasinFloor[idx],
        FLOOR_CLAMP.min,
        FLOOR_CLAMP.max
      );
    }
  }

  const smoothDepth = blurFloatGrid(rawDepth, DEPTH_W, DEPTH_H, 1);
  const smoothCascade = blurFloatGrid(rawCascade, DEPTH_W, DEPTH_H, 4);
  const smoothShore = blurFloatGrid(rawShore, DEPTH_W, DEPTH_H, 2);
  bakedDepthGrid = smoothDepth;

  const bytes = basinDepthTex.image.data;
  for (let i = 0; i < DEPTH_W * DEPTH_H; i++) {
    bytes[i * 4] = Math.round(THREE.MathUtils.clamp(smoothDepth[i], 0, 1) * 255);
    bytes[i * 4 + 1] = Math.round(THREE.MathUtils.clamp(smoothCascade[i] * 1.45, 0, 1) * 255);
    bytes[i * 4 + 2] = Math.round(THREE.MathUtils.clamp(smoothShore[i] * 1.25, 0, 1) * 255);
    bytes[i * 4 + 3] = 255;
  }
  basinDepthTex.needsUpdate = true;
  lastBakeMs = Math.round(performance.now() - t0);
}

// ---------------------------------------------------------------------------
// Real-Time Planar Reflection Render Target & Camera
// ---------------------------------------------------------------------------
const supportsHalfFloat =
  renderer.capabilities.isWebGL2 &&
  (renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float'));
const rtSize = window.innerWidth < 700 ? 512 : 768;

const reflectionRT = new THREE.WebGLRenderTarget(rtSize, rtSize, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
  depthBuffer: true,
});

const reflectCamera = camera.clone();
const reflectClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(WATER_Y - 0.1));
const reflectLookTarget = new THREE.Vector3();
const reflectViewProj = new THREE.Matrix4();

// ---------------------------------------------------------------------------
// Photorealistic Trevi Water Shader (Planar Reflection + Beer-Lambert + Caustics + Foam)
// ---------------------------------------------------------------------------
const rippleData = [];
for (let i = 0; i < MAX_RIPPLES; i++) {
  rippleData.push(new THREE.Vector4(0, 0, -999, 0));
}
let nextRippleIndex = 0;

const waterUniforms = {
  uTime: { value: 0 },
  uWaterY: { value: WATER_Y },
  uWaterMin: { value: new THREE.Vector2(WATER_MIN_X, WATER_MIN_Z) },
  uWaterSize: { value: new THREE.Vector2(WATER_BOUNDS.width, WATER_BOUNDS.depth) },
  uSunDir: { value: SUN_DIR.clone() },
  uSunColor: { value: new THREE.Color(0xfff6e3) },
  uReflectViewProj: { value: reflectViewProj },
  tReflection: { value: reflectionRT.texture },
  tWaterNormal: { value: waterNormalTex },
  tDepthMask: { value: basinDepthTex },
  uRipples: { value: rippleData },
};

const waterGeo = new THREE.PlaneGeometry(
  WATER_BOUNDS.width,
  WATER_BOUNDS.depth,
  96,
  128
);
const waterMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  toneMapped: true,
  uniforms: waterUniforms,
  vertexShader: /* glsl */ `
    uniform float uTime;
    uniform vec4 uRipples[${MAX_RIPPLES}];
    varying vec3 vWorldPos;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      // Subtle physical swell
      float h = sin(wp.x * 0.9 + uTime * 1.15) * cos(wp.z * 0.72 + uTime * 0.85) * 0.012;
      h += sin(wp.x * 1.75 - wp.z * 1.35 + uTime * 1.65) * 0.006;

      // Subtle vertex displacement from active coin impact ripples
      for (int i = 0; i < ${MAX_RIPPLES}; i++) {
        vec4 r = uRipples[i];
        float age = uTime - r.z;
        if (age > 0.0 && age < 4.5 && r.w > 0.001) {
          float dist = length(wp.xz - r.xy);
          float front = age * 2.15;
          float delta = dist - front;
          float env = exp(-delta * delta * 2.8);
          float fade = exp(-age * 0.9) * exp(-dist * 0.16) * r.w;
          h += sin(delta * 16.0) * env * fade * 0.025;
        }
      }

      wp.y += h;
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform float uWaterY;
    uniform vec2 uWaterMin;
    uniform vec2 uWaterSize;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform mat4 uReflectViewProj;
    uniform sampler2D tReflection;
    uniform sampler2D tWaterNormal;
    uniform sampler2D tDepthMask;
    uniform vec4 uRipples[${MAX_RIPPLES}];
    varying vec3 vWorldPos;

    vec2 hash22(vec2 p) {
      p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
      return fract(sin(p) * 43758.5453123);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
      float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
      float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
      float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float amp = 0.5;
      mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
      for (int i = 0; i < 4; i++) {
        v += amp * valueNoise(p);
        p = rot * p * 2.06 + vec2(13.1, 7.7);
        amp *= 0.5;
      }
      return v;
    }

    // Crisp cellular Voronoi web for sunlight caustics
    float voronoiEdge(vec2 p, float t) {
      vec2 n = floor(p);
      vec2 f = fract(p);
      float md1 = 8.0;
      float md2 = 8.0;
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j));
          vec2 o = hash22(n + g);
          o = 0.5 + 0.42 * sin(t * 1.1 + 6.2831 * o);
          vec2 r = g + o - f;
          float d = dot(r, r);
          if (d < md1) {
            md2 = md1;
            md1 = d;
          } else if (d < md2) {
            md2 = d;
          }
        }
      }
      float edge = sqrt(md2) - sqrt(md1);
      return pow(clamp(1.0 - edge * 2.9, 0.0, 1.0), 3.2);
    }

    vec3 sampleMultiOctaveNormal(vec2 p, float t) {
      // Gentle flow drifting away from the rocky cascades (+X -> -X)
      vec2 drift = vec2(t * 0.032, t * 0.008);

      mat2 r1 = mat2(0.877, 0.479, -0.479, 0.877);
      mat2 r2 = mat2(0.540, -0.841, 0.841, 0.540);

      vec3 n1 = texture2D(tWaterNormal, p * 0.14 + drift).xyz * 2.0 - 1.0;
      vec3 n2 = texture2D(tWaterNormal, r1 * (p * 0.29) + vec2(t * 0.055, -t * 0.038)).xyz * 2.0 - 1.0;
      vec3 n3 = texture2D(tWaterNormal, r2 * (p * 0.62) + vec2(-t * 0.072, t * 0.064)).xyz * 2.0 - 1.0;
      vec3 n4 = texture2D(tWaterNormal, p * 1.25 + vec2(t * 0.11, t * 0.08)).xyz * 2.0 - 1.0;

      // Blend tangent XY slopes into world XZ normal perturbation
      vec2 slope = n1.xy * 0.48 + n2.xy * 0.34 + n3.xy * 0.22 + n4.xy * 0.14;
      return vec3(slope.x, slope.y, 0.0);
    }

    void main() {
      vec2 wp = vWorldPos.xz;
      vec2 depthUv = clamp((wp - uWaterMin) / uWaterSize, 0.002, 0.998);
      vec3 maskSample = texture2D(tDepthMask, depthUv).rgb;
      float normDepth = maskSample.r;
      float cascadeProx = maskSample.g;
      float shoreProx = maskSample.b;
      float depthMeters = normDepth * 1.65;

      // Multi-octave micro-wave normal slope (gentle enough that Palazzo Poli reflects cleanly!)
      vec2 slope = sampleMultiOctaveNormal(wp, uTime).xy * 0.16;

      // Extra lively agitation right where waterfalls churn into the basin
      float churn = smoothstep(0.15, 0.85, cascadeProx);
      slope += (sampleMultiOctaveNormal(wp * 2.1, uTime * 1.9).xy) * churn * 0.22;

      // Physically perturbed dispersive concentric ripples from coin impacts (no painted bullseye!)
      float impactFoam = 0.0;
      for (int i = 0; i < ${MAX_RIPPLES}; i++) {
        vec4 r = uRipples[i];
        float age = uTime - r.z;
        if (age > 0.0 && age < 4.5 && r.w > 0.001) {
          vec2 diff = wp - r.xy;
          float dist = length(diff) + 0.0001;
          vec2 dir = diff / dist;

          // Leading gravity-capillary wave train
          float speed = 2.15;
          float waveFront = age * speed;
          float delta = dist - waveFront;
          float env = exp(-delta * delta * 3.4);
          // Secondary dispersive trailing ripple
          float delta2 = dist - (waveFront * 0.68);
          float env2 = exp(-delta2 * delta2 * 4.2) * 0.55;

          float fade = exp(-age * 0.88) * exp(-dist * 0.18) * r.w;
          float dWave = (cos(delta * 17.5) * env + cos(delta2 * 23.0) * env2) * 0.42 * fade;
          slope += dir * dWave;

          // Brief organic aerated bubble foam ONLY right at the splash center
          if (age < 1.15 && dist < 0.75) {
            float bubbleMask = exp(-dist * dist * 5.2) * exp(-age * 2.4);
            float bubbleTex = smoothstep(0.32, 0.78, fbm(wp * 11.0 + vec2(uTime * 0.6, -uTime * 0.4)));
            impactFoam += bubbleMask * bubbleTex * 1.35 * r.w;
          }
        }
      }

      vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);

      // Physical Schlick Fresnel (F0 = 0.025 for water)
      float ndotv = clamp(dot(N, V), 0.0, 1.0);
      float fresnel = 0.025 + (1.0 - 0.025) * pow(1.0 - ndotv, 4.2);

      // Real-time planar reflection of the actual 3D Trevi Fountain & sky
      vec4 clipRefl = uReflectViewProj * vec4(vWorldPos.x, uWaterY, vWorldPos.z, 1.0);
      vec2 reflUv = (clipRefl.xy / max(clipRefl.w, 0.0001)) * 0.5 + 0.5;
      float distortScale = mix(0.024, 0.052, 1.0 - ndotv);
      reflUv += N.xz * distortScale;
      reflUv = clamp(reflUv, 0.004, 0.996);
      vec3 reflection = texture2D(tReflection, reflUv).rgb;

      // Iconic Trevi Fountain vivid aquamarine Beer-Lambert depth absorption
      vec3 shallowColor = vec3(0.09, 0.56, 0.60);
      vec3 deepColor = vec3(0.012, 0.19, 0.28);
      vec3 absorption = exp(-depthMeters * vec3(1.55, 0.36, 0.25));
      vec3 bodyColor = mix(deepColor, shallowColor, clamp(absorption.g * 0.88, 0.0, 1.0));

      // Organic domain-warped Voronoi sunlight caustics (no uniform geometric grid!)
      vec2 warp = vec2(
        fbm(wp * 0.68 + vec2(uTime * 0.11, -uTime * 0.07)) - 0.5,
        fbm(wp * 0.68 + vec2(-uTime * 0.09, uTime * 0.12) + 4.2) - 0.5
      ) * 0.72;
      vec2 cUv = wp * 1.12 + warp + N.xz * 0.55;
      float cR = pow(voronoiEdge(cUv + vec2(0.022, 0.0), uTime), 1.35);
      float cG = pow(voronoiEdge(cUv, uTime + 0.03), 1.35);
      float cB = pow(voronoiEdge(cUv - vec2(0.022, 0.015), uTime - 0.02), 1.35);
      float cPatch = smoothstep(0.28, 0.78, fbm(wp * 0.42 + vec2(-uTime * 0.06, uTime * 0.04)));
      vec3 caustics = vec3(cR, cG, cB) * (0.45 + 0.85 * cPatch);
      float causticFade = smoothstep(0.06, 0.42, normDepth) * 0.46;
      bodyColor += caustics * vec3(0.24, 0.66, 0.68) * causticFade;

      // Combine rich aquamarine volume with real-time distorted fountain reflection
      float reflWeight = clamp(fresnel * 1.25 + 0.06, 0.06, 0.88);
      vec3 color = mix(bodyColor, reflection, reflWeight);

      // Dual-lobe solar specular: broad sunlit sheen + sharp glittering micro-sparkles
      vec3 H = normalize(L + V);
      float ndoth = max(dot(N, H), 0.0);
      float broadSpec = pow(ndoth, 38.0) * 0.28;
      float sharpGlint = pow(ndoth, 420.0) * 3.8;
      // Second grazing sky-bounce sparkle off steep wavelets
      vec3 H2 = normalize(normalize(vec3(-0.35, 0.88, 0.32)) + V);
      float sparkle2 = pow(max(dot(N, H2), 0.0), 320.0) * 1.35;
      color += uSunColor * (broadSpec + sharpGlint + sparkle2);

      // Aerated organic white foam along the rocky waterfall cascade + light rim meniscus
      vec2 fUv = wp * 2.15 + vec2(uTime * 0.28, sin(wp.y * 0.7 + uTime * 0.5) * 0.12);
      float foamNoise = fbm(fUv) * 0.65 + fbm(fUv * 2.7 - vec2(uTime * 0.35, 0.0)) * 0.35;
      float cascadeFoam = smoothstep(0.18, 0.88, cascadeProx) * smoothstep(0.34, 0.74, foamNoise + cascadeProx * 0.32);
      float shoreFoam = smoothstep(0.35, 0.95, shoreProx) * smoothstep(0.56, 0.86, foamNoise) * 0.42;
      float totalFoam = clamp(cascadeFoam * 0.92 + shoreFoam + impactFoam, 0.0, 0.96);

      vec3 foamCol = vec3(0.95, 0.985, 1.0) * (0.9 + 0.18 * ndoth);
      color = mix(color, foamCol, totalFoam);

      // Crystal-clear transparency at steep downward angles so coins gleam on the basin floor,
      // denser at grazing Fresnel angles and opaque inside white foam
      float contactFade = smoothstep(0.0, 0.06, normDepth);
      float baseAlpha = mix(0.42, 0.90, clamp(reflWeight * 0.92, 0.0, 1.0));
      float alpha = clamp(max(baseAlpha, totalFoam * 0.95), 0.0, 0.98) * mix(0.86, 1.0, contactFade);

      gl_FragColor = vec4(color, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
});

const waterMesh = new THREE.Mesh(waterGeo, waterMat);
waterMesh.rotation.x = -Math.PI / 2;
waterMesh.position.set(WATER_BOUNDS.centerX, WATER_Y, WATER_BOUNDS.centerZ);
waterMesh.renderOrder = 2;
scene.add(waterMesh);

function triggerRipple(worldX, worldZ, strength = 1.0) {
  rippleData[nextRippleIndex].set(worldX, worldZ, waterUniforms.uTime.value, strength);
  nextRippleIndex = (nextRippleIndex + 1) % MAX_RIPPLES;
}

// ---------------------------------------------------------------------------
// Photorealistic Stamped Bi-Metallic €2 Coin PBR Suite (True metalness: 1.0)
// ---------------------------------------------------------------------------
function drawFivePointStar(ctx, cx, cy, outerR, innerR, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function blurHeightField(src, size, passes = 2) {
  let cur = Float32Array.from(src);
  let nxt = new Float32Array(size * size);
  for (let p = 0; p < passes; p++) {
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x;
        nxt[i] =
          (cur[i] * 4 +
            cur[i - 1] +
            cur[i + 1] +
            cur[i - size] +
            cur[i + size]) /
          8;
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }
  return cur;
}

function createCoinPBRTextures() {
  const size = 512;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.495;

  // 1. Stamped relief height mask (stars, numeral "2", laurel lines, subtle emblem)
  const reliefCanvas = document.createElement('canvas');
  reliefCanvas.width = size;
  reliefCanvas.height = size;
  const rctx = reliefCanvas.getContext('2d');
  rctx.fillStyle = '#000';
  rctx.fillRect(0, 0, size, size);

  // Outer raised security rim bevel
  rctx.strokeStyle = '#ffffff';
  rctx.lineWidth = 22;
  rctx.beginPath();
  rctx.arc(cx, cy, maxR * 0.945, 0, Math.PI * 2);
  rctx.stroke();

  // Inner bi-metallic step ring
  rctx.strokeStyle = '#b0b0b0';
  rctx.lineWidth = 5;
  rctx.beginPath();
  rctx.arc(cx, cy, maxR * 0.665, 0, Math.PI * 2);
  rctx.stroke();

  // 12 raised 5-pointed EU stars on the silver outer ring
  rctx.fillStyle = '#f2f2f2';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const sx = cx + Math.cos(a) * maxR * 0.805;
    const sy = cy + Math.sin(a) * maxR * 0.805;
    drawFivePointStar(rctx, sx, sy, 19, 8, -Math.PI / 2);
  }

  // Fine horizontal/vertical security lines behind the numeral inside the gold core
  rctx.save();
  rctx.beginPath();
  rctx.arc(cx, cy, maxR * 0.64, 0, Math.PI * 2);
  rctx.clip();
  rctx.strokeStyle = 'rgba(130, 130, 130, 0.5)';
  rctx.lineWidth = 2;
  for (let i = -12; i <= 12; i++) {
    const lx = cx + i * 11;
    rctx.beginPath();
    rctx.moveTo(lx, cy - maxR * 0.65);
    rctx.lineTo(lx, cy + maxR * 0.65);
    rctx.stroke();
  }
  rctx.restore();

  // Bold stamped "2" & "EURO" + laurel accent in the Nordic-gold core
  rctx.fillStyle = '#ffffff';
  rctx.textAlign = 'center';
  rctx.textBaseline = 'middle';
  rctx.font = 'bold 215px Georgia, "Times New Roman", serif';
  rctx.fillText('2', cx - 18, cy - 16);
  rctx.font = 'bold 48px -apple-system, Helvetica, Arial, sans-serif';
  rctx.fillText('EURO', cx + 4, cy + 98);

  // Subtle decorative arc beside the "2"
  rctx.strokeStyle = '#e5e5e5';
  rctx.lineWidth = 6;
  rctx.beginPath();
  rctx.arc(cx + 12, cy - 8, maxR * 0.42, -0.9, 0.85);
  rctx.stroke();

  const reliefPixels = rctx.getImageData(0, 0, size, size).data;

  // Build composite heightmap (including sharp recessed seam between silver & gold)
  const rawHeight = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / maxR;
      const dy = (y - cy) / maxR;
      const r = Math.hypot(dx, dy);
      const relief = reliefPixels[(y * size + x) * 4] / 255.0;

      let h = 0.35 + relief * 0.58;
      // Sharp V-groove seam at r = 0.685 where silver ring meets gold core
      const seamDist = Math.abs(r - 0.685);
      if (seamDist < 0.022) {
        h -= (1.0 - seamDist / 0.022) * 0.48;
      }
      // Subtle dish depression inside core field
      if (r < 0.90) {
        h -= 0.06 * (1.0 - r * r);
      }
      rawHeight[y * size + x] = h;
    }
  }
  const smoothHeight = blurHeightField(rawHeight, size, 2);

  // 2. Convert heightmap to crisp tangent-space normalMap
  // (flipY = true so it matches CanvasTexture UV orientation 1:1 with zero ghosting!)
  const normalData = new Uint8Array(size * size * 4);
  const nStrength = 4.6;
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(size - 1, y + 1);
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(size - 1, x + 1);
      const gx = (smoothHeight[y * size + xp] - smoothHeight[y * size + xm]) * nStrength;
      const gy = (smoothHeight[yp * size + x] - smoothHeight[ym * size + x]) * nStrength;
      let nx = -gx;
      let ny = gy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const idx = (y * size + x) * 4;
      normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }
  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.flipY = true;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  normalMap.needsUpdate = true;

  // 3. Albedo map (authentic silver-nickel outer ring + Nordic-gold core, brushed grain, dark seam)
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const actx = albedoCanvas.getContext('2d');
  const aImg = actx.createImageData(size, size);
  const aData = aImg.data;

  // 4. Roughness map (polished raised relief 0.13-0.20, brushed field 0.27-0.36, crevices 0.54)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const gctx = roughCanvas.getContext('2d');
  const gImg = gctx.createImageData(size, size);
  const gData = gImg.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / maxR;
      const dy = (y - cy) / maxR;
      const r = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const relief = reliefPixels[(y * size + x) * 4] / 255.0;

      // Radial brushed metal anisotropy grain
      const brush =
        Math.sin(angle * 160 + r * 32) * 0.018 +
        Math.sin(r * 240) * 0.012 +
        (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453 % 1) * 0.025;

      // Silver-nickel ring (outer) vs rich Nordic brass-gold core (inner)
      const isGold = r < 0.685;
      let cr = isGold ? 210 : 204;
      let cg = isGold ? 154 : 210;
      let cb = isGold ? 46 : 220;

      // Subtle patina/oxidation in recessed areas around stamped relief
      const ao = 0.88 + 0.14 * relief;
      cr = (cr + brush * 180) * ao;
      cg = (cg + brush * 180) * ao;
      cb = (cb + brush * 160) * ao;

      // Dark mechanical seam groove between bi-metallic parts
      const seamDist = Math.abs(r - 0.685);
      let rough = 0.30 - relief * 0.15 + brush * 0.9;
      if (seamDist < 0.020) {
        const s = 1.0 - seamDist / 0.020;
        cr *= 1.0 - s * 0.58;
        cg *= 1.0 - s * 0.58;
        cb *= 1.0 - s * 0.55;
        rough = Math.max(rough, 0.55);
      }

      const idx = (y * size + x) * 4;
      aData[idx] = THREE.MathUtils.clamp(Math.round(cr), 0, 255);
      aData[idx + 1] = THREE.MathUtils.clamp(Math.round(cg), 0, 255);
      aData[idx + 2] = THREE.MathUtils.clamp(Math.round(cb), 0, 255);
      aData[idx + 3] = 255;

      const rv = THREE.MathUtils.clamp(Math.round(rough * 255), 28, 175);
      gData[idx] = rv;
      gData[idx + 1] = rv;
      gData[idx + 2] = rv;
      gData[idx + 3] = 255;
    }
  }
  actx.putImageData(aImg, 0, 0);
  gctx.putImageData(gImg, 0, 0);

  // Subtle hairline circulation micro-scratches on roughness map
  gctx.strokeStyle = 'rgba(130, 130, 130, 0.25)';
  gctx.lineWidth = 0.9;
  for (let i = 0; i < 48; i++) {
    const sx = Math.random() * size;
    const sy = Math.random() * size;
    const ang = Math.random() * Math.PI * 2;
    const len = 18 + Math.random() * 64;
    gctx.beginPath();
    gctx.moveTo(sx, sy);
    gctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    gctx.stroke();
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  roughnessMap.needsUpdate = true;

  // 5. Reeded milled edge normalMap (96 crisp vertical grooves)
  const ew = 512;
  const eh = 64;
  const edgeData = new Uint8Array(ew * eh * 4);
  for (let y = 0; y < eh; y++) {
    for (let x = 0; x < ew; x++) {
      const u = x / ew;
      const groove = Math.cos(u * 96 * Math.PI * 2);
      const nx = THREE.MathUtils.clamp(-groove * 0.88, -1, 1);
      const nz = Math.sqrt(Math.max(0.05, 1.0 - nx * nx));
      const idx = (y * ew + x) * 4;
      edgeData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      edgeData[idx + 1] = 128;
      edgeData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      edgeData[idx + 3] = 255;
    }
  }
  const edgeNormalMap = new THREE.DataTexture(edgeData, ew, eh, THREE.RGBAFormat);
  edgeNormalMap.wrapS = THREE.RepeatWrapping;
  edgeNormalMap.wrapT = THREE.RepeatWrapping;
  edgeNormalMap.generateMipmaps = true;
  edgeNormalMap.minFilter = THREE.LinearMipmapLinearFilter;
  edgeNormalMap.magFilter = THREE.LinearFilter;
  edgeNormalMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  edgeNormalMap.needsUpdate = true;

  return { map, normalMap, roughnessMap, edgeNormalMap };
}

const coinTextures = createCoinPBRTextures();
const coinGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.022, 36);

// True physical metal: metalness = 1.0, zero emissive, high-contrast HDR sunlit Roman envMap
const coinEdgeMat = new THREE.MeshStandardMaterial({
  color: 0xd4dae2,
  normalMap: coinTextures.edgeNormalMap,
  normalScale: new THREE.Vector2(2.1, 2.1),
  roughness: 0.24,
  metalness: 1.0,
  emissive: 0x000000,
  emissiveIntensity: 0.0,
  envMap: coinEnvMap,
  envMapIntensity: 1.45,
});

const coinFaceMat = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  map: coinTextures.map,
  normalMap: coinTextures.normalMap,
  normalScale: new THREE.Vector2(1.25, 1.25),
  roughnessMap: coinTextures.roughnessMap,
  roughness: 1.0,
  metalness: 1.0,
  emissive: 0x000000,
  emissiveIntensity: 0.0,
  envMap: coinEnvMap,
  envMapIntensity: 1.5,
});

const coinMaterials = [coinEdgeMat, coinFaceMat, coinFaceMat];

// InstancedMesh for settled coins resting on the basin floor
const instancedCoins = new THREE.InstancedMesh(coinGeo, coinMaterials, MAX_INSTANCED_COINS);
instancedCoins.count = 0;
instancedCoins.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
instancedCoins.castShadow = false;
instancedCoins.receiveShadow = false;
instancedCoins.frustumCulled = false;
scene.add(instancedCoins);

const tempDummy = new THREE.Object3D();
let savedCoins = [];

function addCoinInstance(record) {
  if (instancedCoins.count >= MAX_INSTANCED_COINS) return;
  tempDummy.position.set(record.x, record.y, record.z);
  tempDummy.rotation.set(0, record.ry, 0);
  tempDummy.scale.set(1, 1, 1);
  tempDummy.updateMatrix();
  instancedCoins.setMatrixAt(instancedCoins.count, tempDummy.matrix);
  instancedCoins.count += 1;
  instancedCoins.instanceMatrix.needsUpdate = true;
}

function updateCoinCounter() {
  const n = savedCoins.length;
  coinCountEl.textContent = n.toLocaleString();
  coinLabelEl.textContent = n === 1 ? 'coin tossed' : 'coins tossed';
}

function loadSavedCoins() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    savedCoins = parsed.slice(-MAX_INSTANCED_COINS);
    instancedCoins.count = 0;
    for (const c of savedCoins) {
      if (typeof c.x === 'number' && typeof c.y === 'number' && typeof c.z === 'number') {
        addCoinInstance(c);
      }
    }
    updateCoinCounter();
  } catch (err) {
    console.warn('Could not load saved coins from localStorage:', err);
  }
}

function persistCoin(record) {
  savedCoins.push(record);
  if (savedCoins.length > MAX_INSTANCED_COINS) {
    savedCoins.shift();
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(savedCoins));
  } catch (err) {
    console.warn('Could not save coin to localStorage:', err);
  }
  updateCoinCounter();
}

// ---------------------------------------------------------------------------
// Realistic Mist & Droplet Splash System (No Solid White Ring Halos)
// ---------------------------------------------------------------------------
function createDropletTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
  g.addColorStop(0.32, 'rgba(232, 246, 255, 0.80)');
  g.addColorStop(0.68, 'rgba(205, 232, 248, 0.24)');
  g.addColorStop(1, 'rgba(205, 232, 248, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const dropletSpriteTex = createDropletTexture();
const activeSplashes = [];

function spawnSplash(x, z) {
  // 1. Fine spray droplets forming an asymmetric water crown + central Worthington jet
  const dropCount = 56;
  const dPos = new Float32Array(dropCount * 3);
  const dVel = [];
  for (let i = 0; i < dropCount; i++) {
    const isJet = i < 12;
    const angle = Math.random() * Math.PI * 2;
    const radius = isJet ? Math.random() * 0.06 : 0.08 + Math.random() * 0.14;
    const speed = isJet ? 0.15 + Math.random() * 0.35 : 0.75 + Math.random() * 1.95;
    const up = isJet ? 2.8 + Math.random() * 2.1 : 1.6 + Math.random() * 2.5;
    dPos[i * 3] = x + Math.cos(angle) * radius;
    dPos[i * 3 + 1] = WATER_Y + 0.03;
    dPos[i * 3 + 2] = z + Math.sin(angle) * radius;
    dVel.push(new THREE.Vector3(Math.cos(angle) * speed, up, Math.sin(angle) * speed));
  }
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  const dMat = new THREE.PointsMaterial({
    color: 0xeef8ff,
    map: dropletSpriteTex,
    size: 0.16,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const droplets = new THREE.Points(dGeo, dMat);
  droplets.renderOrder = 4;
  scene.add(droplets);

  // 2. Soft fast-fading misty spray puff
  const mistCount = 14;
  const mPos = new Float32Array(mistCount * 3);
  const mVel = [];
  for (let i = 0; i < mistCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 0.25 + Math.random() * 0.75;
    mPos[i * 3] = x + Math.cos(a) * 0.1;
    mPos[i * 3 + 1] = WATER_Y + 0.05;
    mPos[i * 3 + 2] = z + Math.sin(a) * 0.1;
    mVel.push(new THREE.Vector3(Math.cos(a) * sp, 0.9 + Math.random() * 1.1, Math.sin(a) * sp));
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  const mMat = new THREE.PointsMaterial({
    color: 0xf4fbff,
    map: dropletSpriteTex,
    size: 0.52,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const mist = new THREE.Points(mGeo, mMat);
  mist.renderOrder = 3;
  scene.add(mist);

  activeSplashes.push({
    droplets,
    dGeo,
    dMat,
    dVel,
    mist,
    mGeo,
    mMat,
    mVel,
    age: 0,
    duration: 0.9,
  });
}

function updateSplashes(dt) {
  for (let i = activeSplashes.length - 1; i >= 0; i--) {
    const s = activeSplashes[i];
    s.age += dt;
    const progress = s.age / s.duration;
    if (progress >= 1.0) {
      scene.remove(s.droplets);
      s.dGeo.dispose();
      s.dMat.dispose();
      scene.remove(s.mist);
      s.mGeo.dispose();
      s.mMat.dispose();
      activeSplashes.splice(i, 1);
      continue;
    }

    const dAttr = s.dGeo.attributes.position;
    const drag = Math.exp(-dt * 1.3);
    for (let j = 0; j < s.dVel.length; j++) {
      const v = s.dVel[j];
      v.x *= drag;
      v.z *= drag;
      v.y += GRAVITY * dt;
      dAttr.setXYZ(
        j,
        dAttr.getX(j) + v.x * dt,
        Math.max(WATER_Y + 0.015, dAttr.getY(j) + v.y * dt),
        dAttr.getZ(j) + v.z * dt
      );
    }
    dAttr.needsUpdate = true;
    s.dMat.opacity = Math.max(0, 1.0 - Math.pow(progress, 1.25)) * 0.9;

    const mAttr = s.mGeo.attributes.position;
    const mDrag = Math.exp(-dt * 3.0);
    for (let j = 0; j < s.mVel.length; j++) {
      const v = s.mVel[j];
      v.x *= mDrag;
      v.y *= mDrag;
      v.z *= mDrag;
      mAttr.setXYZ(
        j,
        mAttr.getX(j) + v.x * dt,
        mAttr.getY(j) + v.y * dt,
        mAttr.getZ(j) + v.z * dt
      );
    }
    mAttr.needsUpdate = true;
    const mistP = Math.min(1, s.age / 0.48);
    s.mMat.opacity = Math.max(0, 1.0 - mistP) * 0.36;
  }
}

// ---------------------------------------------------------------------------
// Active Flying & Sinking Coins
// ---------------------------------------------------------------------------
const floorRaycaster = new THREE.Raycaster();
const activeCoins = [];

function getBasinFloorY(x, z) {
  return THREE.MathUtils.clamp(
    sampleGridBilinear(
      bakedBasinFloor,
      DEPTH_W,
      DEPTH_H,
      WATER_MIN_X,
      WATER_MIN_Z,
      WATER_BOUNDS.width,
      WATER_BOUNDS.depth,
      x,
      z,
      1.95
    ),
    FLOOR_CLAMP.min,
    FLOOR_CLAMP.max
  );
}

let toastTimer = null;
function showWishToast(wishText) {
  if (!wishText) return;
  wishToastEl.textContent = `“${wishText}”`;
  wishToastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    wishToastEl.classList.remove('show');
  }, 3400);
}

function getForwardBasinTarget() {
  const dist = THREE.MathUtils.randFloat(6.8, 8.4);
  const spread = THREE.MathUtils.randFloat(-0.85, 0.85);
  const fwdX = Math.cos(player.yaw);
  const fwdZ = Math.sin(player.yaw);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const rawX = player.x + fwdX * dist + rightX * spread;
  const rawZ = player.z + fwdZ * dist + rightZ * spread;
  return {
    x: THREE.MathUtils.clamp(rawX, COIN_TARGET_BOUNDS.minX, COIN_TARGET_BOUNDS.maxX),
    z: THREE.MathUtils.clamp(rawZ, COIN_TARGET_BOUNDS.minZ, COIN_TARGET_BOUNDS.maxZ),
  };
}

function tossCoin(targetX, targetZ, wishText = '') {
  let tx = targetX;
  let tz = targetZ;
  if (typeof tx !== 'number' || typeof tz !== 'number') {
    const fwd = getForwardBasinTarget();
    tx = fwd.x;
    tz = fwd.z;
  }

  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();

  const startPos = camera.position
    .clone()
    .addScaledVector(forward, 1.15)
    .addScaledVector(right, 0.30)
    .addScaledVector(up, -0.30);

  const flightTime = THREE.MathUtils.randFloat(0.85, 1.08);
  const vx = (tx - startPos.x) / flightTime;
  const vz = (tz - startPos.z) / flightTime;

  let vy = (WATER_Y - startPos.y - 0.5 * GRAVITY * flightTime * flightTime) / flightTime;
  const apexOffset = (vy * vy) / (2 * Math.abs(GRAVITY));
  const minApexY = Math.max(startPos.y, WATER_Y) + 1.85;
  if (vy < 0 || startPos.y + apexOffset < minApexY) {
    const extendedTime = flightTime * 1.22;
    const vx2 = (tx - startPos.x) / extendedTime;
    const vz2 = (tz - startPos.z) / extendedTime;
    const vy2 =
      (WATER_Y - startPos.y - 0.5 * GRAVITY * extendedTime * extendedTime) / extendedTime;
    return spawnActiveCoin(startPos, new THREE.Vector3(vx2, vy2, vz2), wishText);
  }

  return spawnActiveCoin(startPos, new THREE.Vector3(vx, vy, vz), wishText);
}

function spawnActiveCoin(startPos, velocity, wishText) {
  const mesh = new THREE.Mesh(coinGeo, coinMaterials);
  mesh.position.copy(startPos);
  mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
  mesh.renderOrder = 3;
  scene.add(mesh);

  const coin = {
    mesh,
    vel: velocity,
    angVel: new THREE.Vector3(
      THREE.MathUtils.randFloat(10, 16) * (Math.random() > 0.5 ? 1 : -1),
      THREE.MathUtils.randFloat(3, 7),
      THREE.MathUtils.randFloat(7, 13) * (Math.random() > 0.5 ? 1 : -1)
    ),
    state: 'flying',
    floorY: 1.55,
    flutterPhase: Math.random() * Math.PI * 2,
    wish: (wishText || '').trim().slice(0, 80),
  };
  activeCoins.push(coin);
  return coin;
}

function updateCoins(dt) {
  for (let i = activeCoins.length - 1; i >= 0; i--) {
    const c = activeCoins[i];
    if (c.state === 'flying') {
      c.vel.y += GRAVITY * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.angVel.x * dt;
      c.mesh.rotation.y += c.angVel.y * dt;
      c.mesh.rotation.z += c.angVel.z * dt;

      if (c.mesh.position.y <= WATER_Y) {
        c.mesh.position.y = WATER_Y;
        c.state = 'sinking';
        c.floorY = getBasinFloorY(c.mesh.position.x, c.mesh.position.z);
        c.vel.multiplyScalar(0.12);
        c.vel.y = Math.min(-0.65, c.vel.y);
        triggerRipple(c.mesh.position.x, c.mesh.position.z, 1.0);
        spawnSplash(c.mesh.position.x, c.mesh.position.z);
        if (c.wish) showWishToast(c.wish);
      }
    } else if (c.state === 'sinking') {
      c.flutterPhase += dt * 5.2;
      c.vel.x *= Math.exp(-dt * 4.5);
      c.vel.z *= Math.exp(-dt * 4.5);
      c.vel.y = THREE.MathUtils.lerp(c.vel.y, -0.82, Math.min(1, dt * 3.8));

      c.mesh.position.x += (c.vel.x + Math.sin(c.flutterPhase) * 0.24) * dt;
      c.mesh.position.z += (c.vel.z + Math.cos(c.flutterPhase * 0.85) * 0.18) * dt;
      c.mesh.position.y += c.vel.y * dt;

      c.mesh.rotation.x = THREE.MathUtils.lerp(c.mesh.rotation.x, 0, Math.min(1, dt * 4.2));
      c.mesh.rotation.z = THREE.MathUtils.lerp(c.mesh.rotation.z, 0, Math.min(1, dt * 4.2));
      c.mesh.rotation.y += dt * 1.1;

      if (c.mesh.position.y <= c.floorY + 0.025) {
        const record = {
          x: Number(c.mesh.position.x.toFixed(3)),
          y: Number((c.floorY + 0.015).toFixed(3)),
          z: Number(c.mesh.position.z.toFixed(3)),
          ry: Number(c.mesh.rotation.y.toFixed(3)),
          ts: Date.now(),
          wish: c.wish || '',
        };
        scene.remove(c.mesh);
        activeCoins.splice(i, 1);
        addCoinInstance(record);
        persistCoin(record);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Load GLB with KHR_materials_pbrSpecularGlossiness + Draco Support
// ---------------------------------------------------------------------------
let modelInfo = null;
let modelReady = false;

function registerSpecGlossPlugin(loader) {
  loader.register((parser) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    getMaterialType(materialIndex) {
      const materialDef = parser.json.materials[materialIndex];
      if (materialDef?.extensions?.KHR_materials_pbrSpecularGlossiness) {
        return THREE.MeshStandardMaterial;
      }
      return null;
    },
    extendMaterialParams(materialIndex, materialParams) {
      const materialDef = parser.json.materials[materialIndex];
      const ext = materialDef?.extensions?.KHR_materials_pbrSpecularGlossiness;
      if (!ext) return Promise.resolve();

      const pending = [];
      if (Array.isArray(ext.diffuseFactor)) {
        const [r, g, b, a] = ext.diffuseFactor;
        materialParams.color = new THREE.Color(r, g, b);
        materialParams.opacity = a;
      } else {
        materialParams.color = new THREE.Color(1, 1, 1);
      }

      if (ext.diffuseTexture) {
        pending.push(
          parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace)
        );
      }

      const gloss = typeof ext.glossinessFactor === 'number' ? ext.glossinessFactor : 0.0;
      materialParams.roughness = Math.min(0.88, Math.max(0.25, 1.0 - gloss));
      materialParams.metalness = 0.04;

      if (materialDef.alphaMode === 'BLEND') {
        materialParams.transparent = true;
        materialParams.depthWrite = false;
      }

      return Promise.all(pending);
    },
  }));
}

const loader = new GLTFLoader();
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath(
  'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/'
);
loader.setDRACOLoader(dracoLoader);
registerSpecGlossPlugin(loader);

loader.load(
  MODEL_URL,
  (gltf) => {
    const root = gltf.scene;

    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    root.traverse((child) => {
      if (!child.isMesh) return;
      const matName = child.material?.name || '';
      const isBuiltInWater =
        child.name === 'Object_5' ||
        child.name === 'Object_3' ||
        matName === 'wire_088144225' ||
        Boolean(child.material?.transparent);
      if (!isBuiltInWater) {
        box.expandByObject(child);
      }
    });

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    root.position.x -= center.x;
    root.position.z -= center.z;
    root.position.y -= box.min.y;
    root.updateMatrixWorld(true);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const textureSlots = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
    ];

    root.traverse((child) => {
      if (!child.isMesh) return;
      const matName = child.material?.name || '';
      const isBuiltInWater =
        child.name === 'Object_5' ||
        child.name === 'Object_3' ||
        matName === 'wire_088144225' ||
        Boolean(child.material?.transparent);

      if (isBuiltInWater) {
        child.visible = false;
        return;
      }

      child.castShadow = false;
      child.receiveShadow = false;

      const rawMats = Array.isArray(child.material) ? child.material : [child.material];
      const nextMats = rawMats.map((mat) => {
        if (!mat) return mat;
        mat.side = THREE.FrontSide;
        if (mat.isMeshStandardMaterial) {
          mat.metalness = 0.0;
          mat.roughness = 0.86;
          mat.envMapIntensity = 0.45;
        }
        for (const slot of textureSlots) {
          const tex = mat[slot];
          if (tex) {
            if (slot === 'map') tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = maxAniso;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.needsUpdate = true;
          }
        }
        mat.needsUpdate = true;
        return mat;
      });

      child.material = Array.isArray(child.material) ? nextMats : nextMats[0];
      fountainMeshes.push(child);
    });

    scene.add(root);

    // Pre-bake basin depth, cascade foam, pool floor & piazza walk height grids in a single fast pass (~15 ms)
    buildTerrainGrids();

    // Snap first-person player cleanly onto the piazza stone ground
    const clampedStart = clampPlayerPosition(START_PLAYER.x, START_PLAYER.z);
    player.x = clampedStart.x;
    player.z = clampedStart.z;
    player.groundY = sampleGroundY(player.x, player.z);
    applyPlayerCamera();

    modelInfo = {
      model: MODEL_URL,
      size: {
        x: Number(size.x.toFixed(3)),
        y: Number(size.y.toFixed(3)),
        z: Number(size.z.toFixed(3)),
      },
      waterY: WATER_Y,
      waterBounds: { ...WATER_BOUNDS },
      walkBounds: { ...WALK_BOUNDS },
      meshCount: fountainMeshes.length,
      anisotropy: maxAniso,
      reflectionSize: rtSize,
      reflectionHalfFloat: supportsHalfFloat,
      bakeTimeMs: lastBakeMs,
      startGroundY: Number(player.groundY.toFixed(3)),
      startEyeY: Number((player.groundY + EYE_HEIGHT).toFixed(3)),
    };

    loadSavedCoins();
    modelReady = true;
    loadingOverlay.classList.add('hidden');
  },
  (progress) => {
    if (progress.total > 0) {
      const pct = Math.min(100, Math.round((progress.loaded / progress.total) * 100));
      loadingText.textContent = `Loading 3D sculpture… ${pct}%`;
    }
  },
  (err) => {
    console.error('Failed to load Trevi Fountain GLB:', err);
    loadingText.textContent = 'Failed to load 3D model. Check console for details.';
  }
);

// ---------------------------------------------------------------------------
// Pointer Interaction (Click-and-Drag Mouse Look + Click to Toss)
// ---------------------------------------------------------------------------
const pointerRaycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let isDragging = false;
let lastPointer = null;
let dragDist = 0;

renderer.domElement.addEventListener('pointerdown', (e) => {
  isDragging = true;
  lastPointer = { x: e.clientX, y: e.clientY };
  dragDist = 0;
  playerResetAnim = null;
  renderer.domElement.setPointerCapture?.(e.pointerId);
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!isDragging || !lastPointer) return;
  const dx = e.clientX - lastPointer.x;
  const dy = e.clientY - lastPointer.y;
  lastPointer = { x: e.clientX, y: e.clientY };
  dragDist += Math.hypot(dx, dy);

  player.targetYaw -= dx * LOOK_SENSITIVITY;
  player.targetPitch = THREE.MathUtils.clamp(
    player.targetPitch + dy * LOOK_SENSITIVITY,
    -PITCH_LIMIT,
    PITCH_LIMIT
  );
});

function endPointerDrag(e, allowToss) {
  if (!isDragging) return;
  isDragging = false;
  lastPointer = null;
  try {
    renderer.domElement.releasePointerCapture?.(e.pointerId);
  } catch { }

  if (!allowToss || !modelReady || dragDist >= 5) return;

  pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
  pointerRaycaster.setFromCamera(pointerNDC, camera);

  const hits = pointerRaycaster.intersectObject(waterMesh, false);
  const wish = wishInput.value.trim();

  if (hits.length > 0 && sampleBasinDepth(hits[0].point.x, hits[0].point.z) > 0.08) {
    const pt = hits[0].point;
    tossCoin(pt.x, pt.z, wish);
  } else {
    tossCoin(undefined, undefined, wish);
  }
  if (wish) wishInput.value = '';
}

renderer.domElement.addEventListener('pointerup', (e) => endPointerDrag(e, true));
renderer.domElement.addEventListener('pointercancel', (e) => endPointerDrag(e, false));

// ---------------------------------------------------------------------------
// UI Controls & Keyboard Shortcuts (WASD / Arrow Walk + Space Toss)
// ---------------------------------------------------------------------------
tossBtn.addEventListener('click', () => {
  if (!modelReady) return;
  const wish = wishInput.value.trim();
  tossCoin(undefined, undefined, wish);
  if (wish) wishInput.value = '';
});

resetCameraBtn.addEventListener('click', () => {
  playerResetAnim = {
    startX: player.x,
    startZ: player.z,
    startYaw: player.yaw,
    startPitch: player.pitch,
    elapsed: 0,
    duration: 0.75,
  };
  player.vx = 0;
  player.vz = 0;
});

window.addEventListener('keydown', (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
    if (e.key === 'Enter') {
      e.preventDefault();
      tossBtn.click();
    }
    return;
  }

  if (
    e.code === 'KeyW' ||
    e.code === 'KeyA' ||
    e.code === 'KeyS' ||
    e.code === 'KeyD' ||
    e.code === 'ArrowUp' ||
    e.code === 'ArrowDown' ||
    e.code === 'ArrowLeft' ||
    e.code === 'ArrowRight' ||
    e.code === 'ShiftLeft' ||
    e.code === 'ShiftRight'
  ) {
    pressedKeys.add(e.code);
    playerResetAnim = null;
    if (e.code.startsWith('Arrow')) e.preventDefault();
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    if (modelReady) tossBtn.click();
  }
});

window.addEventListener('keyup', (e) => {
  pressedKeys.delete(e.code);
});

window.addEventListener('blur', () => {
  pressedKeys.clear();
  isDragging = false;
  lastPointer = null;
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Player Update & Render Loop (With Real-Time Planar Reflection Pass)
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let debugCamOverride = null;
const activeTarget = new THREE.Vector3();

function updatePlayer(dt) {
  if (debugCamOverride) {
    camera.position.set(
      debugCamOverride.pos[0],
      debugCamOverride.pos[1],
      debugCamOverride.pos[2]
    );
    activeTarget.set(
      debugCamOverride.target[0],
      debugCamOverride.target[1],
      debugCamOverride.target[2]
    );
    camera.lookAt(activeTarget);
    camera.updateMatrixWorld();
    return;
  }

  if (playerResetAnim) {
    playerResetAnim.elapsed += dt;
    const t = Math.min(1, playerResetAnim.elapsed / playerResetAnim.duration);
    const eased = 1 - Math.pow(1 - t, 3);
    player.x = THREE.MathUtils.lerp(playerResetAnim.startX, START_PLAYER.x, eased);
    player.z = THREE.MathUtils.lerp(playerResetAnim.startZ, START_PLAYER.z, eased);
    player.yaw = THREE.MathUtils.lerp(playerResetAnim.startYaw, START_PLAYER.yaw, eased);
    player.pitch = THREE.MathUtils.lerp(playerResetAnim.startPitch, START_PLAYER.pitch, eased);
    player.targetYaw = player.yaw;
    player.targetPitch = player.pitch;
    if (t >= 1) playerResetAnim = null;
  } else {
    const lookBlend = Math.min(1, dt * 16);
    player.yaw = THREE.MathUtils.lerp(player.yaw, player.targetYaw, lookBlend);
    player.pitch = THREE.MathUtils.lerp(player.pitch, player.targetPitch, lookBlend);

    let moveFwd = 0;
    let moveRight = 0;
    if (pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp')) moveFwd += 1;
    if (pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown')) moveFwd -= 1;
    if (pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight')) moveRight += 1;
    if (pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft')) moveRight -= 1;

    let desiredVx = 0;
    let desiredVz = 0;
    if (moveFwd !== 0 || moveRight !== 0) {
      const len = Math.hypot(moveFwd, moveRight);
      moveFwd /= len;
      moveRight /= len;
      const speed =
        pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight')
          ? SPRINT_SPEED
          : WALK_SPEED;
      const fwdX = Math.cos(player.yaw);
      const fwdZ = Math.sin(player.yaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      desiredVx = (fwdX * moveFwd + rightX * moveRight) * speed;
      desiredVz = (fwdZ * moveFwd + rightZ * moveRight) * speed;
    }

    const moveBlend = Math.min(1, dt * 10);
    player.vx = THREE.MathUtils.lerp(player.vx, desiredVx, moveBlend);
    player.vz = THREE.MathUtils.lerp(player.vz, desiredVz, moveBlend);

    if (Math.abs(player.vx) > 0.002 || Math.abs(player.vz) > 0.002) {
      const next = clampPlayerPosition(player.x + player.vx * dt, player.z + player.vz * dt);
      player.x = next.x;
      player.z = next.z;
    }
  }

  const targetGround = sampleGroundY(player.x, player.z);
  player.groundY = THREE.MathUtils.lerp(player.groundY, targetGround, Math.min(1, dt * 12));
  applyPlayerCamera();
  activeTarget.copy(lookTarget);
}

function renderPlanarReflection() {
  reflectCamera.position.set(
    camera.position.x,
    2.0 * WATER_Y - camera.position.y,
    camera.position.z
  );
  reflectLookTarget.set(
    activeTarget.x,
    2.0 * WATER_Y - activeTarget.y,
    activeTarget.z
  );
  reflectCamera.aspect = camera.aspect;
  reflectCamera.fov = camera.fov;
  reflectCamera.near = camera.near;
  reflectCamera.far = camera.far;
  reflectCamera.updateProjectionMatrix();
  reflectCamera.up.set(0, 1, 0);
  reflectCamera.lookAt(reflectLookTarget);
  reflectCamera.updateMatrixWorld(true);

  reflectViewProj.multiplyMatrices(
    reflectCamera.projectionMatrix,
    reflectCamera.matrixWorldInverse
  );

  // Render scene above water plane into reflectionRT
  waterMesh.visible = false;
  const prevTarget = renderer.getRenderTarget();
  renderer.clippingPlanes = [reflectClipPlane];
  renderer.setRenderTarget(reflectionRT);
  renderer.clear();
  renderer.render(scene, reflectCamera);
  renderer.setRenderTarget(prevTarget);
  renderer.clippingPlanes = [];
  waterMesh.visible = true;
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  waterUniforms.uTime.value += dt;

  updatePlayer(dt);
  updateCoins(dt);
  updateSplashes(dt);

  if (modelReady) {
    renderPlanarReflection();
  }

  renderer.render(scene, camera);
}

animate();

// ---------------------------------------------------------------------------
// Verification / Debug Hook
// ---------------------------------------------------------------------------
const heroCoins = [];

window.__treviDebug = {
  get ready() {
    return modelReady;
  },
  setPlayer(x, z, yaw = player.yaw, pitch = player.pitch) {
    debugCamOverride = null;
    playerResetAnim = null;
    player.vx = 0;
    player.vz = 0;
    player.x = x;
    player.z = z;
    player.yaw = yaw;
    player.pitch = pitch;
    player.targetYaw = yaw;
    player.targetPitch = pitch;
    player.groundY = sampleGroundY(player.x, player.z);
    applyPlayerCamera();
    return this.getPlayerState();
  },
  walkTo(x, z, yaw = player.yaw, pitch = player.pitch) {
    const clamped = clampPlayerPosition(x, z);
    return this.setPlayer(clamped.x, clamped.z, yaw, pitch);
  },
  getPlayerState() {
    return {
      x: Number(player.x.toFixed(3)),
      z: Number(player.z.toFixed(3)),
      groundY: Number(player.groundY.toFixed(3)),
      eyeY: Number((player.groundY + EYE_HEIGHT).toFixed(3)),
      yaw: Number(player.yaw.toFixed(3)),
      pitch: Number(player.pitch.toFixed(3)),
    };
  },
  tossCoin(tx, tz, wish) {
    tossCoin(tx, tz, wish);
    return true;
  },
  triggerRipple(x, z, strength = 1.0) {
    triggerRipple(x, z, strength);
    spawnSplash(x, z);
  },
  spawnHeroCoin(x, y, z, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(coinGeo, coinMaterials);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    scene.add(m);
    heroCoins.push(m);
    return true;
  },
  clearHeroCoins() {
    for (const m of heroCoins) scene.remove(m);
    heroCoins.length = 0;
  },
  getCoinCount() {
    return savedCoins.length;
  },
  getWaterBounds() {
    return { waterY: WATER_Y, ...WATER_BOUNDS };
  },
  setDebugCamera(pos, target) {
    debugCamOverride = pos && target ? { pos, target } : null;
  },
  getModelInfo() {
    return modelInfo;
  },
};
