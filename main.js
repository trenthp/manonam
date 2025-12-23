import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ============================================================================
// WEBGL CHECK & LOADER
// ============================================================================

function checkWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGLRenderingContext &&
      (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')));
  } catch (e) {
    return false;
  }
}

if (!checkWebGL()) {
  document.getElementById('loader').style.display = 'none';
  document.getElementById('webgl-fallback').hidden = false;
  throw new Error('WebGL not supported');
}

function hideLoader() {
  const loader = document.getElementById('loader');
  if (loader) {
    loader.classList.add('hidden');
    setTimeout(() => {
      loader.style.display = 'none';
    }, 500);
  }
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  // Physics
  G: 0.5,                    // Gravitational constant
  centralMass: 100,          // Initial central mass
  minMass: 20,
  maxMass: 300,
  orbitCount: 5,             // Initial orbiter count
  maxOrbiters: 15,

  // Visual
  gridSize: 40,
  gridSegments: 60,
  wellDepth: 8,

  // Palettes
  palettes: {
    cosmic: {
      bg: 0x030308,
      accent: 0x4fc3f7,
      secondary: 0x7c4dff,
      tertiary: 0x00e5ff,
      grid: 0x4fc3f7,
      core: 0xffffff
    },
    nebula: {
      bg: 0x080305,
      accent: 0xff6b9d,
      secondary: 0xffa726,
      tertiary: 0xffee58,
      grid: 0xff6b9d,
      core: 0xffffff
    },
    void: {
      bg: 0x000000,
      accent: 0xffffff,
      secondary: 0x888888,
      tertiary: 0xcccccc,
      grid: 0xffffff,
      core: 0xffffff
    }
  }
};

// ============================================================================
// STATE
// ============================================================================

const state = {
  timeScale: 1,
  centralMass: CONFIG.centralMass,
  currentPalette: 'cosmic',
  currentGrid: 'circular',
  soundEnabled: true,
  orbiters: [],
  ripples: [],
  isDraggingMass: false,
  isLaunchingOrbiter: false,
  isDraggingOrbiter: null,
  dragStartPos: null,
  launchStart: null,
  mousePos: new THREE.Vector2(),
  raycaster: new THREE.Raycaster()
};

// ============================================================================
// AUDIO SYSTEM
// ============================================================================

class AudioSystem {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.initialized = false;
  }

  init() {
    if (this.initialized) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.3;
    this.masterGain.connect(this.ctx.destination);
    this.initialized = true;

    // Start ambient drone
    this.startAmbient();
  }

  startAmbient() {
    if (!this.initialized || !state.soundEnabled) return;

    // Deep space drone
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc1.type = 'sine';
    osc1.frequency.value = 40;
    osc2.type = 'sine';
    osc2.frequency.value = 60;

    filter.type = 'lowpass';
    filter.frequency.value = 200;

    gain.gain.value = 0.08;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc1.start();
    osc2.start();

    this.ambientGain = gain;
  }

  playLaunch(velocity) {
    if (!this.initialized || !state.soundEnabled) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(200 + velocity * 50, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(80, this.ctx.currentTime + 0.3);

    gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.3);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.3);
  }

  playMassChange(delta) {
    if (!this.initialized || !state.soundEnabled) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    const baseFreq = delta > 0 ? 80 : 120;
    osc.frequency.setValueAtTime(baseFreq, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * (delta > 0 ? 1.5 : 0.7), this.ctx.currentTime + 0.15);

    gain.gain.setValueAtTime(0.15, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.15);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.15);
  }

  playRipple() {
    if (!this.initialized || !state.soundEnabled) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(300, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(50, this.ctx.currentTime + 0.8);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1000, this.ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(100, this.ctx.currentTime + 0.8);

    gain.gain.setValueAtTime(0.25, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.8);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.8);
  }

  playCollision() {
    if (!this.initialized || !state.soundEnabled) return;

    const noise = this.ctx.createBufferSource();
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.3, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.05));
    }

    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.3;

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    noise.start();
  }

  playSlingshot() {
    if (!this.initialized || !state.soundEnabled) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(100, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(400, this.ctx.currentTime + 0.1);
    osc.frequency.exponentialRampToValueAtTime(150, this.ctx.currentTime + 0.25);

    gain.gain.setValueAtTime(0.1, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.25);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.25);
  }

  setEnabled(enabled) {
    state.soundEnabled = enabled;
    if (this.masterGain) {
      this.masterGain.gain.value = enabled ? 0.3 : 0;
    }
  }
}

const audio = new AudioSystem();

// ============================================================================
// THREE.JS SETUP
// ============================================================================

const canvas = document.getElementById('canvas');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(CONFIG.palettes.cosmic.bg);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 25, 35);
camera.lookAt(0, 0, 0);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.maxDistance = 160;
controls.minDistance = 15;
// Allow full rotation including underneath view
controls.minPolarAngle = 0;
controls.maxPolarAngle = Math.PI;

// Configure mouse buttons: right-drag to rotate, spacebar+right-drag to pan
controls.mouseButtons = {
  LEFT: null,  // Disable left mouse (used for interactions)
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.ROTATE
};

// Track spacebar for pan mode
let spacebarDown = false;

document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !spacebarDown) {
    spacebarDown = true;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    e.preventDefault();
  }
});

document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    spacebarDown = false;
    controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  }
});

// ============================================================================
// LIGHTING
// ============================================================================

const ambientLight = new THREE.AmbientLight(0xffffff, 0.3);
scene.add(ambientLight);

const pointLight = new THREE.PointLight(0xffffff, 1, 100);
pointLight.position.set(0, 10, 0);
scene.add(pointLight);

// ============================================================================
// STAR FIELD & NEBULA SYSTEM
// ============================================================================

const skyElements = {
  stars: null,
  nebulaClouds: []
};

function createStarField(config) {
  const geometry = new THREE.BufferGeometry();
  const { count, minRadius, maxRadius, sizeRange, opacity, color } = config;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const colors = new Float32Array(count * 3);

  const baseColor = new THREE.Color(color || 0xffffff);

  for (let i = 0; i < count; i++) {
    const radius = minRadius + Math.random() * (maxRadius - minRadius);
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);

    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = radius * Math.cos(phi);

    sizes[i] = sizeRange[0] + Math.random() * (sizeRange[1] - sizeRange[0]);

    // Slight color variation
    const variation = 0.9 + Math.random() * 0.2;
    colors[i * 3] = baseColor.r * variation;
    colors[i * 3 + 1] = baseColor.g * variation;
    colors[i * 3 + 2] = baseColor.b * variation;
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 0.5,
    transparent: true,
    opacity: opacity,
    sizeAttenuation: true,
    vertexColors: true,
    blending: THREE.AdditiveBlending
  });

  return new THREE.Points(geometry, material);
}

// Nebula cloud shader
const nebulaVertexShader = `
  varying vec2 vUv;
  varying vec3 vPosition;

  void main() {
    vUv = uv;
    vPosition = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const nebulaFragmentShader = `
  uniform vec3 color1;
  uniform vec3 color2;
  uniform vec3 color3;
  uniform float time;
  uniform float opacity;

  varying vec2 vUv;
  varying vec3 vPosition;

  // Simplex noise function
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x*34.0)+1.0)*x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);

    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);

    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;

    i = mod289(i);
    vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));

    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;

    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);

    vec4 x = x_ *ns.x + ns.yyyy;
    vec4 y = y_ *ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);

    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);

    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));

    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;

    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);

    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
    p0 *= norm.x;
    p1 *= norm.y;
    p2 *= norm.z;
    p3 *= norm.w;

    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
  }

  float fbm(vec3 p) {
    float value = 0.0;
    float amplitude = 0.5;
    float frequency = 1.0;

    for (int i = 0; i < 5; i++) {
      value += amplitude * snoise(p * frequency);
      amplitude *= 0.5;
      frequency *= 2.0;
    }

    return value;
  }

  void main() {
    vec3 pos = vPosition * 0.02;
    pos.x += time * 0.01;
    pos.z += time * 0.005;

    float n1 = fbm(pos);
    float n2 = fbm(pos * 1.5 + vec3(100.0));
    float n3 = fbm(pos * 0.5 + vec3(200.0));

    // Create layered nebula effect
    float density = smoothstep(-0.3, 0.5, n1) * smoothstep(-0.2, 0.6, n2);

    // Color mixing based on noise
    vec3 color = mix(color1, color2, smoothstep(-0.5, 0.5, n2));
    color = mix(color, color3, smoothstep(0.0, 0.8, n3) * 0.5);

    // Edge fade
    float edgeFade = 1.0 - smoothstep(0.3, 0.5, length(vUv - 0.5));

    float alpha = density * edgeFade * opacity;

    gl_FragColor = vec4(color, alpha);
  }
`;

function createNebulaCloud(position, scale, colors, opacity) {
  const geometry = new THREE.PlaneGeometry(scale, scale, 1, 1);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      color1: { value: new THREE.Color(colors[0]) },
      color2: { value: new THREE.Color(colors[1]) },
      color3: { value: new THREE.Color(colors[2]) },
      time: { value: 0 },
      opacity: { value: opacity }
    },
    vertexShader: nebulaVertexShader,
    fragmentShader: nebulaFragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.copy(position);
  mesh.lookAt(0, 0, 0);

  return mesh;
}

const skyConfigs = {
  cosmic: {
    stars: {
      count: 2000,
      minRadius: 50,
      maxRadius: 200,
      sizeRange: [0.5, 2.5],
      opacity: 0.9,
      color: 0xffffff
    },
    nebulae: [] // No nebulae for cosmic
  },
  nebula: {
    stars: {
      count: 600,
      minRadius: 80,
      maxRadius: 250,
      sizeRange: [0.3, 1.5],
      opacity: 0.6,
      color: 0xffeedd
    },
    nebulae: [
      { position: new THREE.Vector3(-80, 40, -100), scale: 200, colors: [0xff2266, 0xff6b9d, 0xffaa44], opacity: 0.15 },
      { position: new THREE.Vector3(100, -20, -120), scale: 180, colors: [0xff9933, 0xff6b9d, 0xffdd66], opacity: 0.12 },
      { position: new THREE.Vector3(0, 60, -150), scale: 250, colors: [0xff4488, 0xdd3366, 0xff8855], opacity: 0.1 },
      { position: new THREE.Vector3(-60, -40, -90), scale: 150, colors: [0xffaa66, 0xff7744, 0xffcc88], opacity: 0.08 }
    ]
  },
  void: {
    stars: {
      count: 150,
      minRadius: 150,
      maxRadius: 300,
      sizeRange: [0.2, 0.8],
      opacity: 0.4,
      color: 0xaaaaaa
    },
    nebulae: [] // No nebulae for void - pure emptiness
  }
};

function setSkyForPalette(paletteName) {
  const config = skyConfigs[paletteName];

  // Remove existing stars
  if (skyElements.stars) {
    scene.remove(skyElements.stars);
    skyElements.stars.geometry.dispose();
    skyElements.stars.material.dispose();
  }

  // Remove existing nebulae
  skyElements.nebulaClouds.forEach(cloud => {
    scene.remove(cloud);
    cloud.geometry.dispose();
    cloud.material.dispose();
  });
  skyElements.nebulaClouds = [];

  // Create new stars
  skyElements.stars = createStarField(config.stars);
  scene.add(skyElements.stars);

  // Create nebulae
  config.nebulae.forEach(nebulaConfig => {
    const cloud = createNebulaCloud(
      nebulaConfig.position,
      nebulaConfig.scale,
      nebulaConfig.colors,
      nebulaConfig.opacity
    );
    skyElements.nebulaClouds.push(cloud);
    scene.add(cloud);
  });
}

// Initialize with cosmic palette
setSkyForPalette('cosmic');

// ============================================================================
// GRAVITY GRID SYSTEMS
// ============================================================================

let currentGridMesh = null;

// Vertex shader for grid distortion
const gridVertexShader = `
  uniform float centralMass;
  uniform float wellDepth;
  uniform vec3 wellCenter;
  uniform float time;
  uniform float rippleTime;
  uniform vec3 rippleOrigin;
  uniform float rippleActive;
  uniform float isCubicGrid;

  varying vec2 vUv;
  varying float vDepth;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // 3D distance from center for volumetric distortion
    float dist3D = length(pos - wellCenter);
    float distXZ = length(pos.xz - wellCenter.xz);

    // Gravity well deformation
    float massNorm = centralMass / 100.0;
    float wellRadius = 25.0;

    // Direction toward center mass
    vec3 toCenter = wellCenter - pos;
    float toCenterLen = length(toCenter);
    vec3 toCenterDir = toCenterLen > 0.001 ? toCenter / toCenterLen : vec3(0.0);

    // Falloff based on 3D distance for volumetric effect
    float falloff3D = 1.0 - smoothstep(0.0, wellRadius, dist3D);
    float falloffXZ = 1.0 - smoothstep(0.0, wellRadius, distXZ);

    // For 2D grids: classic well depression on Y axis
    float depth = -wellDepth * massNorm * falloffXZ * falloffXZ;

    // Sphere radius that lines must stay outside of
    float sphereRadius = 2.5 + massNorm * 1.5;

    // Use isCubicGrid uniform to determine behavior (not y-position)
    if (isCubicGrid > 0.5) {
      // 3D cubic mode: radial compression toward the mass
      // Instead of pulling to center point, compress the radial distance
      // This keeps grid structure intact while showing space compression

      vec3 originalPos = pos;
      vec3 fromCenter = pos - wellCenter;
      float originalDist = length(fromCenter);
      vec3 radialDir = originalDist > 0.001 ? fromCenter / originalDist : vec3(0.0, 1.0, 0.0);

      // Compression factor - scales linearly with mass to match sphere size change
      // maxRadius needs to cover well beyond cube corners to affect all vertices
      float maxRadius = 50.0;

      // Linear scaling: 0 at min mass (0.2), increases with mass
      float normalizedMass = (massNorm - 0.2) / 2.8; // 0 at min, 1 at max
      float compressionStrength = normalizedMass * 0.15;

      // Smooth compression: vertices far away stay put, close ones compress toward sphere
      float t = smoothstep(sphereRadius, maxRadius, originalDist);
      float compressedDist = mix(sphereRadius, originalDist, pow(t, 1.0 + compressionStrength));

      // Ensure we don't go inside the sphere
      compressedDist = max(compressedDist, sphereRadius);

      vec3 compressedPos = wellCenter + radialDir * compressedDist;

      // Blend linearly with mass to match sphere scaling
      float blendFactor = normalizedMass;
      pos = mix(originalPos, compressedPos, blendFactor);
    } else {
      // 2D mode: just depress Y (classic gravity well funnel)
      pos.y += depth;
    }

    vDepth = -depth / (wellDepth * 3.0);

    // Ripple effect - works in 3D
    if (rippleActive > 0.5) {
      float rippleDist = length(pos - rippleOrigin);
      float rippleRadius = rippleTime * 25.0;
      float rippleWidth = 4.0;
      float ripple = sin((rippleDist - rippleRadius) * 0.4) *
                     exp(-pow(rippleDist - rippleRadius, 2.0) / (2.0 * rippleWidth * rippleWidth)) *
                     (1.0 - rippleTime) * 1.5;

      // Ripple pushes points outward from origin
      vec3 rippleDir = pos - rippleOrigin;
      float rippleDirLen = length(rippleDir);
      if (rippleDirLen > 0.001) {
        pos += (rippleDir / rippleDirLen) * ripple;
      }
    }

    // Pass world position to fragment shader for clipping
    vWorldPos = pos;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const gridFragmentShader = `
  uniform vec3 gridColor;
  uniform float opacity;
  uniform vec3 wellCenter;
  uniform float centralMass;

  varying vec2 vUv;
  varying float vDepth;
  varying vec3 vWorldPos;

  void main() {
    // Hide grid lines inside the central mass
    float massRadius = 2.0 + (centralMass / 100.0) * 1.5;
    float distToCenter = length(vWorldPos - wellCenter);
    if (distToCenter < massRadius) {
      discard;
    }

    // Fade out as lines approach the center mass
    float edgeFade = smoothstep(massRadius, massRadius + 3.0, distToCenter);

    vec3 color = gridColor * (1.0 + vDepth * 2.0);
    float alpha = opacity * (0.3 + vDepth * 0.7) * edgeFade;
    gl_FragColor = vec4(color, alpha);
  }
`;

function createCircularGrid() {
  const geometry = new THREE.BufferGeometry();
  const vertices = [];

  const rings = 30;
  const segments = 64;
  const maxRadius = CONFIG.gridSize / 2;

  // Concentric rings
  for (let r = 1; r <= rings; r++) {
    const radius = (r / rings) * maxRadius;
    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      vertices.push(
        Math.cos(theta) * radius,
        0,
        Math.sin(theta) * radius
      );
      if (s > 0) {
        const prevTheta = ((s - 1) / segments) * Math.PI * 2;
        vertices.push(
          Math.cos(prevTheta) * radius,
          0,
          Math.sin(prevTheta) * radius
        );
      }
    }
  }

  // Radial lines - subdivided for smooth curving
  const radials = 24;
  const radialSegments = 30;
  for (let i = 0; i < radials; i++) {
    const theta = (i / radials) * Math.PI * 2;
    for (let s = 0; s < radialSegments; s++) {
      const r1 = (s / radialSegments) * maxRadius;
      const r2 = ((s + 1) / radialSegments) * maxRadius;
      vertices.push(
        Math.cos(theta) * r1,
        0,
        Math.sin(theta) * r1
      );
      vertices.push(
        Math.cos(theta) * r2,
        0,
        Math.sin(theta) * r2
      );
    }
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeBoundingSphere();

  return geometry;
}

function createCubicVolumeGrid() {
  const geometry = new THREE.BufferGeometry();
  const vertices = [];

  const size = CONFIG.gridSize;
  const halfSize = size / 2;
  const divisions = 12;
  const step = size / divisions;
  const subdivisions = 20; // For smooth curving

  // Helper to add subdivided line
  function addLine(x1, y1, z1, x2, y2, z2) {
    for (let i = 0; i < subdivisions; i++) {
      const t1 = i / subdivisions;
      const t2 = (i + 1) / subdivisions;

      vertices.push(
        x1 + (x2 - x1) * t1,
        y1 + (y2 - y1) * t1,
        z1 + (z2 - z1) * t1
      );
      vertices.push(
        x1 + (x2 - x1) * t2,
        y1 + (y2 - y1) * t2,
        z1 + (z2 - z1) * t2
      );
    }
  }

  // Bottom face (y = -halfSize) - this is the main gravity well plane
  for (let i = 0; i <= divisions; i++) {
    const pos = -halfSize + i * step;
    // X lines
    addLine(-halfSize, -halfSize, pos, halfSize, -halfSize, pos);
    // Z lines
    addLine(pos, -halfSize, -halfSize, pos, -halfSize, halfSize);
  }

  // Top face (y = halfSize)
  for (let i = 0; i <= divisions; i++) {
    const pos = -halfSize + i * step;
    addLine(-halfSize, halfSize, pos, halfSize, halfSize, pos);
    addLine(pos, halfSize, -halfSize, pos, halfSize, halfSize);
  }

  // Front face (z = halfSize)
  for (let i = 0; i <= divisions; i++) {
    const pos = -halfSize + i * step;
    // Skip horizontal lines near y=0 to avoid 2D detection
    if (Math.abs(pos) > 1.0) {
      addLine(-halfSize, pos, halfSize, halfSize, pos, halfSize);
    }
    addLine(pos, -halfSize, halfSize, pos, halfSize, halfSize);
  }

  // Back face (z = -halfSize)
  for (let i = 0; i <= divisions; i++) {
    const pos = -halfSize + i * step;
    if (Math.abs(pos) > 1.0) {
      addLine(-halfSize, pos, -halfSize, halfSize, pos, -halfSize);
    }
    addLine(pos, -halfSize, -halfSize, pos, halfSize, -halfSize);
  }

  // Left face (x = -halfSize)
  for (let i = 0; i <= divisions; i++) {
    const pos = -halfSize + i * step;
    if (Math.abs(pos) > 1.0) {
      addLine(-halfSize, pos, -halfSize, -halfSize, pos, halfSize);
    }
    addLine(-halfSize, -halfSize, pos, -halfSize, halfSize, pos);
  }

  // Right face (x = halfSize)
  for (let i = 0; i <= divisions; i++) {
    const pos = -halfSize + i * step;
    if (Math.abs(pos) > 1.0) {
      addLine(halfSize, pos, -halfSize, halfSize, pos, halfSize);
    }
    addLine(halfSize, -halfSize, pos, halfSize, halfSize, pos);
  }

  // Minimal internal structure - a few horizontal planes and vertical lines along axes

  // Horizontal cross-sections at a few Y levels (shows warping at different heights)
  // Avoid y=0 since that triggers 2D grid behavior in the shader
  const yLevels = [-halfSize * 0.6, -halfSize * 0.25, halfSize * 0.25, halfSize * 0.6];
  for (const y of yLevels) {
    // X lines at this Y level
    for (let i = 0; i <= divisions; i += 3) { // Every 3rd line for minimal look
      const pos = -halfSize + i * step;
      addLine(-halfSize, y, pos, halfSize, y, pos);
    }
    // Z lines at this Y level
    for (let i = 0; i <= divisions; i += 3) {
      const pos = -halfSize + i * step;
      addLine(pos, y, -halfSize, pos, y, halfSize);
    }
  }

  // Vertical lines along main axes (avoid center to prevent y=0 2D detection issue)
  const axisPositions = [-halfSize, -halfSize * 0.5, halfSize * 0.5, halfSize];
  for (const x of axisPositions) {
    addLine(x, -halfSize, 0, x, halfSize, 0); // Along z=0 plane
  }
  for (const z of axisPositions) {
    addLine(0, -halfSize, z, 0, halfSize, z); // Along x=0 plane
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeBoundingSphere();

  return geometry;
}

function createGeodesicGrid() {
  const geometry = new THREE.BufferGeometry();
  const vertices = [];

  const size = CONFIG.gridSize / 2;
  const rings = 20;

  // Create triangulated mesh pattern
  for (let r = 0; r < rings; r++) {
    const innerR = (r / rings) * size;
    const outerR = ((r + 1) / rings) * size;
    const segments = Math.max(6, Math.floor(12 + r * 2));

    for (let s = 0; s < segments; s++) {
      const theta1 = (s / segments) * Math.PI * 2;
      const theta2 = ((s + 1) / segments) * Math.PI * 2;
      const thetaMid = ((s + 0.5) / segments) * Math.PI * 2;

      // Inner to outer connections
      vertices.push(Math.cos(theta1) * innerR, 0, Math.sin(theta1) * innerR);
      vertices.push(Math.cos(theta1) * outerR, 0, Math.sin(theta1) * outerR);

      // Diagonal connections
      if (r > 0) {
        vertices.push(Math.cos(theta1) * innerR, 0, Math.sin(theta1) * innerR);
        vertices.push(Math.cos(thetaMid) * outerR, 0, Math.sin(thetaMid) * outerR);
      }

      // Ring segments
      vertices.push(Math.cos(theta1) * outerR, 0, Math.sin(theta1) * outerR);
      vertices.push(Math.cos(theta2) * outerR, 0, Math.sin(theta2) * outerR);
    }
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeBoundingSphere();

  return geometry;
}

const gridUniforms = {
  centralMass: { value: state.centralMass },
  wellDepth: { value: CONFIG.wellDepth },
  wellCenter: { value: new THREE.Vector3(0, 0, 0) },
  gridColor: { value: new THREE.Color(CONFIG.palettes.cosmic.grid) },
  opacity: { value: 0.6 },
  time: { value: 0 },
  rippleTime: { value: 0 },
  rippleOrigin: { value: new THREE.Vector3(0, 0, 0) },
  rippleActive: { value: 0 },
  isCubicGrid: { value: 0 } // 1 for cubic, 0 for circular/geodesic
};

function createGridMesh(type) {
  let geometry;
  switch (type) {
    case 'circular':
      geometry = createCircularGrid();
      break;
    case 'geodesic':
      geometry = createGeodesicGrid();
      break;
    case 'cubic':
      geometry = createCubicVolumeGrid();
      break;
  }

  const material = new THREE.ShaderMaterial({
    uniforms: gridUniforms,
    vertexShader: gridVertexShader,
    fragmentShader: gridFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  return new THREE.LineSegments(geometry, material);
}

function setGrid(type) {
  if (currentGridMesh) {
    scene.remove(currentGridMesh);
    currentGridMesh.geometry.dispose();
  }

  // Set uniform to indicate grid type
  gridUniforms.isCubicGrid.value = (type === 'cubic') ? 1 : 0;

  currentGridMesh = createGridMesh(type);
  scene.add(currentGridMesh);
  state.currentGrid = type;
}

setGrid('circular');

// ============================================================================
// CENTRAL MASS
// ============================================================================

const centralGeometry = new THREE.SphereGeometry(2, 64, 64);
const centralMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  emissive: CONFIG.palettes.cosmic.accent,
  emissiveIntensity: 0.5,
  metalness: 0.8,
  roughness: 0.2
});
const centralMass = new THREE.Mesh(centralGeometry, centralMaterial);
centralMass.position.y = 0;
scene.add(centralMass);

// Glow effect for central mass
const glowGeometry = new THREE.SphereGeometry(2.5, 32, 32);
const glowMaterial = new THREE.ShaderMaterial({
  uniforms: {
    glowColor: { value: new THREE.Color(CONFIG.palettes.cosmic.accent) },
    viewVector: { value: camera.position }
  },
  vertexShader: `
    uniform vec3 viewVector;
    varying float intensity;
    void main() {
      vec3 vNormal = normalize(normalMatrix * normal);
      vec3 vNormel = normalize(normalMatrix * viewVector);
      intensity = pow(0.7 - dot(vNormal, vNormel), 2.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 glowColor;
    varying float intensity;
    void main() {
      vec3 glow = glowColor * intensity;
      gl_FragColor = vec4(glow, intensity * 0.8);
    }
  `,
  side: THREE.BackSide,
  blending: THREE.AdditiveBlending,
  transparent: true
});
const centralGlow = new THREE.Mesh(glowGeometry, glowMaterial);
centralMass.add(centralGlow);

// ============================================================================
// ORBITERS
// ============================================================================

class Orbiter {
  constructor(position, velocity, mass = 1) {
    this.mass = mass;
    this.position = position.clone();
    this.velocity = velocity.clone();
    this.baseScale = 0.3 + mass * 0.2;

    // Visual
    const geometry = new THREE.SphereGeometry(this.baseScale, 32, 32);
    const palette = CONFIG.palettes[state.currentPalette];
    const colors = [palette.accent, palette.secondary, palette.tertiary];
    const color = colors[Math.floor(Math.random() * colors.length)];

    const material = new THREE.MeshStandardMaterial({
      color: color,
      emissive: color,
      emissiveIntensity: 0.3,
      metalness: 0.6,
      roughness: 0.3
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.position.copy(this.position);
    this.mesh.userData.orbiter = this;

    // Trail
    this.trailPositions = [];
    this.maxTrailLength = 100;
    this.trailGeometry = new THREE.BufferGeometry();
    this.trailMaterial = new THREE.LineBasicMaterial({
      color: color,
      transparent: true,
      opacity: 0.4
    });
    this.trail = new THREE.Line(this.trailGeometry, this.trailMaterial);

    scene.add(this.mesh);
    scene.add(this.trail);
  }

  update(dt, centralPos, centralMass) {
    // Gravitational force
    const dir = centralPos.clone().sub(this.position);
    const dist = dir.length();

    if (dist < 2.5) {
      // Collision with central mass
      this.destroy();
      audio.playCollision();
      return false;
    }

    dir.normalize();
    const forceMag = (CONFIG.G * centralMass * this.mass) / (dist * dist);
    const acceleration = dir.multiplyScalar(forceMag / this.mass);

    this.velocity.add(acceleration.multiplyScalar(dt));
    this.position.add(this.velocity.clone().multiplyScalar(dt));

    // Update mesh
    this.mesh.position.copy(this.position);

    // Tidal stretching effect
    const tidalStretch = 1 + (2 / dist) * 0.3;
    const perpStretch = 1 / Math.sqrt(tidalStretch);
    this.mesh.scale.set(perpStretch, perpStretch, tidalStretch);
    this.mesh.lookAt(centralPos);

    // Update trail
    this.trailPositions.push(this.position.clone());
    if (this.trailPositions.length > this.maxTrailLength) {
      this.trailPositions.shift();
    }

    const positions = new Float32Array(this.trailPositions.length * 3);
    this.trailPositions.forEach((pos, i) => {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y;
      positions[i * 3 + 2] = pos.z;
    });
    this.trailGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    // Check if escaped
    if (dist > CONFIG.gridSize) {
      this.destroy();
      return false;
    }

    return true;
  }

  destroy() {
    scene.remove(this.mesh);
    scene.remove(this.trail);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.trailGeometry.dispose();
    this.trailMaterial.dispose();
  }

  updateColor(palette) {
    const colors = [palette.accent, palette.secondary, palette.tertiary];
    const color = colors[Math.floor(Math.random() * colors.length)];
    this.mesh.material.color.setHex(color);
    this.mesh.material.emissive.setHex(color);
    this.trailMaterial.color.setHex(color);
  }
}

function createOrbiter(position, velocity, mass) {
  if (state.orbiters.length >= CONFIG.maxOrbiters) {
    // Remove oldest orbiter
    const oldest = state.orbiters.shift();
    oldest.destroy();
  }

  const orbiter = new Orbiter(position, velocity, mass);
  state.orbiters.push(orbiter);
  return orbiter;
}

function createInitialOrbiters() {
  for (let i = 0; i < CONFIG.orbitCount; i++) {
    const angle = (i / CONFIG.orbitCount) * Math.PI * 2;
    const radius = 8 + Math.random() * 6;
    const height = (Math.random() - 0.5) * 2;

    const position = new THREE.Vector3(
      Math.cos(angle) * radius,
      height,
      Math.sin(angle) * radius
    );

    // Circular orbit velocity
    const speed = Math.sqrt(CONFIG.G * state.centralMass / radius) * (0.8 + Math.random() * 0.4);
    const velocity = new THREE.Vector3(
      -Math.sin(angle) * speed,
      0,
      Math.cos(angle) * speed
    );

    createOrbiter(position, velocity, 0.5 + Math.random() * 1.5);
  }
}

createInitialOrbiters();

// ============================================================================
// RIPPLE EFFECT
// ============================================================================

function triggerRipple(origin) {
  gridUniforms.rippleOrigin.value.copy(origin);
  gridUniforms.rippleActive.value = 1;
  gridUniforms.rippleTime.value = 0;
  audio.playRipple();
}

// ============================================================================
// INTERACTION HANDLERS
// ============================================================================

// Interaction sphere for 3D positioning
const interactionSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 18);
const intersectPoint = new THREE.Vector3();

function getWorldPosition3D(event) {
  const rect = canvas.getBoundingClientRect();
  state.mousePos.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  state.mousePos.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  state.raycaster.setFromCamera(state.mousePos, camera);

  // Try to intersect with the interaction sphere
  const ray = state.raycaster.ray;
  const intersects = ray.intersectSphere(interactionSphere, intersectPoint);

  if (intersects) {
    return intersectPoint.clone();
  }

  // Fallback: use a point at fixed distance along the ray
  const distance = 25;
  return ray.origin.clone().add(ray.direction.clone().multiplyScalar(distance));
}

function getWorldPositionAtDistance(event, referencePoint) {
  // Get 3D position at the same distance from camera as the reference point
  const rect = canvas.getBoundingClientRect();
  state.mousePos.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  state.mousePos.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  state.raycaster.setFromCamera(state.mousePos, camera);

  const distance = camera.position.distanceTo(referencePoint);
  return state.raycaster.ray.origin.clone().add(
    state.raycaster.ray.direction.clone().multiplyScalar(distance)
  );
}

function checkOrbiterHit(event) {
  const rect = canvas.getBoundingClientRect();
  state.mousePos.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  state.mousePos.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  state.raycaster.setFromCamera(state.mousePos, camera);

  const orbiterMeshes = state.orbiters.map(o => o.mesh);
  const intersects = state.raycaster.intersectObjects(orbiterMeshes);

  if (intersects.length > 0) {
    return intersects[0].object.userData.orbiter;
  }
  return null;
}

function checkCentralMassHit(event) {
  const rect = canvas.getBoundingClientRect();
  state.mousePos.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  state.mousePos.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  state.raycaster.setFromCamera(state.mousePos, camera);

  const intersects = state.raycaster.intersectObject(centralMass);
  return intersects.length > 0;
}

// Mouse events
let lastMouseY = 0;

canvas.addEventListener('mousedown', (e) => {
  if (e.button === 0) { // Left click
    audio.init();

    // Check if clicking central mass
    if (checkCentralMassHit(e)) {
      state.isDraggingMass = true;
      lastMouseY = e.clientY;
      controls.enabled = false;
      return;
    }

    // Check if clicking an orbiter
    const orbiter = checkOrbiterHit(e);
    if (orbiter) {
      state.isDraggingOrbiter = orbiter;
      state.dragStartPos = orbiter.position.clone();
      controls.enabled = false;
      return;
    }

    // Start orbital injection (3D)
    state.isLaunchingOrbiter = true;
    state.launchStart = getWorldPosition3D(e);
    controls.enabled = false;
  }
});

canvas.addEventListener('mousemove', (e) => {
  if (state.isDraggingMass) {
    const delta = (lastMouseY - e.clientY) * 0.5;
    state.centralMass = Math.max(CONFIG.minMass, Math.min(CONFIG.maxMass, state.centralMass + delta));
    gridUniforms.centralMass.value = state.centralMass;

    // Update central mass visual - shrinks more at low gravity, min 0.35 for grabbability
    const scale = 0.35 + (state.centralMass / CONFIG.maxMass) * 1.65;
    centralMass.scale.setScalar(scale);

    audio.playMassChange(delta);
    lastMouseY = e.clientY;
  }

  if (state.isDraggingOrbiter) {
    // Drag in 3D at same distance from camera
    const pos = getWorldPositionAtDistance(e, state.dragStartPos);
    state.isDraggingOrbiter.position.copy(pos);
    state.isDraggingOrbiter.velocity.set(0, 0, 0);
    state.isDraggingOrbiter.mesh.position.copy(pos);
  }

  if (state.isLaunchingOrbiter) {
    // Update velocity indicator
    const indicator = document.getElementById('velocity-indicator');
    indicator.classList.add('active');
    indicator.style.left = e.clientX + 'px';
    indicator.style.top = e.clientY + 'px';
  }
});

canvas.addEventListener('mouseup', (e) => {
  if (state.isDraggingMass) {
    state.isDraggingMass = false;
    controls.enabled = true;
  }

  if (state.isDraggingOrbiter) {
    const pos = getWorldPositionAtDistance(e, state.dragStartPos);
    const velocity = pos.clone().sub(state.isDraggingOrbiter.position).multiplyScalar(2);
    state.isDraggingOrbiter.velocity.copy(velocity);
    state.isDraggingOrbiter = null;
    state.dragStartPos = null;
    controls.enabled = true;
    audio.playSlingshot();
  }

  if (state.isLaunchingOrbiter) {
    const endPos = getWorldPositionAtDistance(e, state.launchStart);
    const velocity = endPos.clone().sub(state.launchStart).multiplyScalar(0.5);

    if (velocity.length() > 0.5) {
      createOrbiter(state.launchStart, velocity, 0.5 + Math.random() * 1.5);
      audio.playLaunch(velocity.length());
    }

    state.isLaunchingOrbiter = false;
    state.launchStart = null;
    controls.enabled = true;

    document.getElementById('velocity-indicator').classList.remove('active');
  }
});

// Double click for ripple
canvas.addEventListener('dblclick', (e) => {
  const pos = getWorldPosition3D(e);
  triggerRipple(pos);
});

// Touch support
canvas.addEventListener('touchstart', (e) => {
  if (e.touches.length === 1) {
    const touch = e.touches[0];
    audio.init();

    if (checkCentralMassHit(touch)) {
      state.isDraggingMass = true;
      lastMouseY = touch.clientY;
      controls.enabled = false;
      e.preventDefault();
      return;
    }

    const orbiter = checkOrbiterHit(touch);
    if (orbiter) {
      state.isDraggingOrbiter = orbiter;
      state.dragStartPos = orbiter.position.clone();
      controls.enabled = false;
      e.preventDefault();
      return;
    }

    state.isLaunchingOrbiter = true;
    state.launchStart = getWorldPosition3D(touch);
    controls.enabled = false;
    e.preventDefault();
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  if (e.touches.length === 1) {
    const touch = e.touches[0];

    if (state.isDraggingMass) {
      const delta = (lastMouseY - touch.clientY) * 0.5;
      state.centralMass = Math.max(CONFIG.minMass, Math.min(CONFIG.maxMass, state.centralMass + delta));
      gridUniforms.centralMass.value = state.centralMass;
      const scale = 0.35 + (state.centralMass / CONFIG.maxMass) * 1.65;
      centralMass.scale.setScalar(scale);
      audio.playMassChange(delta);
      lastMouseY = touch.clientY;
      e.preventDefault();
    }

    if (state.isDraggingOrbiter) {
      const pos = getWorldPositionAtDistance(touch, state.dragStartPos);
      state.isDraggingOrbiter.position.copy(pos);
      state.isDraggingOrbiter.velocity.set(0, 0, 0);
      state.isDraggingOrbiter.mesh.position.copy(pos);
      e.preventDefault();
    }
  }
}, { passive: false });

canvas.addEventListener('touchend', (e) => {
  if (state.isDraggingMass) {
    state.isDraggingMass = false;
    controls.enabled = true;
  }

  if (state.isDraggingOrbiter) {
    state.isDraggingOrbiter = null;
    state.dragStartPos = null;
    controls.enabled = true;
    audio.playSlingshot();
  }

  if (state.isLaunchingOrbiter && e.changedTouches.length > 0) {
    const touch = e.changedTouches[0];
    const endPos = getWorldPositionAtDistance(touch, state.launchStart);
    const velocity = endPos.clone().sub(state.launchStart).multiplyScalar(0.5);

    if (velocity.length() > 0.5) {
      createOrbiter(state.launchStart, velocity, 0.5 + Math.random() * 1.5);
      audio.playLaunch(velocity.length());
    }

    state.isLaunchingOrbiter = false;
    state.launchStart = null;
    controls.enabled = true;
  }
});

// ============================================================================
// UI HANDLERS
// ============================================================================

// Palette switcher
document.querySelectorAll('#palette-switcher .switch-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#palette-switcher .switch-btn').forEach(b => {
      b.classList.remove('active');
      b.setAttribute('aria-checked', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-checked', 'true');

    const paletteName = btn.dataset.palette;
    setPalette(paletteName);

    // Sync mobile button label
    const mobileBtn = document.getElementById('palette-cycle');
    if (mobileBtn) {
      mobileBtn.setAttribute('aria-label', `Change color palette: ${paletteName.charAt(0).toUpperCase() + paletteName.slice(1)}`);
    }
  });
});

function setPalette(name) {
  state.currentPalette = name;
  const palette = CONFIG.palettes[name];

  document.body.setAttribute('data-palette', name);
  scene.background = new THREE.Color(palette.bg);

  gridUniforms.gridColor.value = new THREE.Color(palette.grid);

  centralMaterial.emissive = new THREE.Color(palette.accent);
  glowMaterial.uniforms.glowColor.value = new THREE.Color(palette.accent);

  pointLight.color = new THREE.Color(palette.accent);

  state.orbiters.forEach(o => o.updateColor(palette));

  // Update sky (stars and nebulae)
  setSkyForPalette(name);
}

// Grid switcher
document.querySelectorAll('#grid-switcher .switch-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#grid-switcher .switch-btn').forEach(b => {
      b.classList.remove('active');
      b.setAttribute('aria-checked', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-checked', 'true');

    const gridName = btn.dataset.grid;
    setGrid(gridName);

    // Sync mobile button label
    const mobileBtn = document.getElementById('grid-cycle');
    if (mobileBtn) {
      mobileBtn.setAttribute('aria-label', `Change grid: ${gridName.charAt(0).toUpperCase() + gridName.slice(1)}`);
    }
  });
});

// Time slider
const timeSlider = document.getElementById('time-slider');
const timeDisplay = document.getElementById('time-display');

timeSlider.addEventListener('input', () => {
  state.timeScale = parseFloat(timeSlider.value);
  timeDisplay.textContent = state.timeScale.toFixed(2) + 'x';
  // Update ARIA attributes for accessibility
  timeSlider.setAttribute('aria-valuenow', state.timeScale);
  timeSlider.setAttribute('aria-valuetext', state.timeScale.toFixed(2) + 'x speed');
});

// Sound toggle
const soundToggle = document.getElementById('sound-toggle');
soundToggle.addEventListener('click', () => {
  audio.init();
  const enabled = !state.soundEnabled;
  audio.setEnabled(enabled);

  // Update visual state
  const soundOn = soundToggle.querySelector('.sound-on');
  const soundOff = soundToggle.querySelector('.sound-off');
  soundOn.style.display = enabled ? 'inline' : 'none';
  soundOff.style.display = enabled ? 'none' : 'inline';

  // Update ARIA attributes for accessibility
  soundToggle.setAttribute('aria-pressed', enabled);
  soundOn.setAttribute('aria-hidden', !enabled);
  soundOff.setAttribute('aria-hidden', enabled);

  // Sync mobile button
  const mobileBtn = document.getElementById('sound-toggle-mobile');
  if (mobileBtn) {
    const mobileIconOn = mobileBtn.querySelector('.sound-icon-on');
    const mobileIconOff = mobileBtn.querySelector('.sound-icon-off');
    mobileIconOn.style.display = enabled ? 'block' : 'none';
    mobileIconOff.style.display = enabled ? 'none' : 'block';
    mobileBtn.setAttribute('aria-pressed', enabled);
  }
});

// Instructions toggle
const instructionsToggle = document.getElementById('instructions-toggle');
const instructionsPanel = document.getElementById('instructions-panel');
instructionsToggle.addEventListener('click', () => {
  const expanded = instructionsToggle.getAttribute('aria-expanded') === 'true';
  instructionsToggle.setAttribute('aria-expanded', !expanded);
  instructionsPanel.hidden = expanded;
});

// ============================================================================
// MOBILE CONTROLS
// ============================================================================

const palettes = ['cosmic', 'nebula', 'void'];
const grids = ['circular', 'geodesic', 'cubic'];

// Palette cycle button
const paletteCycleBtn = document.getElementById('palette-cycle');
if (paletteCycleBtn) {
  paletteCycleBtn.addEventListener('click', () => {
    audio.init();
    const currentIndex = palettes.indexOf(state.currentPalette);
    const nextIndex = (currentIndex + 1) % palettes.length;
    const nextPalette = palettes[nextIndex];

    // Update state and visuals
    setPalette(nextPalette);

    // Update aria-label
    paletteCycleBtn.setAttribute('aria-label', `Change color palette: ${nextPalette.charAt(0).toUpperCase() + nextPalette.slice(1)}`);

    // Sync desktop buttons
    document.querySelectorAll('#palette-switcher .switch-btn').forEach(btn => {
      btn.classList.remove('active');
      btn.setAttribute('aria-checked', 'false');
      if (btn.dataset.palette === nextPalette) {
        btn.classList.add('active');
        btn.setAttribute('aria-checked', 'true');
      }
    });
  });
}

// Grid cycle button
const gridCycleBtn = document.getElementById('grid-cycle');
if (gridCycleBtn) {
  gridCycleBtn.addEventListener('click', () => {
    audio.init();
    const currentIndex = grids.indexOf(state.currentGrid);
    const nextIndex = (currentIndex + 1) % grids.length;
    const nextGrid = grids[nextIndex];

    // Update grid
    setGrid(nextGrid);

    // Update aria-label
    gridCycleBtn.setAttribute('aria-label', `Change grid: ${nextGrid.charAt(0).toUpperCase() + nextGrid.slice(1)}`);

    // Sync desktop buttons
    document.querySelectorAll('#grid-switcher .switch-btn').forEach(btn => {
      btn.classList.remove('active');
      btn.setAttribute('aria-checked', 'false');
      if (btn.dataset.grid === nextGrid) {
        btn.classList.add('active');
        btn.setAttribute('aria-checked', 'true');
      }
    });
  });
}

// Mobile sound toggle
const soundToggleMobile = document.getElementById('sound-toggle-mobile');
if (soundToggleMobile) {
  soundToggleMobile.addEventListener('click', () => {
    audio.init();
    const enabled = !state.soundEnabled;
    audio.setEnabled(enabled);

    // Update mobile button
    const soundIconOn = soundToggleMobile.querySelector('.sound-icon-on');
    const soundIconOff = soundToggleMobile.querySelector('.sound-icon-off');
    soundIconOn.style.display = enabled ? 'block' : 'none';
    soundIconOff.style.display = enabled ? 'none' : 'block';
    soundToggleMobile.setAttribute('aria-pressed', enabled);

    // Sync desktop button
    const soundOn = soundToggle.querySelector('.sound-on');
    const soundOff = soundToggle.querySelector('.sound-off');
    soundOn.style.display = enabled ? 'inline' : 'none';
    soundOff.style.display = enabled ? 'none' : 'inline';
    soundToggle.setAttribute('aria-pressed', enabled);
    soundOn.setAttribute('aria-hidden', !enabled);
    soundOff.setAttribute('aria-hidden', enabled);
  });
}

// Panel toggle (show/hide full controls)
const panelToggle = document.getElementById('panel-toggle');
const controlsPanel = document.getElementById('controls');
if (panelToggle && controlsPanel) {
  panelToggle.addEventListener('click', () => {
    const isHidden = controlsPanel.getAttribute('data-mobile-hidden') === 'true';
    controlsPanel.setAttribute('data-mobile-hidden', !isHidden);
    panelToggle.setAttribute('aria-expanded', isHidden);
    panelToggle.setAttribute('aria-label', isHidden ? 'Close settings panel' : 'Open settings panel');
  });

  // Close panel when clicking outside (on mobile)
  document.addEventListener('click', (e) => {
    if (window.innerWidth <= 768) {
      const isOpen = controlsPanel.getAttribute('data-mobile-hidden') === 'false';
      if (isOpen && !controlsPanel.contains(e.target) && !panelToggle.contains(e.target)) {
        controlsPanel.setAttribute('data-mobile-hidden', 'true');
        panelToggle.setAttribute('aria-expanded', 'false');
        panelToggle.setAttribute('aria-label', 'Open settings panel');
      }
    }
  });
}

// Reset button
document.getElementById('reset-btn').addEventListener('click', () => {
  // Clear orbiters
  state.orbiters.forEach(o => o.destroy());
  state.orbiters = [];

  // Reset central mass
  state.centralMass = CONFIG.centralMass;
  gridUniforms.centralMass.value = state.centralMass;
  const resetScale = 0.35 + (CONFIG.centralMass / CONFIG.maxMass) * 1.65;
  centralMass.scale.setScalar(resetScale);

  // Reset time
  state.timeScale = 1;
  timeSlider.value = 1;
  timeDisplay.textContent = '1.00x';

  // Create new orbiters
  createInitialOrbiters();
});

// ============================================================================
// ANIMATION LOOP
// ============================================================================

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  const delta = clock.getDelta() * state.timeScale;
  const elapsed = clock.getElapsedTime();

  // Update grid uniforms
  gridUniforms.time.value = elapsed;

  // Update ripple
  if (gridUniforms.rippleActive.value > 0.5) {
    gridUniforms.rippleTime.value += delta * 2;
    if (gridUniforms.rippleTime.value > 1) {
      gridUniforms.rippleActive.value = 0;
    }
  }

  // Central mass stays at origin - only size changes, grid warping shows gravity
  centralMass.position.y = 0;

  // Update glow
  glowMaterial.uniforms.viewVector.value = camera.position;

  // Update orbiters
  const centralPos = new THREE.Vector3(0, 0, 0);
  state.orbiters = state.orbiters.filter(orbiter => {
    if (orbiter === state.isDraggingOrbiter) return true;
    return orbiter.update(delta * 60, centralPos, state.centralMass);
  });

  // Rotate star field slowly
  if (skyElements.stars) {
    skyElements.stars.rotation.y += delta * 0.01;
  }

  // Animate nebula clouds
  skyElements.nebulaClouds.forEach(cloud => {
    cloud.material.uniforms.time.value = elapsed;
  });

  controls.update();
  renderer.render(scene, camera);
}

// ============================================================================
// RESIZE HANDLER
// ============================================================================

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Hide loader and start
hideLoader();
animate();
