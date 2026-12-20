'use strict';
/*
 * Skyline Rings — an original canvas flight game.
 *
 * You fly a little prop plane over a chain of green islands. Thread the four
 * glowing rings in order, then come back down and land on runway 12 before
 * the clock runs out. Everything is drawn with plain canvas 2D: the terrain
 * is a projected height-field mesh, the aircraft is a chase-view sprite built
 * from paths, and the instrument panel is five live gauges. No assets, no
 * network, no libraries.
 *
 * Controls: arrows / WASD pitch and roll, Shift & Ctrl (or R / F) throttle,
 * mouse steers too, G toggles gear, P pauses, M mutes, Enter starts.
 * Screenshot staging: ?shot=cover|rings|final|title renders one frozen,
 * deterministic scene per mode.
 */

// ---------------------------------------------------------------- utilities
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
// Shortest signed angle from a to b, in radians.
function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
// Deterministic RNG so the islands, trees and clouds never move between runs.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Stable 2D hash -> [0,1), for terrain patchiness and tree placement.
function hash2(x, z) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function mixColor(c1, c2, t) {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}
const rgb = (c, a) => (a === undefined ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`);

// ---------------------------------------------------------------- the world
// World axes: x east, z north, y up, all in metres. Heading 0 faces +z.
const ISLANDS = [
  { x: 0, z: 700, r: 1750, h: 118 },      // main island, under the course
  { x: -1350, z: 250, r: 820, h: 86 },    // west island
  { x: 1450, z: 1550, r: 920, h: 132 },   // east island
  { x: -550, z: 2700, r: 1150, h: 168 },  // far north peaks
  { x: 950, z: -950, r: 720, h: 62 },     // south-east islet
  { x: -1150, z: -1250, r: 650, h: 54 },  // south-west islet
];
const RUNWAY = { x: 430, z: 2150, heading: rad(12), length: 700, width: 48, elev: 42 };
const RINGS = [
  { x: -210, y: 228, z: -80, r: 56 },
  { x: -20, y: 262, z: 520, r: 53 },
  { x: 150, y: 238, z: 1050, r: 50 },
  { x: 118, y: 208, z: 1560, r: 47 },
];
// Each ring faces back along the course so it reads as a circle on approach.
for (let i = 0; i < RINGS.length; i++) {
  const prev = i === 0 ? { x: -380, z: -700 } : RINGS[i - 1];
  const dx = RINGS[i].x - prev.x, dz = RINGS[i].z - prev.z;
  const len = Math.hypot(dx, dz) || 1;
  RINGS[i].nx = dx / len; RINGS[i].nz = dz / len;
}

function rawHeight(x, z) {
  let h = -22; // sea floor
  for (const isl of ISLANDS) {
    const dx = x - isl.x, dz = z - isl.z;
    const d2 = (dx * dx + dz * dz) / (isl.r * isl.r);
    if (d2 < 4) h += isl.h * Math.exp(-d2 * 1.55);
  }
  // Rolling detail, stronger inland so coasts stay smooth.
  const detail =
    Math.sin(x * 0.0041 + 1.7) * Math.cos(z * 0.0034 - 0.6) * 17 +
    Math.sin(x * 0.011 - z * 0.007) * 6 +
    Math.cos(z * 0.017 + x * 0.005) * 3.5;
  if (h > 0) h += detail * clamp(h / 70, 0, 1);
  return h;
}
// Distance from a point to the runway centre-line segment, plus along-track t.
function runwayLocal(x, z) {
  const fx = Math.sin(RUNWAY.heading), fz = Math.cos(RUNWAY.heading);
  const rx = fz, rz = -fx;
  const dx = x - RUNWAY.x, dz = z - RUNWAY.z;
  return { along: dx * fx + dz * fz, across: dx * rx + dz * rz };
}
function terrainHeight(x, z) {
  let h = rawHeight(x, z);
  // Flatten a shelf for the airfield so the runway sits on level ground.
  const loc = runwayLocal(x, z);
  const over = Math.max(Math.abs(loc.along) - RUNWAY.length / 2, Math.abs(loc.across) - RUNWAY.width / 2, 0);
  if (over < 170) {
    const t = clamp(over / 170, 0, 1);
    h = lerp(RUNWAY.elev, h, t * t * (3 - 2 * t));
  }
  return h;
}

// Scenery, placed once with the seeded RNG.
const rng = mulberry32(20261220);
const TREES = [];
for (let i = 0; i < 2600 && TREES.length < 850; i++) {
  const x = (rng() - 0.5) * 5200, z = rng() * 5200 - 1800;
  const h = terrainHeight(x, z);
  if (h < 5 || h > 105) continue;
  const loc = runwayLocal(x, z);
  if (Math.abs(loc.along) < 480 && Math.abs(loc.across) < 120) continue;
  TREES.push({ x, z, y: h, s: 0.75 + rng() * 0.9, tone: rng() });
}
const CLOUDS = [];
for (let i = 0; i < 64; i++) {
  CLOUDS.push({
    x: (rng() - 0.5) * 7600,
    y: 470 + rng() * 260,
    z: rng() * 7600 - 2400,
    s: 70 + rng() * 140,
    puffs: 4 + Math.floor(rng() * 4),
    seed: rng() * 100,
  });
}
const BUILDINGS = [];
{
  // A little airfield village beside the runway: hangars, houses, a tower.
  const fx = Math.sin(RUNWAY.heading), fz = Math.cos(RUNWAY.heading);
  const rx = fz, rz = -fx;
  const spots = [
    [-260, 95, 46, 20, 15], [-170, 105, 38, 18, 13], [-70, 95, 30, 16, 11],
    [40, 110, 34, 18, 12], [150, 100, 28, 15, 10], [250, 115, 40, 19, 14],
    [-210, -105, 26, 14, 9], [-40, -115, 30, 15, 10], [120, -105, 24, 13, 9],
    [300, -95, 34, 16, 11],
  ];
  for (const [along, across, w, d, h] of spots) {
    const x = RUNWAY.x + fx * along + rx * across;
    const z = RUNWAY.z + fz * along + rz * across;
    BUILDINGS.push({ x, z, y: terrainHeight(x, z), w, d, h, tone: rng() });
  }
  const tx = RUNWAY.x + fx * -110 + rx * 150, tz = RUNWAY.z + fz * -110 + rz * 150;
  BUILDINGS.push({ x: tx, z: tz, y: terrainHeight(tx, tz), w: 13, d: 13, h: 44, tower: true, tone: 0.5 });
}

// ---------------------------------------------------------------- game state
const canvas = document.getElementById('sky');
const ctx = canvas.getContext('2d');
let W = 1280, H = 480, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize);
resize();

const START = { x: -380, y: 222, z: -700, heading: rad(17) };
const TIME_LIMIT = 150;
const state = {
  mode: 'title', // title | playing | paused | ended
  outcome: '',   // landed | crashed | time
  x: START.x, y: START.y, z: START.z,
  heading: START.heading, pitch: 0, roll: 0,
  speed: 62, throttle: 0.62, vy: 0,
  gear: false, score: 0, ringsDone: 0, timeLeft: TIME_LIMIT,
  message: '', messageUntil: 0, shake: 0, stall: false,
  t: 0, frozen: false, best: 0,
};
try { state.best = Number(localStorage.getItem('skyline-rings-best') || 0) || 0; } catch (e) { /* private mode */ }

function resetFlight() {
  state.x = START.x; state.y = START.y; state.z = START.z;
  state.heading = START.heading; state.pitch = 0; state.roll = 0;
  state.speed = 62; state.throttle = 0.62; state.vy = 0;
  state.gear = false; state.score = 0; state.ringsDone = 0;
  state.timeLeft = TIME_LIMIT; state.message = ''; state.outcome = '';
  particles.length = 0; trail.length = 0;
}
function banner(text, seconds) {
  state.message = text;
  state.messageUntil = state.t + (seconds || 2.4);
}

// ---------------------------------------------------------------- input
const keys = {};
let mouseSteer = null; // {pitch, roll} in [-1,1] while the mouse is fresh
let mouseAt = -10;
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if ((k === 'enter' || k === ' ') && (state.mode === 'title' || state.mode === 'ended')) startGame();
  else if (k === 'p' && (state.mode === 'playing' || state.mode === 'paused')) {
    state.mode = state.mode === 'playing' ? 'paused' : 'playing';
  } else if (k === 'g' && state.mode === 'playing') {
    state.gear = !state.gear;
    banner(state.gear ? 'GEAR DOWN' : 'GEAR UP', 1.4);
  } else if (k === 'm') toggleMute();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointermove', (e) => {
  mouseSteer = {
    roll: clamp((e.clientX / W - 0.5) * 2.4, -1, 1),
    pitch: clamp((0.5 - e.clientY / H) * 2.2, -1, 1),
  };
  mouseAt = state.t;
});
canvas.addEventListener('pointerdown', () => {
  ensureAudio();
  if (state.mode === 'title' || state.mode === 'ended') startGame();
});
function startGame() {
  ensureAudio();
  resetFlight();
  state.mode = 'playing';
  banner('FLY THROUGH RING 1', 2.6);
}

// ---------------------------------------------------------------- audio
// Tiny WebAudio synth: engine hum that follows the throttle, ring chimes.
let audio = null, muted = false;
function ensureAudio() {
  if (audio || state.frozen) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const osc = ac.createOscillator(); osc.type = 'sawtooth';
    const sub = ac.createOscillator(); sub.type = 'triangle';
    const filter = ac.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420;
    const gain = ac.createGain(); gain.gain.value = 0;
    osc.connect(filter); sub.connect(filter); filter.connect(gain); gain.connect(ac.destination);
    osc.start(); sub.start();
    audio = { ac, osc, sub, filter, gain };
  } catch (e) { audio = null; }
}
function toggleMute() {
  muted = !muted;
  if (audio) audio.gain.gain.value = 0;
  banner(muted ? 'SOUND OFF' : 'SOUND ON', 1.2);
}
function chime(notes, step) {
  if (!audio || muted) return;
  const { ac } = audio;
  notes.forEach((freq, i) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    const t0 = ac.currentTime + i * (step || 0.11);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
    o.connect(g); g.connect(ac.destination);
    o.start(t0); o.stop(t0 + 0.55);
  });
}
function updateAudio() {
  if (!audio) return;
  const on = !muted && (state.mode === 'playing' || state.mode === 'title');
  const rpm = 55 + state.throttle * 95 + state.speed * 0.25;
  audio.osc.frequency.value = rpm;
  audio.sub.frequency.value = rpm / 2;
  audio.filter.frequency.value = 300 + state.throttle * 700;
  audio.gain.gain.value = on ? 0.028 + state.throttle * 0.03 : 0;
}

// ---------------------------------------------------------------- particles
const particles = []; // world-space bursts {x,y,z,vx,vy,vz,life,max,color,size}
const trail = [];     // exhaust puffs in screen space {x,y,r,life}
function burst(x, y, z, color) {
  for (let i = 0; i < 42; i++) {
    const a = Math.random() * TAU, b = (Math.random() - 0.5) * 2;
    const sp = 14 + Math.random() * 30;
    particles.push({
      x, y, z,
      vx: Math.cos(a) * sp, vy: b * sp * 0.7, vz: Math.sin(a) * sp,
      life: 0, max: 0.9 + Math.random() * 0.7, color, size: 2 + Math.random() * 3,
    });
  }
}

// ---------------------------------------------------------------- physics
function update(dt) {
  state.t += dt;
  if (state.mode === 'title') {
    // Gentle scenic cruise behind the title card.
    state.heading = START.heading + Math.sin(state.t * 0.11) * 0.16;
    state.roll = Math.cos(state.t * 0.11) * 0.14;
    state.pitch = Math.sin(state.t * 0.23) * 0.03;
    state.x += Math.sin(state.heading) * state.speed * dt;
    state.z += Math.cos(state.heading) * state.speed * dt;
    state.y = START.y + Math.sin(state.t * 0.31) * 9;
    if (state.z > 900) { state.x = START.x; state.z = START.z; }
    updateParticles(dt);
    return;
  }
  if (state.mode !== 'playing') return;

  // --- controls
  let pitchIn = 0, rollIn = 0;
  if (keys['arrowup'] || keys['w']) pitchIn -= 1;   // push: nose down
  if (keys['arrowdown'] || keys['s']) pitchIn += 1; // pull: nose up
  if (keys['arrowleft'] || keys['a']) rollIn -= 1;
  if (keys['arrowright'] || keys['d']) rollIn += 1;
  if (rollIn === 0 && pitchIn === 0 && mouseSteer && state.t - mouseAt < 2.5) {
    rollIn = mouseSteer.roll;
    pitchIn = mouseSteer.pitch;
  }
  if (keys['shift'] || keys['r'] || keys['+'] || keys['=']) state.throttle = clamp(state.throttle + dt * 0.55, 0, 1);
  if (keys['control'] || keys['f'] || keys['-']) state.throttle = clamp(state.throttle - dt * 0.55, 0, 1);

  // --- flight model (arcade, but the numbers behave)
  const targetRoll = rollIn * rad(56);
  state.roll += (targetRoll - state.roll) * Math.min(1, dt * 3.4);
  state.heading += Math.tan(state.roll) * (9.81 / Math.max(state.speed, 24)) * dt * 1.55;
  const targetPitch = pitchIn * rad(21) + (state.throttle - 0.55) * rad(4);
  state.pitch += (targetPitch - state.pitch) * Math.min(1, dt * 2.6);

  const targetSpeed = 26 + state.throttle * 82 - Math.sin(state.pitch) * 46 - (state.gear ? 7 : 0);
  state.speed += (clamp(targetSpeed, 17, 118) - state.speed) * Math.min(1, dt * 0.55);
  state.stall = state.speed < 36;
  state.shake = state.stall ? Math.min(1, state.shake + dt * 3) : Math.max(0, state.shake - dt * 3);

  const prevX = state.x, prevY = state.y, prevZ = state.z;
  state.vy = Math.sin(state.pitch) * state.speed - (state.stall ? (36 - state.speed) * 0.55 : 0);
  const groundSpeed = Math.cos(state.pitch) * state.speed;
  state.x += Math.sin(state.heading) * groundSpeed * dt;
  state.z += Math.cos(state.heading) * groundSpeed * dt;
  state.y = clamp(state.y + state.vy * dt, 2, 880);

  // Soft world edge: nudge the nose back toward the islands.
  const distHome = Math.hypot(state.x, state.z - 800);
  if (distHome > 3400) {
    const home = Math.atan2(-state.x, 800 - state.z);
    state.heading += angleDelta(state.heading, home) * dt * 0.35;
    banner('TURN BACK — OPEN SEA', 1.2);
  }

  // --- rings
  const ring = RINGS[state.ringsDone];
  if (ring) {
    const before = (prevX - ring.x) * ring.nx + (prevZ - ring.z) * ring.nz;
    const after = (state.x - ring.x) * ring.nx + (state.z - ring.z) * ring.nz;
    if (before < 0 && after >= 0) {
      const radial = Math.hypot(state.x - ring.x, state.y - ring.y, state.z - ring.z);
      if (radial <= ring.r) {
        state.ringsDone++;
        state.score += 500;
        burst(ring.x, ring.y, ring.z, '#ffd34d');
        chime([880, 1318], 0.1);
        banner(state.ringsDone >= RINGS.length
          ? 'ALL RINGS CLEAR — LAND ON RUNWAY 12'
          : `RING ${state.ringsDone} CLEAR  +500`, 2.8);
      } else if (radial <= ring.r * 1.9) {
        banner('SO CLOSE — CIRCLE BACK THROUGH THE RING', 2.2);
      }
    }
  }

  // --- ground contact: landing, or the other thing
  const ground = terrainHeight(state.x, state.z);
  if (state.y <= ground + 2.2) {
    const loc = runwayLocal(state.x, state.z);
    const onRunway = Math.abs(loc.along) <= RUNWAY.length / 2 && Math.abs(loc.across) <= RUNWAY.width / 2;
    const aligned = Math.abs(angleDelta(state.heading, RUNWAY.heading)) < rad(28) ||
      Math.abs(angleDelta(state.heading, RUNWAY.heading + Math.PI)) < rad(28);
    if (onRunway && aligned && state.speed < 64 && state.vy > -10 && Math.abs(state.roll) < rad(18)) {
      const smoothness = Math.round(clamp(300 - Math.abs(state.vy) * 34 - Math.abs(loc.across) * 3, 60, 300));
      const timeBonus = Math.round(state.timeLeft) * 5;
      state.score += 600 + smoothness + timeBonus;
      endFlight('landed', `TOUCHDOWN!  +${600 + smoothness + timeBonus}`);
      chime([659, 880, 1046, 1318], 0.13);
    } else if (onRunway && !state.gear) {
      endFlight('crashed', 'BELLY LANDING — GEAR WAS UP (G)');
    } else {
      endFlight('crashed', ground < 1 ? 'DITCHED IN THE SEA' : 'CRASHED INTO THE ISLAND');
    }
    burst(state.x, state.y + 4, state.z, state.outcome === 'landed' ? '#7dffb0' : '#ff8a5c');
  }

  // --- clock
  state.timeLeft -= dt;
  if (state.timeLeft <= 0 && state.mode === 'playing') {
    state.timeLeft = 0;
    endFlight('time', 'OUT OF TIME');
  }
  updateParticles(dt);
  updateAudio();
}
function endFlight(outcome, text) {
  state.mode = 'ended';
  state.outcome = outcome;
  state.message = text;
  state.messageUntil = state.t + 999;
  if (state.score > state.best) {
    state.best = state.score;
    try { localStorage.setItem('skyline-rings-best', String(state.best)); } catch (e) { /* ignore */ }
  }
  if (audio) audio.gain.gain.value = 0;
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life += dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy -= 9 * dt;
    if (p.life > p.max) particles.splice(i, 1);
  }
  for (let i = trail.length - 1; i >= 0; i--) {
    trail[i].life += dt;
    trail[i].y += 26 * dt;
    trail[i].r += 15 * dt;
    if (trail[i].life > 0.85) trail.splice(i, 1);
  }
  if (state.mode === 'playing' && Math.random() < 0.75) {
    trail.push({ x: W / 2 + (Math.random() - 0.5) * 14, y: H * 0.655, r: 3.5, life: 0 });
  }
}

// ---------------------------------------------------------------- projection
// Camera sits behind and above the aircraft; world points are rotated into
// camera space, perspective-divided, then rolled with the aircraft's bank.
let cam = { x: 0, y: 0, z: 0, fx: 0, fz: 1, rx: 1, rz: 0, f: 600, horizon: 220 };
function setupCamera() {
  const fx = Math.sin(state.heading), fz = Math.cos(state.heading);
  cam = {
    x: state.x - fx * 40,
    y: state.y + 14,
    z: state.z - fz * 40,
    fx, fz, rx: fz, rz: -fx,
    f: H * 1.18,
    horizon: H * 0.455 + Math.tan(state.pitch) * H * 1.02,
  };
}
function project(x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cz = dx * cam.fx + dz * cam.fz;
  if (cz < 4) return null;
  const cx = dx * cam.rx + dz * cam.rz;
  let sx = W / 2 + (cx / cz) * cam.f;
  let sy = cam.horizon - (dy / cz) * cam.f;
  // Roll the whole world opposite the bank, around the view centre.
  const a = -state.roll * 0.92;
  const ox = sx - W / 2, oy = sy - H * 0.46;
  const cos = Math.cos(a), sin = Math.sin(a);
  sx = W / 2 + ox * cos - oy * sin;
  sy = H * 0.46 + ox * sin + oy * cos;
  return { x: sx, y: sy, z: cz, scale: cam.f / cz };
}

// ---------------------------------------------------------------- sky & sea
function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#1c5fa8');
  g.addColorStop(0.34, '#4a97d6');
  g.addColorStop(0.52, '#a8d4f0');
  g.addColorStop(0.60, '#dceef8');
  g.addColorStop(0.64, '#bfe0ee');
  g.addColorStop(1, '#2e7fb8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Sun with a warm halo, fixed in the north-east sky.
  const sun = project(state.x + 2600, state.y + 1500, state.z + 5200);
  if (sun) {
    const halo = ctx.createRadialGradient(sun.x, sun.y, 4, sun.x, sun.y, 190);
    halo.addColorStop(0, 'rgba(255,244,196,0.95)');
    halo.addColorStop(0.18, 'rgba(255,226,150,0.55)');
    halo.addColorStop(1, 'rgba(255,226,150,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(sun.x - 200, sun.y - 200, 400, 400);
    ctx.fillStyle = '#fff7d6';
    ctx.beginPath(); ctx.arc(sun.x, sun.y, 26, 0, TAU); ctx.fill();
  }

  // Distant mountain silhouettes on the horizon for depth.
  ctx.fillStyle = 'rgba(110,152,196,0.38)';
  ctx.beginPath();
  const baseY = cam.horizon + 6;
  ctx.moveTo(-40, baseY);
  for (let i = 0; i <= 24; i++) {
    const px = -40 + (W + 80) * (i / 24);
    const peak = 14 + hash2(i * 7, 31) * 44 + Math.sin(i * 1.3 + state.heading * 3) * 8;
    ctx.lineTo(px, baseY - peak);
  }
  ctx.lineTo(W + 40, baseY);
  ctx.closePath(); ctx.fill();
}

function terrainColor(h, x, z, dist) {
  const patch = hash2(Math.floor(x / 95), Math.floor(z / 95));
  let c;
  if (h < 0.6) {
    // Sea: deep blue to turquoise shallows, with a sparkle checker.
    const shallow = clamp((h + 22) / 23, 0, 1);
    c = mixColor([14, 76, 132], [36, 142, 182], shallow);
    if (patch > 0.86) c = mixColor(c, [170, 222, 240], 0.28);
  } else if (h < 5) c = mixColor([238, 220, 168], [218, 196, 132], patch);          // sand
  else if (h < 44) c = mixColor([104, 184, 88], [74, 154, 68], patch);             // meadow
  else if (h < 86) c = patch > 0.42 ? mixColor([54, 134, 64], [38, 108, 54], patch) // forest
                                    : mixColor([116, 178, 80], [88, 156, 66], patch);
  else if (h < 112) c = mixColor([128, 132, 96], [102, 108, 80], patch);           // scrub
  else if (h < 136) c = mixColor([146, 138, 130], [116, 110, 104], patch);         // bare rock
  else c = mixColor([240, 246, 252], [208, 224, 238], patch);                      // snow caps
  // Aerial perspective: fade toward the horizon haze with distance.
  const fog = clamp((dist - 500) / 3400, 0, 0.72);
  return rgb(mixColor(c, [196, 222, 240], fog));
}

function drawTerrain() {
  // Height-field mesh in camera space: exponential rows, widening columns.
  const rows = [];
  let d = 24;
  while (d < 4600) { rows.push(d); d *= 1.132; }
  const COLS = 64;
  const grid = rows.map((dist) => {
    const halfW = dist * 1.45 + 70;
    const pts = [];
    for (let j = 0; j <= COLS; j++) {
      const lat = -halfW + (2 * halfW * j) / COLS;
      const wx = cam.x + cam.fx * dist + cam.rx * lat;
      const wz = cam.z + cam.fz * dist + cam.rz * lat;
      const wy = terrainHeight(wx, wz);
      pts.push({ p: project(wx, wy, wz), h: wy, wx, wz });
    }
    return pts;
  });
  // Painter's algorithm, far rows first.
  for (let i = grid.length - 2; i >= 0; i--) {
    const far = grid[i + 1], near = grid[i];
    for (let j = 0; j < COLS; j++) {
      const a = near[j], b = near[j + 1], c = far[j + 1], e = far[j];
      if (!a.p || !b.p || !c.p || !e.p) continue;
      const hAvg = (a.h + b.h + c.h + e.h) / 4;
      ctx.fillStyle = terrainColor(hAvg, (a.wx + c.wx) / 2, (a.wz + c.wz) / 2, rows[i]);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(a.p.x, a.p.y); ctx.lineTo(b.p.x, b.p.y);
      ctx.lineTo(c.p.x, c.p.y); ctx.lineTo(e.p.x, e.p.y);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }
}

function drawClouds() {
  const sorted = CLOUDS
    .map((c) => ({ c, p: project(c.x, c.y, c.z) }))
    .filter((o) => o.p && o.p.z < 6500)
    .sort((a, b) => b.p.z - a.p.z);
  for (const { c, p } of sorted) {
    const s = c.s * p.scale;
    if (s < 6 || p.y > cam.horizon + 26) continue;
    const alpha = clamp(1.05 - p.z / 5600, 0.22, 0.85);
    for (let i = 0; i < c.puffs; i++) {
      const ox = (hash2(c.seed, i * 3) - 0.5) * s * 1.5;
      const oy = (hash2(c.seed, i * 7) - 0.5) * s * 0.34;
      const r = s * (0.34 + hash2(c.seed, i * 11) * 0.3);
      const g = ctx.createRadialGradient(p.x + ox, p.y + oy - r * 0.3, r * 0.1, p.x + ox, p.y + oy, r * 1.4);
      g.addColorStop(0, `rgba(255,255,255,${alpha})`);
      g.addColorStop(0.75, `rgba(244,249,255,${alpha * 0.75})`);
      g.addColorStop(1, 'rgba(240,248,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(p.x + ox, p.y + oy, r * 1.35, r * 0.62, 0, 0, TAU);
      ctx.fill();
    }
  }
}

function drawTreesAndBuildings() {
  const items = [];
  for (const t of TREES) {
    const p = project(t.x, t.y, t.z);
    if (p && p.z < 1900) items.push({ kind: 'tree', o: t, p });
  }
  for (const b of BUILDINGS) {
    const p = project(b.x, b.y, b.z);
    if (p && p.z < 3200) items.push({ kind: 'building', o: b, p });
  }
  items.sort((a, b) => b.p.z - a.p.z);
  for (const { kind, o, p } of items) {
    if (kind === 'tree') {
      const hgt = 17 * o.s * p.scale;
      if (hgt < 2.5) continue;
      const wdt = hgt * 0.42;
      ctx.fillStyle = 'rgba(90,62,38,0.9)';
      ctx.fillRect(p.x - wdt * 0.07, p.y - hgt * 0.22, wdt * 0.14, hgt * 0.22);
      const greens = ['#2e7d46', '#359152', '#26703c', '#3f9e57'];
      ctx.fillStyle = greens[Math.floor(o.tone * greens.length)];
      for (let tier = 0; tier < 3; tier++) {
        const ty = p.y - hgt * (0.18 + tier * 0.27);
        const tw = wdt * (1 - tier * 0.26);
        ctx.beginPath();
        ctx.moveTo(p.x - tw / 2, ty);
        ctx.lineTo(p.x + tw / 2, ty);
        ctx.lineTo(p.x, ty - hgt * 0.42);
        ctx.closePath(); ctx.fill();
      }
    } else {
      drawBuilding(o, p);
    }
  }
}
function drawBuilding(b, p) {
  const w = b.w * p.scale, h = b.h * p.scale, d = b.d * p.scale * 0.55;
  if (w < 3) return;
  const wall = b.tower ? '#e8e2d4' : ['#f0e6d2', '#e3d3b8', '#d9e2e8', '#ecd9c4'][Math.floor(b.tone * 4)];
  const roof = b.tower ? '#3a6ea8' : ['#b5523c', '#8a4a3a', '#5d7d96', '#a85f3c'][Math.floor(b.tone * 4)];
  // Side wall, front wall, then the pitched roof.
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(p.x + w / 2, p.y - h, d, h);
  ctx.fillStyle = wall;
  ctx.fillRect(p.x - w / 2, p.y - h, w, h);
  ctx.fillStyle = roof;
  ctx.beginPath();
  ctx.moveTo(p.x - w / 2 - 2, p.y - h);
  ctx.lineTo(p.x + w / 2 + 2, p.y - h);
  ctx.lineTo(p.x + w / 2 + d, p.y - h - h * 0.34);
  ctx.lineTo(p.x - w / 2 + d, p.y - h - h * 0.34);
  ctx.closePath(); ctx.fill();
  if (b.tower) {
    // Glazed cab with a lit beacon.
    ctx.fillStyle = '#bfe6ff';
    ctx.fillRect(p.x - w * 0.62, p.y - h - h * 0.3, w * 1.24, h * 0.3);
    ctx.fillStyle = Math.sin(state.t * 4) > 0 ? '#ffdf6b' : '#c9a83c';
    ctx.beginPath(); ctx.arc(p.x, p.y - h - h * 0.42, Math.max(2, w * 0.12), 0, TAU); ctx.fill();
  } else if (w > 14) {
    ctx.fillStyle = 'rgba(70,110,140,0.85)';
    const cols = Math.max(2, Math.floor(w / 16));
    for (let i = 0; i < cols; i++) {
      ctx.fillRect(p.x - w / 2 + 4 + i * (w - 8) / cols, p.y - h * 0.72, Math.max(2, w / cols - 6), h * 0.3);
    }
  }
}

// ---------------------------------------------------------------- runway
function runwayPoint(along, across, up) {
  const fx = Math.sin(RUNWAY.heading), fz = Math.cos(RUNWAY.heading);
  const rx = fz, rz = -fx;
  return project(
    RUNWAY.x + fx * along + rx * across,
    RUNWAY.elev + (up || 0),
    RUNWAY.z + fz * along + rz * across,
  );
}
function poly(points, fill) {
  if (points.some((p) => !p)) return false;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath(); ctx.fill();
  return true;
}
function drawRunway() {
  const L = RUNWAY.length / 2, Wd = RUNWAY.width / 2;
  // Apron of pale concrete, then the asphalt strip.
  poly([runwayPoint(-L - 26, -Wd - 16), runwayPoint(-L - 26, Wd + 16),
        runwayPoint(L + 26, Wd + 16), runwayPoint(L + 26, -Wd - 16)], '#b9bfae');
  poly([runwayPoint(-L, -Wd), runwayPoint(-L, Wd), runwayPoint(L, Wd), runwayPoint(L, -Wd)], '#33383f');
  // Threshold piano keys at both ends.
  for (const end of [-1, 1]) {
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const a0 = end * (L - 34), a1 = end * (L - 6);
      poly([runwayPoint(a0, i * 6 - 2), runwayPoint(a0, i * 6 + 2),
            runwayPoint(a1, i * 6 + 2), runwayPoint(a1, i * 6 - 2)], '#f4f6f2');
    }
  }
  // Centre-line dashes.
  for (let a = -L + 60; a < L - 50; a += 64) {
    poly([runwayPoint(a, -1.1), runwayPoint(a, 1.1),
          runwayPoint(a + 34, 1.1), runwayPoint(a + 34, -1.1)], '#f7f9f4');
  }
  // Edge lines and glowing edge lights.
  for (const side of [-1, 1]) {
    poly([runwayPoint(-L, side * (Wd - 1.6)), runwayPoint(-L, side * Wd),
          runwayPoint(L, side * Wd), runwayPoint(L, side * (Wd - 1.6))], '#e8ecdf');
    for (let a = -L; a <= L; a += 58) {
      const p = runwayPoint(a, side * (Wd + 3), 1.2);
      if (!p) continue;
      const r = clamp(2.6 * p.scale, 1.2, 6);
      ctx.fillStyle = 'rgba(255,214,110,0.35)';
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.4, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
    }
  }
  // PAPI lights beside the near threshold: two red, two white on glide path.
  for (let i = 0; i < 4; i++) {
    const p = runwayPoint(-L + 90, -Wd - 12 - i * 7, 1.6);
    if (!p) continue;
    ctx.fillStyle = i < 2 ? '#ff5348' : '#ffffff';
    ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(p.x, p.y, clamp(3 * p.scale, 1.6, 6), 0, TAU); ctx.fill();
    ctx.shadowBlur = 0;
  }
  // Runway designator, painted big near the threshold.
  const num = runwayPoint(-L + 74, 0);
  if (num && num.z < 1500) {
    ctx.save();
    ctx.translate(num.x, num.y);
    ctx.scale(1, 0.42);
    ctx.fillStyle = 'rgba(248,250,246,0.92)';
    ctx.font = `700 ${clamp(44 * num.scale, 8, 64)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('12', 0, 0);
    ctx.restore();
  }
  // Windsack on a pole, fluttering.
  const poleBase = runwayPoint(-L + 150, Wd + 42);
  const poleTop = runwayPoint(-L + 150, Wd + 42, 17);
  if (poleBase && poleTop) {
    ctx.strokeStyle = '#dfe6ea'; ctx.lineWidth = Math.max(1, 1.6 * poleBase.scale);
    ctx.beginPath(); ctx.moveTo(poleBase.x, poleBase.y); ctx.lineTo(poleTop.x, poleTop.y); ctx.stroke();
    const flap = Math.sin(state.t * 6) * 3 * poleTop.scale;
    const len = 20 * poleTop.scale;
    ctx.fillStyle = '#ff7a2f';
    ctx.beginPath();
    ctx.moveTo(poleTop.x, poleTop.y);
    ctx.lineTo(poleTop.x + len, poleTop.y + 3 * poleTop.scale + flap);
    ctx.lineTo(poleTop.x + len, poleTop.y + 8 * poleTop.scale + flap);
    ctx.lineTo(poleTop.x, poleTop.y + 6 * poleTop.scale);
    ctx.closePath(); ctx.fill();
  }
}

// ---------------------------------------------------------------- rings
function drawRings() {
  const order = RINGS.map((r, i) => ({ r, i, p: project(r.x, r.y, r.z) }))
    .filter((o) => o.p)
    .sort((a, b) => b.p.z - a.p.z);
  for (const { r, i, p } of order) {
    const done = i < state.ringsDone;
    const next = i === state.ringsDone;
    const radius = r.r * p.scale;
    if (radius < 3) continue;
    // Squash the circle by how edge-on the ring is to the camera.
    const facing = Math.abs(cam.fx * r.nx + cam.fz * r.nz);
    const squash = clamp(facing, 0.16, 1);
    const tilt = Math.atan2(cam.rx * r.nx + cam.rz * r.nz, facing + 0.001) * 0.5;

    if (next) {
      // Beacon column so the target ring is findable from anywhere.
      const groundY = terrainHeight(r.x, r.z);
      const foot = project(r.x, groundY, r.z);
      if (foot) {
        const grad = ctx.createLinearGradient(0, p.y, 0, foot.y);
        grad.addColorStop(0, 'rgba(255,211,77,0.34)');
        grad.addColorStop(1, 'rgba(255,211,77,0)');
        ctx.fillStyle = grad;
        const bw = Math.max(3, radius * 0.16);
        ctx.fillRect(p.x - bw / 2, p.y, bw, foot.y - p.y);
      }
    }
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(tilt - state.roll * 0.92);
    ctx.scale(squash, 1);
    const pulse = next ? 1 + Math.sin(state.t * 4.2) * 0.045 : 1;
    const R = radius * pulse;
    // Halo, torus body, bright rim.
    ctx.strokeStyle = done ? 'rgba(110,255,160,0.20)' : next ? 'rgba(255,190,60,0.38)' : 'rgba(120,220,255,0.22)';
    ctx.lineWidth = Math.max(3, R * 0.30);
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.stroke();
    const bodyGrad = ctx.createLinearGradient(-R, -R, R, R);
    if (done) { bodyGrad.addColorStop(0, '#57d98a'); bodyGrad.addColorStop(1, '#2c9e5f'); }
    else if (next) { bodyGrad.addColorStop(0, '#ffe08a'); bodyGrad.addColorStop(0.5, '#ffb52e'); bodyGrad.addColorStop(1, '#f08a1d'); }
    else { bodyGrad.addColorStop(0, '#9fe8ff'); bodyGrad.addColorStop(1, '#3aa7d6'); }
    ctx.strokeStyle = bodyGrad;
    ctx.lineWidth = Math.max(2, R * 0.15);
    ctx.shadowColor = next ? '#ffb52e' : done ? '#57d98a' : '#3aa7d6';
    ctx.shadowBlur = next ? 26 : 12;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1, R * 0.035);
    ctx.beginPath(); ctx.arc(0, 0, R * 1.055, 0, TAU); ctx.stroke();
    // Chasing lights around the rim.
    const bulbs = 14;
    for (let b = 0; b < bulbs; b++) {
      const a = (b / bulbs) * TAU + state.t * (next ? 1.6 : 0.5);
      const lit = Math.sin(a * 3 - state.t * 6) > 0;
      ctx.fillStyle = done ? '#c9ffd9' : lit ? '#fff6cf' : 'rgba(255,240,200,0.45)';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * R, Math.sin(a) * R, Math.max(1.2, R * 0.045), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Label: ring number, or a tick once cleared.
    ctx.fillStyle = done ? '#8ff5b4' : next ? '#ffe08a' : 'rgba(210,240,255,0.9)';
    ctx.font = `700 ${clamp(radius * 0.34, 11, 30)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,30,60,0.65)'; ctx.shadowBlur = 6;
    ctx.fillText(done ? '✓' : String(i + 1), p.x, p.y - radius - 14);
    ctx.shadowBlur = 0;
  }
}

function drawParticles() {
  for (const p of particles) {
    const s = project(p.x, p.y, p.z);
    if (!s) continue;
    ctx.globalAlpha = clamp(1 - p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(s.x, s.y, Math.max(1, p.size * s.scale * 2), 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Exhaust trail behind the aircraft.
  for (const t of trail) {
    ctx.fillStyle = `rgba(255,255,255,${0.20 * (1 - t.life / 0.85)})`;
    ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, TAU); ctx.fill();
  }
}

// ---------------------------------------------------------------- aircraft
// Chase view, drawn from paths: swept wing, teardrop fuselage, glass canopy,
// tail feathers, blurred propeller disc and lit navigation lights.
function drawAircraft() {
  const s = H / 480;
  const shakeX = state.shake ? (Math.random() - 0.5) * 7 * state.shake : 0;
  const shakeY = state.shake ? (Math.random() - 0.5) * 5 * state.shake : 0;
  const bob = state.frozen ? 0 : Math.sin(state.t * 2.1) * 2.2 * s;
  ctx.save();
  ctx.translate(W / 2 + shakeX, H * 0.615 + bob + shakeY - state.pitch * 46 * s);
  ctx.rotate(state.roll * 0.88);
  ctx.scale(s, s);

  // Soft shadow blob is skipped in the air; instead a glow under the wings
  // from the landing light when the gear is down.
  if (state.gear) {
    const glow = ctx.createRadialGradient(0, 6, 4, 0, 6, 150);
    glow.addColorStop(0, 'rgba(255,240,190,0.35)');
    glow.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-160, -70, 320, 170);
  }

  const wingY = 16;
  const aileron = clamp(state.roll * 26, -14, 14);
  // Main wing: red tips, white centre, swept leading edge.
  const wing = (side) => {
    const tipX = side * 196, rootX = side * 20;
    const grad = ctx.createLinearGradient(rootX, wingY - 14, tipX, wingY + 16);
    grad.addColorStop(0, '#f4f7fa');
    grad.addColorStop(0.72, '#e8eef4');
    grad.addColorStop(0.74, '#d63b2f');
    grad.addColorStop(1, '#b02a20');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(rootX, wingY - 17);
    ctx.lineTo(tipX, wingY - 2 + aileron * side * -0.35);
    ctx.quadraticCurveTo(tipX + side * 10, wingY + 6, tipX - side * 4, wingY + 15 + aileron * side * -0.35);
    ctx.lineTo(rootX, wingY + 21);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(30,50,80,0.35)'; ctx.lineWidth = 1.4; ctx.stroke();
    // Aileron hinge line and a panel stripe.
    ctx.strokeStyle = 'rgba(30,50,80,0.4)'; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(side * 118, wingY + 2);
    ctx.lineTo(side * 192, wingY + 8 + aileron * side * -0.35);
    ctx.stroke();
    ctx.fillStyle = '#1d4e79';
    ctx.fillRect(Math.min(side * 128, side * 146), wingY - 4, 18, 15);
  };
  wing(-1); wing(1);

  // Landing gear: struts and wheels under each wing plus a nose wheel.
  if (state.gear) {
    ctx.strokeStyle = '#39424c'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(side * 74, wingY + 14); ctx.lineTo(side * 82, wingY + 46); ctx.stroke();
      ctx.fillStyle = '#16191d';
      ctx.beginPath(); ctx.ellipse(side * 84, wingY + 54, 9, 13, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#c8d2da';
      ctx.beginPath(); ctx.arc(side * 84, wingY + 54, 4, 0, TAU); ctx.fill();
    }
    ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, -6); ctx.stroke();
    ctx.fillStyle = '#16191d';
    ctx.beginPath(); ctx.ellipse(0, 2, 6, 9, 0, 0, TAU); ctx.fill();
  }

  // Fuselage: foreshortened teardrop from tail (near) to nose (far).
  const bodyGrad = ctx.createLinearGradient(-34, 0, 34, 0);
  bodyGrad.addColorStop(0, '#c9d6e2');
  bodyGrad.addColorStop(0.32, '#ffffff');
  bodyGrad.addColorStop(0.62, '#eef4f9');
  bodyGrad.addColorStop(1, '#aebfd0');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(0, -88);                                   // nose
  ctx.quadraticCurveTo(27, -74, 30, -28);
  ctx.quadraticCurveTo(31, 22, 19, 62);
  ctx.quadraticCurveTo(10, 86, 0, 90);                  // tail cone
  ctx.quadraticCurveTo(-10, 86, -19, 62);
  ctx.quadraticCurveTo(-31, 22, -30, -28);
  ctx.quadraticCurveTo(-27, -74, 0, -88);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(30,50,80,0.4)'; ctx.lineWidth = 1.5; ctx.stroke();
  // Cheatline stripes sweeping along the flanks.
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#d63b2f';
    ctx.beginPath();
    ctx.moveTo(side * 29, -18);
    ctx.quadraticCurveTo(side * 30, 26, side * 17, 64);
    ctx.lineTo(side * 11, 62);
    ctx.quadraticCurveTo(side * 22, 24, side * 21, -16);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#1d4e79';
    ctx.beginPath();
    ctx.moveTo(side * 21, -16);
    ctx.quadraticCurveTo(side * 22, 24, side * 11, 62);
    ctx.lineTo(side * 7, 60);
    ctx.quadraticCurveTo(side * 16, 22, side * 15, -14);
    ctx.closePath(); ctx.fill();
  }

  // Canopy: tinted glass with a sky reflection and a pilot silhouette.
  const glass = ctx.createLinearGradient(-20, -66, 20, -6);
  glass.addColorStop(0, '#bfe9ff');
  glass.addColorStop(0.45, '#4d94c4');
  glass.addColorStop(1, '#173d5e');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -70);
  ctx.quadraticCurveTo(20, -60, 19, -30);
  ctx.quadraticCurveTo(18, -8, 0, -2);
  ctx.quadraticCurveTo(-18, -8, -19, -30);
  ctx.quadraticCurveTo(-20, -60, 0, -70);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(16,40,66,0.75)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = 'rgba(20,34,52,0.85)';
  ctx.beginPath(); ctx.arc(0, -26, 8.5, 0, TAU); ctx.fill();            // helmet
  ctx.beginPath(); ctx.ellipse(0, -8, 11, 8, 0, 0, TAU); ctx.fill();    // shoulders
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.ellipse(-8, -48, 5, 15, 0.35, 0, TAU); ctx.fill(); // glint
  // Canopy frame spine.
  ctx.strokeStyle = 'rgba(240,246,252,0.9)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(0, -70); ctx.lineTo(0, -4); ctx.stroke();

  // Engine cowling intakes either side of the spinner.
  ctx.fillStyle = '#22303e';
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.ellipse(side * 15, -76, 7, 5, side * 0.4, 0, TAU); ctx.fill();
  }

  // Propeller: translucent blur disc plus two blade ghosts, spinning.
  const spin = state.frozen ? 0.7 : state.t * (14 + state.throttle * 46);
  ctx.save();
  ctx.translate(0, -86);
  ctx.scale(1, 0.30);
  ctx.fillStyle = 'rgba(220,235,248,0.16)';
  ctx.beginPath(); ctx.arc(0, 0, 74, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(230,242,252,0.35)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(0, 0, 74, 0, TAU); ctx.stroke();
  for (let i = 0; i < 2; i++) {
    const a = spin + i * Math.PI;
    ctx.save(); ctx.rotate(a);
    const blade = ctx.createLinearGradient(0, 0, 72, 0);
    blade.addColorStop(0, 'rgba(40,48,58,0.75)');
    blade.addColorStop(0.85, 'rgba(40,48,58,0.5)');
    blade.addColorStop(1, 'rgba(255,205,60,0.85)');
    ctx.fillStyle = blade;
    ctx.beginPath();
    ctx.moveTo(6, -4.5); ctx.lineTo(72, -2.4); ctx.lineTo(72, 2.4); ctx.lineTo(6, 4.5);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  // Spinner cone.
  const spinner = ctx.createLinearGradient(-9, -96, 9, -78);
  spinner.addColorStop(0, '#ff6a55'); spinner.addColorStop(1, '#c22e20');
  ctx.fillStyle = spinner;
  ctx.beginPath();
  ctx.moveTo(0, -99);
  ctx.quadraticCurveTo(10, -90, 8, -79);
  ctx.quadraticCurveTo(0, -74, -8, -79);
  ctx.quadraticCurveTo(-10, -90, 0, -99);
  ctx.closePath(); ctx.fill();

  // Tail: horizontal stabiliser and the fin with a sunburst flash.
  const stab = ctx.createLinearGradient(-86, 0, 86, 0);
  stab.addColorStop(0, '#d63b2f'); stab.addColorStop(0.5, '#f4f7fa'); stab.addColorStop(1, '#d63b2f');
  ctx.fillStyle = stab;
  ctx.beginPath();
  ctx.moveTo(-88, 66); ctx.lineTo(-14, 56); ctx.lineTo(14, 56); ctx.lineTo(88, 66);
  ctx.lineTo(80, 80); ctx.lineTo(-80, 80);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(30,50,80,0.35)'; ctx.lineWidth = 1.3; ctx.stroke();
  const fin = ctx.createLinearGradient(0, 6, 0, 74);
  fin.addColorStop(0, '#e84a38'); fin.addColorStop(1, '#b02a20');
  ctx.fillStyle = fin;
  ctx.beginPath();
  ctx.moveTo(-4, 74);
  ctx.quadraticCurveTo(-5, 34, 0, 8);
  ctx.quadraticCurveTo(5, 34, 5, 74);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath(); ctx.arc(0, 38, 5.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 8, 38 + Math.sin(a) * 8);
    ctx.lineTo(Math.cos(a) * 12.5, 38 + Math.sin(a) * 12.5);
    ctx.stroke();
  }
  // Rudder hinge.
  ctx.strokeStyle = 'rgba(90,20,14,0.6)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(0, 72); ctx.stroke();

  // Navigation lights: red port, green starboard, white tail strobe.
  const blink = state.frozen ? true : Math.sin(state.t * 5.2) > 0.55;
  const light = (x, y, color, r) => {
    ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    ctx.shadowBlur = 0;
  };
  light(-202, wingY + 8, '#ff4038', 4.2);
  light(202, wingY + 8, '#2fe673', 4.2);
  if (blink) light(0, 90, '#ffffff', 3.6);
  ctx.restore();
}

// ---------------------------------------------------------------- instruments
function gauge(cx, cy, r, label, drawFace) {
  ctx.save();
  ctx.translate(cx, cy);
  // Bezel and lit face.
  ctx.fillStyle = '#10161f';
  ctx.beginPath(); ctx.arc(0, 0, r + 4, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,90,0.55)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(0, 0, r + 4, 0, TAU); ctx.stroke();
  const face = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r);
  face.addColorStop(0, '#26313f');
  face.addColorStop(1, '#121a24');
  ctx.fillStyle = face;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.clip();
  drawFace(r);
  ctx.restore();
  // Glass glint and label.
  ctx.fillStyle = 'rgba(190,225,255,0.10)';
  ctx.beginPath(); ctx.ellipse(-r * 0.34, -r * 0.48, r * 0.5, r * 0.26, -0.6, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ffcf87';
  ctx.font = `700 ${Math.max(8, r * 0.30)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 4;
  ctx.fillText(label, 0, r * 0.74);
  ctx.shadowBlur = 0;
  ctx.restore();
}
function needle(r, angle, color) {
  ctx.save();
  ctx.rotate(angle);
  ctx.fillStyle = color || '#ffb52e';
  ctx.shadowColor = color || '#ffb52e'; ctx.shadowBlur = 7;
  ctx.beginPath();
  ctx.moveTo(-r * 0.10, r * 0.16);
  ctx.lineTo(0, -r * 0.82);
  ctx.lineTo(r * 0.10, r * 0.16);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#e8eef4';
  ctx.beginPath(); ctx.arc(0, 0, r * 0.11, 0, TAU); ctx.fill();
}
function ticks(r, count, from, to, labels) {
  ctx.strokeStyle = '#d7e6f2'; ctx.fillStyle = '#d7e6f2';
  ctx.font = `700 ${Math.max(7, r * 0.30)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let i = 0; i <= count; i++) {
    const a = from + ((to - from) * i) / count;
    const major = i % 2 === 0;
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(Math.sin(a) * r * (major ? 0.76 : 0.84), -Math.cos(a) * r * (major ? 0.76 : 0.84));
    ctx.lineTo(Math.sin(a) * r * 0.94, -Math.cos(a) * r * 0.94);
    ctx.stroke();
    if (labels && labels[i] !== undefined && labels[i] !== '') {
      ctx.fillText(labels[i], Math.sin(a) * r * 0.58, -Math.cos(a) * r * 0.58);
    }
  }
}
function drawPanel() {
  const s = H / 480;
  const panelH = 96 * s;
  const y0 = H - panelH;
  // Panel body with a padded glareshield lip.
  const grad = ctx.createLinearGradient(0, y0, 0, H);
  grad.addColorStop(0, '#2b3542');
  grad.addColorStop(0.16, '#1c242f');
  grad.addColorStop(1, '#0d1219');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, y0 + 14 * s);
  ctx.quadraticCurveTo(W * 0.5, y0 - 16 * s, W, y0 + 14 * s);
  ctx.lineTo(W, H);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,90,0.35)'; ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, y0 + 14 * s);
  ctx.quadraticCurveTo(W * 0.5, y0 - 16 * s, W, y0 + 14 * s);
  ctx.stroke();
  // Rivets along the lip.
  ctx.fillStyle = 'rgba(200,215,230,0.5)';
  for (let i = 0; i <= 16; i++) {
    const x = (W * i) / 16;
    const yy = y0 + 12 * s - Math.sin((i / 16) * Math.PI) * 22 * s;
    ctx.beginPath(); ctx.arc(x, yy, 1.8 * s, 0, TAU); ctx.fill();
  }

  const cy = y0 + panelH * 0.54;
  const r = 34 * s;
  const cx0 = W / 2;
  const gap = 92 * s;
  const knots = Math.round(state.speed * 1.94);
  const feet = Math.round(state.y * 3.281);

  // Airspeed.
  gauge(cx0 - gap * 2, cy, r, 'KNOTS', (rr) => {
    ticks(rr, 10, rad(-125), rad(125), ['0', '', '40', '', '80', '', '120', '', '160', '', '200']);
    ctx.strokeStyle = 'rgba(90,220,140,0.8)'; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.arc(0, 0, rr * 0.88, rad(-125 + (55 / 200) * 250) - Math.PI / 2, rad(-125 + (150 / 200) * 250) - Math.PI / 2); ctx.stroke();
    needle(rr, rad(-125 + clamp(knots, 0, 200) / 200 * 250));
  });
  // Artificial horizon.
  gauge(cx0 - gap, cy, r, 'HORIZON', (rr) => {
    ctx.save();
    ctx.rotate(-state.roll);
    ctx.translate(0, clamp(state.pitch, -0.5, 0.5) * rr * 1.5);
    ctx.fillStyle = '#3d8fd1'; ctx.fillRect(-rr * 1.4, -rr * 1.6, rr * 2.8, rr * 1.6);
    ctx.fillStyle = '#8a5a33'; ctx.fillRect(-rr * 1.4, 0, rr * 2.8, rr * 1.6);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-rr * 1.4, 0); ctx.lineTo(rr * 1.4, 0); ctx.stroke();
    ctx.lineWidth = 1.4;
    for (const off of [-0.42, -0.21, 0.21, 0.42]) {
      ctx.beginPath(); ctx.moveTo(-rr * 0.3, off * rr); ctx.lineTo(rr * 0.3, off * rr); ctx.stroke();
    }
    ctx.restore();
    // Fixed aircraft symbol.
    ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    ctx.shadowColor = '#ffd34d'; ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(-rr * 0.62, 0); ctx.lineTo(-rr * 0.2, 0); ctx.lineTo(-rr * 0.2, rr * 0.14);
    ctx.moveTo(rr * 0.62, 0); ctx.lineTo(rr * 0.2, 0); ctx.lineTo(rr * 0.2, rr * 0.14);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffd34d';
    ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill();
  });
  // Altimeter.
  gauge(cx0, cy, r, 'ALT FT', (rr) => {
    ticks(rr, 10, 0, TAU - TAU / 10, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '']);
    needle(rr, ((feet % 1000) / 1000) * TAU);
    ctx.save(); ctx.rotate(((feet % 10000) / 10000) * TAU);
    ctx.fillStyle = '#e8eef4';
    ctx.beginPath();
    ctx.moveTo(-rr * 0.16, rr * 0.1); ctx.lineTo(0, -rr * 0.52); ctx.lineTo(rr * 0.16, rr * 0.1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  });
  // Heading.
  gauge(cx0 + gap, cy, r, 'HEADING', (rr) => {
    ctx.save();
    ctx.rotate(-state.heading);
    const points = ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33'];
    ctx.fillStyle = '#d7e6f2';
    ctx.font = `700 ${Math.max(8, rr * 0.34)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    points.forEach((label, i) => {
      const a = (i / 12) * TAU;
      ctx.save();
      ctx.translate(Math.sin(a) * rr * 0.66, -Math.cos(a) * rr * 0.66);
      ctx.rotate(a);
      ctx.fillStyle = label === 'N' ? '#ff8a7a' : '#d7e6f2';
      ctx.fillText(label, 0, 0);
      ctx.restore();
    });
    ctx.restore();
    // Lubber line and miniature aircraft.
    ctx.fillStyle = '#ffd34d';
    ctx.beginPath();
    ctx.moveTo(-5, -rr * 0.98); ctx.lineTo(5, -rr * 0.98); ctx.lineTo(0, -rr * 0.8);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -rr * 0.34); ctx.lineTo(0, rr * 0.34);
    ctx.moveTo(-rr * 0.4, -rr * 0.05); ctx.lineTo(rr * 0.4, -rr * 0.05);
    ctx.moveTo(-rr * 0.2, rr * 0.34); ctx.lineTo(rr * 0.2, rr * 0.34);
    ctx.stroke();
  });
  // RPM / throttle.
  gauge(cx0 + gap * 2, cy, r, 'RPM x100', (rr) => {
    ticks(rr, 8, rad(-120), rad(120), ['0', '', '10', '', '20', '', '30', '', '40']);
    needle(rr, rad(-120 + (0.18 + state.throttle * 0.78) * 240), '#7dffb0');
  });

  // Annunciator lamps at the panel edges.
  const lamp = (x, label, on, color) => {
    ctx.save();
    ctx.translate(x, cy - 20 * s);
    ctx.fillStyle = on ? color : '#232c37';
    ctx.shadowColor = color; ctx.shadowBlur = on ? 14 : 0;
    const wLamp = 74 * s, hLamp = 30 * s;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-wLamp / 2, -hLamp / 2, wLamp, hLamp, 6 * s);
    else ctx.rect(-wLamp / 2, -hLamp / 2, wLamp, hLamp);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = on ? '#16202c' : '#5d6b7a';
    ctx.font = `800 ${Math.max(9, 12 * s)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 1);
    ctx.restore();
  };
  lamp(W * 0.085, state.gear ? 'GEAR ▼' : 'GEAR ▲', state.gear, '#7dffb0');
  lamp(W * 0.915, state.stall ? 'STALL' : 'RING ' + Math.min(state.ringsDone + 1, 4) + '/4',
    state.stall || state.ringsDone < RINGS.length, state.stall ? '#ff5348' : '#ffd34d');

  // Throttle lever slot on the right of the panel.
  const slotX = W * 0.915, slotY = cy + 17 * s;
  ctx.fillStyle = '#0a0f16';
  ctx.fillRect(slotX - 34 * s, slotY - 4 * s, 68 * s, 8 * s);
  ctx.fillStyle = '#ffb52e';
  ctx.shadowColor = '#ffb52e'; ctx.shadowBlur = 8;
  ctx.beginPath();
  ctx.arc(slotX - 30 * s + state.throttle * 60 * s, slotY, 7 * s, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#8fa5b8';
  ctx.font = `700 ${Math.max(8, 9.5 * s)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('THROTTLE', slotX, slotY + 15 * s);
}

// ---------------------------------------------------------------- HUD
function hudBox(x, y, w, h) {
  ctx.fillStyle = 'rgba(8,26,44,0.62)';
  ctx.strokeStyle = 'rgba(140,210,255,0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, 10);
  else ctx.rect(x, y, w, h);
  ctx.fill(); ctx.stroke();
}
function drawHUD() {
  const s = H / 480;
  const knots = Math.round(state.speed * 1.94);
  const feet = Math.round(state.y * 3.281);
  const hdg = ((Math.round(deg(state.heading)) % 360) + 360) % 360;
  const vs = Math.round(state.vy * 196.85);

  // Left data block: altitude, speed, heading, vertical speed.
  hudBox(14, 14, 196 * s, 104 * s);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const rows = [
    ['ALT', `${feet.toLocaleString('en-US')} ft`],
    ['SPD', `${knots} kt`],
    ['HDG', `${String(hdg).padStart(3, '0')}°`],
    ['V/S', `${vs >= 0 ? '+' : ''}${vs} fpm`],
  ];
  rows.forEach(([label, value], i) => {
    const y = 14 + (18 + i * 24) * s;
    ctx.fillStyle = '#8fd0ff';
    ctx.font = `700 ${Math.max(10, 12.5 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(label, 28, y);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.max(12, 16 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(value, 82 * s + 14, y);
  });

  // Right block: score, rings, clock.
  const bw = 196 * s;
  hudBox(W - 14 - bw, 14, bw, 104 * s);
  const mins = Math.floor(state.timeLeft / 60);
  const secs = Math.floor(state.timeLeft % 60);
  const rowsR = [
    ['SCORE', state.score.toLocaleString('en-US')],
    ['RINGS', `${state.ringsDone} / ${RINGS.length}`],
    ['TIME', `${mins}:${String(secs).padStart(2, '0')}`],
    ['BEST', state.best.toLocaleString('en-US')],
  ];
  rowsR.forEach(([label, value], i) => {
    const y = 14 + (18 + i * 24) * s;
    ctx.fillStyle = '#8fd0ff';
    ctx.font = `700 ${Math.max(10, 12.5 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(label, W - bw + 2, y);
    ctx.fillStyle = label === 'TIME' && state.timeLeft < 30 ? '#ff8a7a' : '#ffffff';
    ctx.font = `800 ${Math.max(12, 16 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(value, W - bw + 82 * s, y);
  });

  // Compass tape across the top centre.
  const tapeW = Math.min(430 * s, W * 0.42);
  const tapeX = W / 2 - tapeW / 2;
  hudBox(tapeX, 14, tapeW, 40 * s);
  ctx.save();
  ctx.beginPath(); ctx.rect(tapeX + 4, 16, tapeW - 8, 36 * s); ctx.clip();
  ctx.textAlign = 'center';
  const firstTick = Math.floor((hdg - 65) / 5) * 5;
  for (let tick = firstTick; tick <= hdg + 65; tick += 5) {
    const headingDeg = ((tick % 360) + 360) % 360;
    const x = W / 2 + (tick - hdg) * (tapeW / 130);
    const major = headingDeg % 30 === 0;
    ctx.strokeStyle = major ? '#ffffff' : 'rgba(180,220,250,0.6)';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, 14 + 30 * s);
    ctx.lineTo(x, 14 + (major ? 20 : 25) * s);
    ctx.stroke();
    if (major) {
      const names = { 0: 'N', 30: '03', 60: '06', 90: 'E', 120: '12', 150: '15', 180: 'S', 210: '21', 240: '24', 270: 'W', 300: '30', 330: '33' };
      ctx.fillStyle = headingDeg === 0 ? '#ff8a7a' : '#eaf6ff';
      ctx.font = `800 ${Math.max(10, 13 * s)}px "Trebuchet MS", sans-serif`;
      ctx.fillText(names[headingDeg], x, 14 + 11 * s);
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 6, 14 + 40 * s);
  ctx.lineTo(W / 2 + 6, 14 + 40 * s);
  ctx.lineTo(W / 2, 14 + 31 * s);
  ctx.closePath(); ctx.fill();

  // Flight-path marker at the centre of the view.
  const cx = W / 2, cy = H * 0.44;
  ctx.strokeStyle = 'rgba(125,255,176,0.92)';
  ctx.lineWidth = 2.4;
  ctx.shadowColor = 'rgba(0,60,30,0.8)'; ctx.shadowBlur = 4;
  ctx.beginPath(); ctx.arc(cx, cy, 13 * s, 0, TAU); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 34 * s, cy); ctx.lineTo(cx - 15 * s, cy);
  ctx.moveTo(cx + 15 * s, cy); ctx.lineTo(cx + 34 * s, cy);
  ctx.moveTo(cx, cy - 26 * s); ctx.lineTo(cx, cy - 15 * s);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Target diamond on the next ring (or the runway once rings are done),
  // clamped to the screen edge with a distance readout when off-view.
  let target = null, targetLabel = '';
  if (state.ringsDone < RINGS.length) {
    const r = RINGS[state.ringsDone];
    target = { x: r.x, y: r.y, z: r.z };
    targetLabel = `RING ${state.ringsDone + 1}`;
  } else if (state.mode === 'playing') {
    target = { x: RUNWAY.x, y: RUNWAY.elev + 6, z: RUNWAY.z };
    targetLabel = 'RUNWAY 12';
  }
  if (target && state.mode !== 'title') {
    const dist = Math.round(Math.hypot(target.x - state.x, target.y - state.y, target.z - state.z));
    const p = project(target.x, target.y, target.z);
    let tx, ty;
    if (p) { tx = clamp(p.x, 60, W - 60); ty = clamp(p.y, 84, H - 150 * s); }
    else {
      const bearing = Math.atan2(target.x - state.x, target.z - state.z);
      const rel = angleDelta(state.heading, bearing);
      tx = clamp(W / 2 + Math.sin(rel) * W * 0.42, 60, W - 60);
      ty = H * 0.3;
    }
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2.6;
    ctx.shadowColor = '#ffb52e'; ctx.shadowBlur = 9;
    ctx.strokeRect(-11 * s, -11 * s, 22 * s, 22 * s);
    ctx.restore();
    ctx.fillStyle = '#ffe9a8';
    ctx.font = `800 ${Math.max(10, 12.5 * s)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,30,60,0.8)'; ctx.shadowBlur = 5;
    ctx.fillText(`${targetLabel}  ${dist} m`, tx, ty + 30 * s);
    ctx.shadowBlur = 0;
  }

  // Centre banner messages.
  if (state.message && state.t < state.messageUntil && state.mode !== 'title') {
    ctx.font = `800 ${Math.max(16, 25 * s)}px "Trebuchet MS", sans-serif`;
    const tw = ctx.measureText(state.message).width;
    hudBox(W / 2 - tw / 2 - 22, H * 0.155, tw + 44, 46 * s);
    ctx.fillStyle = '#ffe9a8';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(state.message, W / 2, H * 0.155 + 24 * s);
  }
  if (state.stall && state.mode === 'playing') {
    ctx.fillStyle = Math.sin(state.t * 9) > 0 ? '#ff5348' : '#ffb0a8';
    ctx.font = `900 ${Math.max(18, 28 * s)}px "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(80,0,0,0.8)'; ctx.shadowBlur = 8;
    ctx.fillText('⚠ STALL — LOWER THE NOSE', W / 2, H * 0.27);
    ctx.shadowBlur = 0;
  }
}

// ---------------------------------------------------------------- minimap
// North-up chart in the lower-left: island silhouettes, the ring course,
// runway 12 and the aircraft as a heading triangle.
function drawMinimap() {
  const s = H / 480;
  const mw = 168 * s, mh = 128 * s;
  const mx = 14, my = H - 96 * s - mh - 12 * s;
  hudBox(mx, my, mw, mh);
  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(mx + 3, my + 3, mw - 6, mh - 6, 8);
  else ctx.rect(mx + 3, my + 3, mw - 6, mh - 6);
  ctx.clip();
  ctx.fillStyle = 'rgba(24,92,140,0.85)';
  ctx.fillRect(mx, my, mw, mh);
  // World window: x in [-1300, 1300], z in [-1200, 3000].
  const toMap = (x, z) => [
    mx + ((x + 1300) / 2600) * mw,
    my + mh - ((z + 1200) / 4200) * mh,
  ];
  for (const isl of ISLANDS) {
    const [ix, iy] = toMap(isl.x, isl.z);
    const ir = (isl.r / 2600) * mw * 0.6;
    const g = ctx.createRadialGradient(ix, iy, 2, ix, iy, ir);
    g.addColorStop(0, 'rgba(146,196,110,0.95)');
    g.addColorStop(0.72, 'rgba(84,160,84,0.9)');
    g.addColorStop(1, 'rgba(84,160,84,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(ix, iy, ir, ir * 0.78, 0, 0, TAU); ctx.fill();
  }
  // Course line through the rings to the runway.
  ctx.strokeStyle = 'rgba(255,233,168,0.75)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  const [sx0, sy0] = toMap(START.x, START.z);
  ctx.moveTo(sx0, sy0);
  for (const r of RINGS) { const [rx2, ry2] = toMap(r.x, r.z); ctx.lineTo(rx2, ry2); }
  const [rwx, rwy] = toMap(RUNWAY.x, RUNWAY.z);
  ctx.lineTo(rwx, rwy);
  ctx.stroke();
  ctx.setLineDash([]);
  RINGS.forEach((r, i) => {
    const [rx2, ry2] = toMap(r.x, r.z);
    ctx.strokeStyle = i < state.ringsDone ? '#7dffb0' : i === state.ringsDone ? '#ffd34d' : '#9fe8ff';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(rx2, ry2, 5.5 * s, 0, TAU); ctx.stroke();
  });
  // Runway strip, oriented to its heading.
  ctx.save();
  ctx.translate(rwx, rwy);
  ctx.rotate(-RUNWAY.heading);
  ctx.fillStyle = '#f4f6f2';
  ctx.fillRect(-2.2 * s, -13 * s, 4.4 * s, 26 * s);
  ctx.restore();
  ctx.fillStyle = '#ffe9a8';
  ctx.font = `800 ${Math.max(9, 10.5 * s)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('RWY 12', rwx + 7 * s, rwy);
  // Aircraft triangle.
  const [ax, ay] = toMap(state.x, state.z);
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(state.heading);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#d63b2f'; ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -8 * s); ctx.lineTo(5.5 * s, 6 * s); ctx.lineTo(0, 3 * s); ctx.lineTo(-5.5 * s, 6 * s);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.restore();
  ctx.fillStyle = '#8fd0ff';
  ctx.font = `800 ${Math.max(9, 10.5 * s)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('N ↑  ISLAND CHART', mx + 9 * s, my + 11 * s);
}

// ---------------------------------------------------------------- screens
function drawTitle() {
  const s = H / 480;
  // Soft vignette so the card reads over the live scenery.
  const vg = ctx.createRadialGradient(W / 2, H * 0.42, H * 0.2, W / 2, H * 0.5, W * 0.62);
  vg.addColorStop(0, 'rgba(6,24,46,0)');
  vg.addColorStop(1, 'rgba(6,24,46,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // Title with a gold-to-sky gradient and a ring motif.
  ctx.save();
  ctx.translate(W / 2, H * 0.175);
  ctx.strokeStyle = '#ffb52e'; ctx.lineWidth = 7 * s;
  ctx.shadowColor = '#ffb52e'; ctx.shadowBlur = 22;
  ctx.beginPath(); ctx.arc(0, -64 * s, 30 * s, 0, TAU); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2 * s;
  ctx.beginPath(); ctx.arc(0, -64 * s, 35 * s, 0, TAU); ctx.stroke();
  ctx.fillStyle = '#ffe08a';
  ctx.font = `900 ${Math.max(20, 30 * s)}px "Trebuchet MS", sans-serif`;
  ctx.fillText('✈', 0, -63 * s);
  const titleGrad = ctx.createLinearGradient(0, -34 * s, 0, 30 * s);
  titleGrad.addColorStop(0, '#ffffff');
  titleGrad.addColorStop(0.55, '#bfe6ff');
  titleGrad.addColorStop(1, '#ffd34d');
  ctx.fillStyle = titleGrad;
  ctx.font = `900 ${Math.max(38, 66 * s)}px "Trebuchet MS", sans-serif`;
  ctx.shadowColor = 'rgba(4,26,52,0.85)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
  ctx.fillText('SKYLINE RINGS', 0, 6 * s);
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.fillStyle = '#eaf6ff';
  ctx.font = `600 ${Math.max(13, 17.5 * s)}px "Trebuchet MS", sans-serif`;
  ctx.fillText('Thread the four glowing rings over the islands, then land on runway 12.', 0, 50 * s);
  ctx.restore();

  // Controls card.
  const cardW = Math.min(680 * s, W * 0.9), cardH = 104 * s;
  const cardX = W / 2 - cardW / 2, cardY = H * 0.495;
  hudBox(cardX, cardY, cardW, cardH);
  const lines = [
    ['Up / Down · W S', 'pitch'],
    ['Left / Right · A D', 'bank & turn'],
    ['Shift / Ctrl', 'throttle'],
    ['Mouse', 'steer'],
    ['G', 'landing gear'],
    ['P · M', 'pause · mute'],
  ];
  ctx.textAlign = 'left';
  lines.forEach(([key, what], i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = cardX + 26 * s + col * (cardW / 3);
    const y = cardY + (30 + row * 42) * s;
    ctx.fillStyle = '#ffd34d';
    ctx.font = `800 ${Math.max(11, 14.5 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(key, x, y);
    ctx.fillStyle = '#d7ecfa';
    ctx.font = `600 ${Math.max(11, 14 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(what, x, y + 19 * s);
  });

  // Pulsing start prompt.
  const pulse = state.frozen ? 1 : 0.72 + Math.sin(state.t * 3.4) * 0.28;
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#7dffb0';
  ctx.font = `900 ${Math.max(17, 24 * s)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,70,35,0.9)'; ctx.shadowBlur = 12;
  ctx.fillText('PRESS ENTER OR CLICK TO FLY', W / 2, cardY + cardH + 27 * s);
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  if (state.best > 0) {
    ctx.fillStyle = '#ffe9a8';
    ctx.font = `700 ${Math.max(12, 15 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(`Best score: ${state.best.toLocaleString('en-US')}`, W / 2, H * 0.36);
  }
}
function drawEnded() {
  const s = H / 480;
  ctx.fillStyle = 'rgba(6,20,38,0.45)';
  ctx.fillRect(0, 0, W, H);
  const cardW = Math.min(560 * s, W * 0.92), cardH = 252 * s;
  const cardX = W / 2 - cardW / 2, cardY = H * 0.5 - cardH / 2;
  hudBox(cardX, cardY, cardW, cardH);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const title = state.outcome === 'landed' ? '🏆 SAFE LANDING!'
    : state.outcome === 'time' ? '⏰ OUT OF TIME' : '💥 FLIGHT OVER';
  ctx.fillStyle = state.outcome === 'landed' ? '#7dffb0' : '#ffb0a8';
  ctx.font = `900 ${Math.max(26, 38 * s)}px "Trebuchet MS", sans-serif`;
  ctx.fillText(title, W / 2, cardY + 44 * s);
  ctx.fillStyle = '#eaf6ff';
  ctx.font = `600 ${Math.max(13, 16.5 * s)}px "Trebuchet MS", sans-serif`;
  ctx.fillText(state.message, W / 2, cardY + 82 * s);
  const stats = [
    ['Rings', `${state.ringsDone} / ${RINGS.length}`],
    ['Score', state.score.toLocaleString('en-US')],
    ['Best', state.best.toLocaleString('en-US')],
  ];
  stats.forEach(([label, value], i) => {
    const x = W / 2 + (i - 1) * cardW * 0.3;
    ctx.fillStyle = '#8fd0ff';
    ctx.font = `700 ${Math.max(11, 13 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(label.toUpperCase(), x, cardY + 126 * s);
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.max(20, 30 * s)}px "Trebuchet MS", sans-serif`;
    ctx.fillText(value, x, cardY + 156 * s);
  });
  ctx.fillStyle = '#7dffb0';
  ctx.font = `900 ${Math.max(15, 20 * s)}px "Trebuchet MS", sans-serif`;
  ctx.fillText('PRESS ENTER TO FLY AGAIN', W / 2, cardY + cardH - 34 * s);
}
function drawPaused() {
  const s = H / 480;
  ctx.fillStyle = 'rgba(6,20,38,0.45)';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.max(28, 42 * s)}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('⏸ PAUSED', W / 2, H * 0.42);
  ctx.font = `600 ${Math.max(13, 16 * s)}px "Trebuchet MS", sans-serif`;
  ctx.fillStyle = '#d7ecfa';
  ctx.fillText('Press P to resume · arrows/WASD fly · Shift/Ctrl throttle · G gear', W / 2, H * 0.42 + 44 * s);
}

// ---------------------------------------------------------------- render
function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  setupCamera();
  drawSky();
  drawClouds();
  drawTerrain();
  drawRunway();
  drawTreesAndBuildings();
  drawRings();
  drawParticles();
  drawAircraft();
  drawPanel();
  if (state.mode === 'title') drawTitle();
  else {
    drawHUD();
    drawMinimap();
    if (state.mode === 'paused') drawPaused();
    if (state.mode === 'ended') drawEnded();
  }
}

// ---------------------------------------------------------------- shot staging
// ?shot=cover|rings|final|title freezes one deterministic scene per mode so
// screenshots are real renders of exactly the frame a player would see.
function stageShot(name) {
  state.frozen = true;
  state.t = 12.34;
  if (name === 'title') {
    state.mode = 'title';
    state.x = -540; state.y = 268; state.z = -380;
    state.heading = rad(26); state.roll = rad(9); state.pitch = rad(2);
    state.speed = 66; state.throttle = 0.66; state.best = 0;
  } else if (name === 'rings') {
    state.mode = 'playing';
    state.x = -96; state.y = 256; state.z = 286;
    state.heading = rad(15); state.roll = rad(-11); state.pitch = rad(1);
    state.speed = 71; state.throttle = 0.74;
    state.ringsDone = 1; state.score = 500; state.timeLeft = 118;
    state.message = 'RING 1 CLEAR  +500';
    state.messageUntil = state.t + 99;
  } else if (name === 'final') {
    state.mode = 'playing';
    // Short final for runway 12: 270 m from the threshold, gear down,
    // a touch left of centre-line so the strip reads beside the fuselage.
    const fx = Math.sin(RUNWAY.heading), fz = Math.cos(RUNWAY.heading);
    state.x = RUNWAY.x - fx * 620 - fz * 20;
    state.z = RUNWAY.z - fz * 620 + fx * 20;
    state.y = RUNWAY.elev + 48;
    state.heading = RUNWAY.heading + rad(2); state.roll = rad(3); state.pitch = rad(-6);
    state.speed = 39; state.throttle = 0.3; state.vy = -3.4;
    state.gear = true;
    state.ringsDone = 4; state.score = 2000; state.timeLeft = 47;
    state.message = 'FINAL APPROACH — RUNWAY 12';
    state.messageUntil = state.t + 99;
  } else { // cover
    state.mode = 'playing';
    state.x = -356; state.y = 252; state.z = -452;
    state.heading = rad(12); state.roll = rad(-14); state.pitch = rad(-1);
    state.speed = 68; state.throttle = 0.7; state.vy = 2.1;
    state.ringsDone = 0; state.score = 0; state.timeLeft = 141;
  }
  // A frozen exhaust trail and a few sparkles, placed by formula not chance.
  trail.length = 0;
  for (let i = 0; i < 9; i++) {
    trail.push({ x: W / 2 + Math.sin(i * 2.3) * 7, y: H * 0.655 + i * 7, r: 3.5 + i * 1.6, life: i * 0.09 });
  }
  render();
}

const shot = new URLSearchParams(window.location.search).get('shot');
if (shot) {
  stageShot(shot);
  window.addEventListener('resize', () => stageShot(shot));
} else {
  let last = performance.now();
  const frame = (now) => {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
