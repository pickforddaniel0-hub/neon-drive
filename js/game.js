/* Neon Drive: a pseudo-3D synthwave racer. Canvas 2D only, no libraries.
 * The road is a list of segments; each frame we project the next DRAW segments
 * from 3D world space to the screen and paint them back-to-front. */
(() => {
  'use strict';

  // ---------- canvas ----------
  const cvs = document.getElementById('game');
  const ctx = cvs.getContext('2d');
  let W = 0, H = 0;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = innerWidth * dpr, h = innerHeight * dpr;
    const k = Math.min(1, 1920 / w);
    W = cvs.width = Math.round(w * k);
    H = cvs.height = Math.round(h * k);
    buildBackdrop();
  }

  // ---------- constants ----------
  const SEG = 200;            // segment length (world units)
  const RUMBLE = 3;           // segments per rumble strip
  const ROAD_W = 2000;        // half road width
  const LANES = [-0.667, 0, 0.667];
  const CAM_H = 1000;
  const DRAW = 260;           // segments drawn ahead
  const STEP = 1 / 60;
  const MAX_SPEED = SEG / STEP;
  const ACCEL = MAX_SPEED / 5, BRAKE = -MAX_SPEED, DECEL = -MAX_SPEED / 5;
  const OFF_DECEL = -MAX_SPEED / 2, OFF_LIMIT = MAX_SPEED / 4, CENTRIFUGAL = 0.3;
  const NITRO_MAX = 1.38;     // nitro top speed multiplier
  const CAR_W = 0.3;          // car width in road units (road is -1..1)
  const CHECK_EVERY = 650;    // segments between checkpoints
  const START_TIME = 40, CHECK_BONUS = 22;
  const FOV = 100;
  const BASE_DEPTH = 1 / Math.tan((FOV / 2) * Math.PI / 180);
  let camDepth = BASE_DEPTH;
  const playerZ = CAM_H * BASE_DEPTH;

  // ---------- seeded random (repeatable tracks) ----------
  let seed = 1337;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];

  // ---------- math helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const easeIn = (a, b, p) => a + (b - a) * p * p;
  const easeInOut = (a, b, p) => a + (b - a) * (-Math.cos(p * Math.PI) / 2 + 0.5);
  const wrap = (v, max) => { while (v >= max) v -= max; while (v < 0) v += max; return v; };
  const overlap = (x1, w1, x2, w2) => !((x1 + w1 / 2) < (x2 - w2 / 2) || (x1 - w1 / 2) > (x2 + w2 / 2));

  // ---------- track ----------
  let segments = [], trackLength = 0;
  const lastY = () => segments.length ? segments[segments.length - 1].p2.world.y : 0;
  function addSegment(curve, y) {
    const n = segments.length;
    segments.push({
      index: n, curve, sprites: [], cars: [], items: [],
      p1: { world: { y: lastY(), z: n * SEG }, camera: {}, screen: {} },
      p2: { world: { y, z: (n + 1) * SEG }, camera: {}, screen: {} },
      dark: Math.floor(n / RUMBLE) % 2,
    });
  }
  function addRoad(enter, hold, leave, curve, hill) {
    const sy = lastY(), ey = sy + hill * SEG, total = enter + hold + leave;
    for (let i = 0; i < enter; i++) addSegment(easeIn(0, curve, i / enter), easeInOut(sy, ey, i / total));
    for (let i = 0; i < hold; i++) addSegment(curve, easeInOut(sy, ey, (enter + i) / total));
    for (let i = 0; i < leave; i++) addSegment(easeInOut(curve, 0, i / leave), easeInOut(sy, ey, (enter + hold + i) / total));
  }
  const L = { short: 25, medium: 50, long: 100 }, C = { easy: 2, medium: 4, hard: 6 }, HL = { low: 20, medium: 40, high: 60 };

  function buildTrack() {
    segments = []; seed = 1337;
    addRoad(L.long, L.long, L.short, 0, 0);
    addRoad(L.medium, L.medium, L.medium, C.medium, HL.low);
    addRoad(L.short, L.medium, L.short, 0, -HL.low);
    addRoad(L.medium, L.short, L.medium, -C.easy, HL.medium);
    for (let i = 0; i < 3; i++) addRoad(L.short, L.short, L.short, i % 2 ? C.medium : -C.medium, 0);   // S-bends
    addRoad(L.long, L.medium, L.medium, 0, HL.high);
    addRoad(L.medium, L.long, L.medium, C.hard, -HL.medium);
    addRoad(L.medium, L.medium, L.medium, 0, -HL.medium);
    addRoad(L.long, L.long, L.long, -C.medium, 0);
    for (let i = 0; i < 4; i++) addRoad(L.short, 10, L.short, 0, i % 2 ? -HL.low : HL.low);              // bumps
    addRoad(L.medium, L.long, L.medium, C.easy, HL.medium);
    addRoad(L.long, L.medium, L.long, -C.hard, -HL.low);
    addRoad(L.long, L.long, L.long, C.medium, 0);
    addRoad(L.medium, L.medium, L.long, 0, -lastY() / SEG);                                                // back to sea level
    addRoad(L.long, L.long, L.short, 0, 0);
    trackLength = segments.length * SEG;

    // roadside scenery
    const signs = ['JS', 'NO LIBS', '60 FPS', 'CANVAS', '</>', 'VANILLA'];
    for (let n = 20; n < segments.length; n += 3) {
      const s = segments[n];
      if (n % 9 === 0) s.sprites.push({ type: 'palm', offset: -1.5 - rnd() * 0.8, flip: false });
      if (n % 9 === 4) s.sprites.push({ type: 'palm', offset: 1.5 + rnd() * 0.8, flip: true });
      if (n % 24 === 0) { s.sprites.push({ type: 'pole', offset: -1.18 }); s.sprites.push({ type: 'pole', offset: 1.18 }); }
      if (n % 150 === 60) s.sprites.push({ type: 'sign', offset: rnd() < 0.5 ? -2.1 : 2.1, text: pick(signs), color: pick(['#ff2bd6', '#00e5ff', '#fff36b']) });
      if (n % 7 === 0 && rnd() < 0.5) s.sprites.push({ type: 'crystal', offset: (rnd() < 0.5 ? -1 : 1) * (3 + rnd() * 3), h: 0.6 + rnd() });
    }
    // energy cells: little lines of pickups
    for (let n = 120; n < segments.length - 40; n += 90 + Math.floor(rnd() * 60)) {
      const lane = pick(LANES), wave = rnd() < 0.4;
      for (let i = 0; i < 6; i++) segments[n + i * 4].items.push({ offset: wave ? clamp(lane + Math.sin(i) * 0.5, -0.8, 0.8) : lane, taken: false });
    }
    // checkpoint gates
    for (let n = CHECK_EVERY; n < segments.length; n += CHECK_EVERY) segments[n].sprites.push({ type: 'gate', offset: 0 });
  }

  // ---------- traffic ----------
  let cars = [];
  const CAR_COLORS = ['#ff2bd6', '#00e5ff', '#fff36b', '#7cff6b', '#ff7a2b', '#a96bff'];
  function resetCars() {
    cars = []; segments.forEach((s) => (s.cars = []));
    for (let i = 0; i < 46; i++) {
      const z = (40 + Math.floor(rnd() * (segments.length - 40))) * SEG;
      const offset = pick(LANES);
      const car = { z, offset, target: offset, speed: MAX_SPEED * (0.28 + rnd() * 0.3), color: pick(CAR_COLORS), seg: null, rel: 0, missed: false, timer: rnd() * 6 };
      car.seg = findSegment(z); car.seg.cars.push(car); cars.push(car);
    }
  }
  const findSegment = (z) => segments[Math.floor(wrap(z, trackLength) / SEG) % segments.length];

  // ---------- state ----------
  const S = {
    mode: 'title',     // title | countdown | play | over
    position: 0, playerX: 0, speed: 0, nitro: 60, nitroOn: false,
    time: START_TIME, score: 0, combo: 1, comboT: 0, best: +(localStorage.getItem('neon-best') || 0),
    dist: 0, top: 0, near: 0, cells: 0, nextCheck: CHECK_EVERY,
    shake: 0, steer: 0, skyOffset: 0, countdown: 0, auto: true, t: 0, braking: false,
  };
  // render layers (all on in the game; the dev video switches them on one by one)
  const VIS = { bg: true, neon: true, sprites: true, cars: true, fx: true };
  const keys = { left: false, right: false, up: false, down: false, nitro: false };
  let particles = [];

  function resetRace() {
    S.position = 0; S.playerX = 0; S.speed = 0; S.nitro = 60; S.nitroOn = false;
    S.time = START_TIME; S.score = 0; S.combo = 1; S.comboT = 0; S.dist = 0; S.top = 0; S.near = 0; S.cells = 0;
    S.nextCheck = CHECK_EVERY; S.shake = 0; particles = [];
    segments.forEach((s) => s.items.forEach((it) => (it.taken = false)));
    seed = 4242; resetCars();
  }

  // ---------- update ----------
  function update(dt) {
    S.t += dt;
    const ctl = S.auto ? autopilot() : keys;
    const playing = S.mode === 'play' || S.mode === 'title';
    const pSeg = findSegment(S.position + playerZ);
    const speedPct = S.speed / MAX_SPEED;
    const dx = dt * 2 * Math.min(speedPct, 1);

    // nitro
    const wantNitro = playing && ctl.nitro && S.nitro > 0 && S.speed > MAX_SPEED * 0.3;
    if (wantNitro && !S.nitroOn) { Sound.nitroKick(); flash(); }
    S.nitroOn = wantNitro;
    if (S.nitroOn) S.nitro = Math.max(0, S.nitro - dt * 28);
    else S.nitro = Math.min(100, S.nitro + dt * 2.5);

    const oldPos = S.position;
    S.position = wrap(S.position + dt * S.speed, trackLength);
    if (S.position < oldPos) segments.forEach((s) => s.items.forEach((it) => (it.taken = false)));   // new lap

    // steering + centrifugal drift on curves
    let steer = 0;
    if (playing && ctl.left) steer = -1; else if (playing && ctl.right) steer = 1;
    S.playerX += steer * dx;
    S.steer = lerp(S.steer, steer, dt * 8);
    S.playerX -= dx * Math.min(speedPct, 1.2) * pSeg.curve * CENTRIFUGAL;

    // throttle
    S.braking = playing && ctl.down;
    if (S.mode === 'over' || S.mode === 'countdown') S.speed += (S.mode === 'over' ? DECEL * 1.5 : 0) * dt;
    else if (ctl.down) S.speed += BRAKE * dt;
    else if (ctl.up) S.speed += ACCEL * (S.nitroOn ? 2.2 : 1) * dt;
    else S.speed += DECEL * dt;

    if (Math.abs(S.playerX) > 1 && S.speed > OFF_LIMIT) {
      S.speed += OFF_DECEL * dt;
      if (Math.random() < 0.6) dust();
      S.shake = Math.max(S.shake, 3);
    }
    const top = S.nitroOn ? MAX_SPEED * NITRO_MAX : MAX_SPEED;
    if (S.speed > top) S.speed = Math.max(top, S.speed - MAX_SPEED * 0.7 * dt);
    S.speed = Math.max(0, S.speed);
    S.playerX = clamp(S.playerX, -2.6, 2.6);

    // camera FOV kick on nitro (feels faster)
    const targetDepth = BASE_DEPTH * (S.nitroOn ? 0.78 : 1 - Math.min(speedPct, 1) * 0.08);
    camDepth = lerp(camDepth, targetDepth, dt * 4);

    // sky parallax follows the curve
    S.skyOffset += pSeg.curve * speedPct * dt * 0.012;
    S.skyOffset *= 1 - dt * 0.15;

    updateCars(dt);
    if (S.mode !== 'over') collide(pSeg, dt);

    // scoring / timer
    if (S.mode === 'play') {
      S.dist += dt * S.speed / SEG * 5;          // 1 segment ~ 5 m
      S.score += dt * S.speed / SEG * 0.5 * (S.nitroOn ? 2 : 1);
      S.top = Math.max(S.top, kmh());
      S.time -= dt;
      if (S.comboT > 0 && (S.comboT -= dt) <= 0) S.combo = 1;
      const idx = Math.floor((S.position + playerZ) / SEG);
      if (idx >= S.nextCheck && idx < S.nextCheck + 20) {
        S.time += CHECK_BONUS; S.nextCheck += CHECK_EVERY;
        if (S.nextCheck >= segments.length) S.nextCheck = CHECK_EVERY;
        centerMsg('CHECKPOINT +' + CHECK_BONUS + 's', true); Sound.checkpoint(); flash();
      }
      if (S.time <= 0) { S.time = 0; endRace(); }
    }

    // effects
    S.shake = Math.max(0, S.shake - dt * 30);
    if (S.nitroOn) for (let i = 0; i < 3; i++) exhaust();
    particles.forEach((p) => { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.g || 0) * dt; p.life -= dt; });
    particles = particles.filter((p) => p.life > 0);

    Sound.engine(speedPct, S.nitroOn, Sound.ready && S.mode !== 'title');
  }

  function updateCars(dt) {
    const pz = S.position + playerZ;
    for (const car of cars) {
      car.timer -= dt;
      if (car.timer < 0) { car.timer = 3 + rnd() * 5; if (rnd() < 0.5) car.target = pick(LANES); }
      car.offset = lerp(car.offset, car.target, dt * 1.2);
      car.z = wrap(car.z + dt * car.speed, trackLength);
      const seg = findSegment(car.z);
      if (seg !== car.seg) { car.seg.cars.splice(car.seg.cars.indexOf(car), 1); seg.cars.push(car); car.seg = seg; }
      // distance from player along the track, in (-L/2, L/2]
      let rel = car.z - pz; if (rel > trackLength / 2) rel -= trackLength; if (rel < -trackLength / 2) rel += trackLength;
      // near miss: the car just went behind us, close but no contact
      if (S.mode === 'play' && car.rel > 0 && rel <= 0 && !car.missed) {
        const gap = Math.abs(car.offset - S.playerX);
        if (gap < CAR_W * 1.9 && gap > CAR_W * 0.9 && S.speed > MAX_SPEED * 0.55) nearMiss();
      }
      if (rel > SEG * 4) car.missed = false;
      car.rel = rel;
    }
  }

  function collide(pSeg, dt) {
    // traffic
    for (const car of cars) {
      if (Math.abs(car.rel) < SEG * 0.9 && S.speed > car.speed && overlap(S.playerX, CAR_W * 0.9, car.offset, CAR_W * 0.9)) {
        S.speed = car.speed * 0.55;
        S.position = wrap(car.z - playerZ - SEG * 0.9, trackLength);
        car.missed = true;
        crash(); break;
      }
    }
    // energy cells
    for (const it of pSeg.items) {
      if (!it.taken && overlap(S.playerX, CAR_W, it.offset, 0.28)) {
        it.taken = true;
        S.cells++; S.nitro = Math.min(100, S.nitro + 14);
        bump(150, '#00e5ff', 'CELL');
        Sound.pickup(S.combo);
        burst(W / 2 + (it.offset - S.playerX) * W * 0.4, H * 0.78, '#00e5ff', 22);
      }
    }
  }

  function bump(base, color, label) {
    if (S.mode !== 'play') return;
    const pts = base * S.combo;
    S.score += pts;
    popup(`${label} +${pts}`, color);
    S.combo = Math.min(S.combo + 1, 9); S.comboT = 3;
  }
  function nearMiss() { S.near++; S.nitro = Math.min(100, S.nitro + 10); bump(250, '#ff4fd8', 'NEAR MISS'); Sound.nearMiss(); S.shake = 6; }
  function crash() {
    S.shake = 22; S.combo = 1; S.comboT = 0;
    Sound.crash(); flash(true);
    burst(W / 2, H * 0.8, '#fff36b', 40); burst(W / 2, H * 0.8, '#ff7a2b', 30);
    if (S.mode === 'play') popup('CRASH!', '#ff4d6d');
  }

  // ---------- autopilot (attract mode + recording) ----------
  function autopilot() {
    const ahead = cars.filter((c) => c.rel > -SEG * 0.5 && c.rel < SEG * 40);
    const pIdx = Math.floor((S.position + playerZ) / SEG);
    let best = S.playerX, bestCost = Infinity;
    for (const lane of LANES) {
      let cost = Math.abs(lane - S.playerX) * 0.6;
      for (const c of ahead) if (Math.abs(c.offset - lane) < CAR_W * 1.2) cost += 30 / (c.rel / SEG + 2);
      for (let i = 1; i < 30; i++) for (const it of segments[(pIdx + i) % segments.length].items) if (!it.taken && Math.abs(it.offset - lane) < 0.3) cost -= 0.25;
      if (cost < bestCost) { bestCost = cost; best = lane; }
    }
    // pull toward the chosen lane, leaning into curves
    const curve = findSegment(S.position + playerZ + SEG * 6).curve;
    const target = best + curve * 0.02;
    const blocked = ahead.some((c) => c.rel > 0 && c.rel < SEG * 18 && Math.abs(c.offset - S.playerX) < CAR_W * 1.1);
    return {
      left: S.playerX > target + 0.04, right: S.playerX < target - 0.04,
      up: true, down: false,
      nitro: !blocked && S.nitro > 35 && Math.abs(curve) < 3,
    };
  }

  // ---------- particles ----------
  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (200 + Math.random() * 700) * (W / 1920);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 250 * (W / 1920), g: 1400 * (W / 1920), life: 0.4 + Math.random() * 0.5, max: 0.9, size: (3 + Math.random() * 5) * (W / 1920), color });
    }
  }
  function exhaust() {
    const cw = W * 0.26, by = H * 0.96;
    for (const side of [-1, 1]) particles.push({ x: W / 2 + side * cw * 0.28 + S.steer * cw * 0.05, y: by - cw * 0.06, vx: (Math.random() - 0.5) * 80, vy: 250 + Math.random() * 300, life: 0.25, max: 0.25, size: (6 + Math.random() * 8) * (W / 1920), color: Math.random() < 0.5 ? '#00e5ff' : '#7a5cff' });
  }
  function dust() { particles.push({ x: W / 2 + (Math.random() - 0.5) * W * 0.25, y: H * 0.95, vx: (Math.random() - 0.5) * 300, vy: -100 - Math.random() * 200, life: 0.5, max: 0.5, size: (8 + Math.random() * 14) * (W / 1920), color: '#7a4cff' }); }

  // ---------- projection ----------
  function project(p, camX, camY, camZ) {
    p.camera.x = 0 - camX; p.camera.y = p.world.y - camY; p.camera.z = p.world.z - camZ;
    p.screen.scale = camDepth / p.camera.z;
    p.screen.x = Math.round(W / 2 + p.screen.scale * p.camera.x * W / 2);
    p.screen.y = Math.round(H / 2 - p.screen.scale * p.camera.y * H / 2);
    p.screen.w = Math.round(p.screen.scale * ROAD_W * W / 2);
  }

  // ---------- backdrop (pre-rendered layers) ----------
  let sky, stars = [], mountains = [];
  function buildBackdrop() {
    sky = ctx.createLinearGradient(0, 0, 0, H * 0.62);
    sky.addColorStop(0, '#05010f'); sky.addColorStop(0.45, '#1a0436'); sky.addColorStop(0.78, '#5a0a6e'); sky.addColorStop(1, '#ff2b8a');
    seed = 99;
    stars = Array.from({ length: 160 }, () => ({ x: rnd(), y: rnd() * 0.45, r: rnd() * 1.6 + 0.3, tw: rnd() * 6 }));
    mountains = [0, 1].map((layer) => {
      const pts = []; let y = 0.5;
      for (let i = 0; i <= 64; i++) { y = clamp(y + (rnd() - 0.5) * (layer ? 0.5 : 0.35), 0.1, 1); pts.push(i % 8 === 0 ? 0.15 + rnd() * 0.2 : y); }
      return pts;
    });
  }

  function drawBackground(horizon) {
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, horizon + 2);
    // stars
    for (const s of stars) {
      ctx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(S.t * 1.5 + s.tw));
      ctx.fillStyle = '#fff';
      ctx.fillRect(((s.x - S.skyOffset * 0.2) % 1 + 1) % 1 * W, s.y * H, s.r * (W / 1920) * 2, s.r * (W / 1920) * 2);
    }
    ctx.globalAlpha = 1;

    // striped synthwave sun
    const r = H * 0.27, cx = W / 2 - S.skyOffset * W * 0.6, cy = horizon - r * 0.62;
    const glow = ctx.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 1.7);
    glow.addColorStop(0, 'rgba(255,61,138,.45)'); glow.addColorStop(1, 'rgba(255,61,138,0)');
    ctx.fillStyle = glow; ctx.fillRect(cx - r * 1.7, cy - r * 1.7, r * 3.4, r * 3.4);
    const sg = ctx.createLinearGradient(0, cy - r, 0, cy + r);
    sg.addColorStop(0, '#fff36b'); sg.addColorStop(0.45, '#ff8a3d'); sg.addColorStop(1, '#ff1e8a');
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = sg; ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r + 2, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#3a0757';
    for (let i = 0; i < 9; i++) {
      const y = cy + r * 0.05 + i * r * 0.11 + ((S.t * r * 0.08) % (r * 0.11));
      const hh = r * 0.01 + i * r * 0.012;
      ctx.fillRect(cx - r, y, r * 2, hh);
    }
    ctx.restore();

    // two wireframe mountain layers (parallax)
    mountains.forEach((pts, layer) => {
      const base = horizon, amp = H * (layer ? 0.11 : 0.16), span = W * 1.6, off = ((-S.skyOffset * W * (layer ? 1.2 : 0.8)) % span + span) % span;
      ctx.beginPath(); ctx.moveTo(-span + off, base);
      for (let rep = -1; rep <= 1; rep++) pts.forEach((p, i) => ctx.lineTo(off + rep * span + (i / 64) * span, base - p * amp));
      ctx.lineTo(W + span, base); ctx.closePath();
      ctx.fillStyle = layer ? '#14032b' : '#0c0220'; ctx.fill();
      ctx.lineWidth = Math.max(1, W / 960); ctx.strokeStyle = layer ? 'rgba(0,229,255,.7)' : 'rgba(255,43,214,.55)'; ctx.stroke();
    });
    // horizon glow line
    const hg = ctx.createLinearGradient(0, horizon - H * 0.03, 0, horizon + H * 0.02);
    hg.addColorStop(0, 'rgba(255,43,214,0)'); hg.addColorStop(0.6, 'rgba(255,43,214,.55)'); hg.addColorStop(1, 'rgba(255,43,214,0)');
    ctx.fillStyle = hg; ctx.fillRect(0, horizon - H * 0.03, W, H * 0.05);
  }

  // ---------- road drawing ----------
  const FOG = '#14042a';
  function fogAmount(n) { const d = n / DRAW; return 1 - 1 / Math.exp(d * d * 4.2); }

  function quad(x1, y1, w1, x2, y2, w2, color) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x1 - w1, y1); ctx.lineTo(x2 - w2, y2); ctx.lineTo(x2 + w2, y2); ctx.lineTo(x1 + w1, y1); ctx.closePath(); ctx.fill();
  }

  function drawSegment(seg, n) {
    const p1 = seg.p1.screen, p2 = seg.p2.screen, fog = fogAmount(n);
    if (!VIS.neon) {   // plain "first version" of the road
      ctx.fillStyle = seg.dark ? '#2f8a3a' : '#3a9a44'; ctx.fillRect(0, p2.y, W, p1.y - p2.y + 1);
      quad(p1.x, p1.y, p1.w * 1.12, p2.x, p2.y, p2.w * 1.12, seg.dark ? '#d33' : '#eee');
      quad(p1.x, p1.y, p1.w, p2.x, p2.y, p2.w, seg.dark ? '#5a5a5a' : '#646464');
      if (seg.dark) for (const lx of [-1 / 3, 1 / 3]) quad(p1.x + lx * 2 * p1.w, p1.y, p1.w / 40, p2.x + lx * 2 * p2.w, p2.y, p2.w / 40, '#fff');
      return;
    }
    // ground band
    ctx.fillStyle = seg.dark ? '#090214' : '#0c031b';
    ctx.fillRect(0, p2.y, W, p1.y - p2.y + 1);
    // ground grid (vertical lines converge to the horizon, horizontal every 4 segments)
    if (n < DRAW * 0.7) {
      ctx.globalAlpha = (1 - fog) * 0.9;
      ctx.strokeStyle = '#7a2bff'; ctx.lineWidth = Math.max(1, p1.w / 260);
      ctx.beginPath();
      for (let k = 2; k <= 14; k++) for (const side of [-1, 1]) {
        const ox = side * k * 0.75;
        ctx.moveTo(p1.x + ox * p1.w, p1.y); ctx.lineTo(p2.x + ox * p2.w, p2.y);
      }
      if (seg.index % 4 === 0) { ctx.moveTo(0, p1.y); ctx.lineTo(W, p1.y); }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // road + neon edges + rumble + lanes
    const rumble = p1.w / 9, rumble2 = p2.w / 9;
    quad(p1.x, p1.y, p1.w + rumble, p2.x, p2.y, p2.w + rumble2, seg.dark ? '#ff2bd6' : '#2a0a4a');
    quad(p1.x, p1.y, p1.w + rumble * 0.25, p2.x, p2.y, p2.w + rumble2 * 0.25, '#00e5ff');
    quad(p1.x, p1.y, p1.w, p2.x, p2.y, p2.w, seg.dark ? '#160829' : '#1b0b33');
    if (seg.dark) {
      const lw1 = p1.w / 40, lw2 = p2.w / 40;
      for (const lx of [-1 / 3, 1 / 3]) quad(p1.x + lx * 2 * p1.w, p1.y, lw1, p2.x + lx * 2 * p2.w, p2.y, lw2, '#d8f7ff');
    }
    // reflective sheen on the asphalt
    if (n < 60) {
      ctx.globalAlpha = 0.06 * (1 - n / 60);
      quad(p1.x, p1.y, p1.w * 0.5, p2.x, p2.y, p2.w * 0.5, '#ff2bd6');
      ctx.globalAlpha = 1;
    }
    if (fog > 0.01) { ctx.globalAlpha = fog; ctx.fillStyle = FOG; ctx.fillRect(0, p2.y, W, p1.y - p2.y + 1); ctx.globalAlpha = 1; }
  }

  // ---------- sprites (all vector, no images) ----------
  function drawPalm(x, yb, h, flip) {
    const w = h * 0.7, d = flip ? -1 : 1, tx = x + d * w * 0.18, ty = yb - h;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#2b0d4a'; ctx.lineWidth = Math.max(1, h * 0.045);
    ctx.beginPath(); ctx.moveTo(x, yb); ctx.quadraticCurveTo(x - d * w * 0.12, yb - h * 0.55, tx, ty); ctx.stroke();
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.48, len = w * (0.55 + (i % 2) * 0.12);
      const ex = tx + Math.cos(a) * len, ey = ty + Math.sin(a) * len * 0.45 + len * 0.42;
      const cx = tx + Math.cos(a) * len * 0.55, cy = ty + Math.sin(a) * len * 0.6 - len * 0.05;
      ctx.lineWidth = Math.max(1, h * 0.035); ctx.strokeStyle = '#1d0836';
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo(cx, cy, ex, ey); ctx.stroke();
      ctx.lineWidth = Math.max(1, h * 0.008); ctx.strokeStyle = '#ff4fd8';
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo(cx, cy, ex, ey); ctx.stroke();
    }
  }
  function drawPole(x, yb, h) {
    ctx.strokeStyle = '#3a2a5a'; ctx.lineWidth = Math.max(1, h * 0.03);
    ctx.beginPath(); ctx.moveTo(x, yb); ctx.lineTo(x, yb - h); ctx.stroke();
    const g = ctx.createRadialGradient(x, yb - h, 0, x, yb - h, h * 0.28);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.15, 'rgba(0,229,255,.9)'); g.addColorStop(1, 'rgba(0,229,255,0)');
    ctx.fillStyle = g; ctx.fillRect(x - h * 0.3, yb - h * 1.3, h * 0.6, h * 0.6);
  }
  function drawSign(x, yb, w, text, color) {
    const h = w * 0.5, top = yb - w * 1.05;
    ctx.fillStyle = '#1a0f2e'; ctx.fillRect(x - w * 0.34, top + h, w * 0.04, yb - top - h); ctx.fillRect(x + w * 0.3, top + h, w * 0.04, yb - top - h);
    ctx.fillStyle = 'rgba(8,2,20,.92)'; ctx.fillRect(x - w / 2, top, w, h);
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, w * 0.02); ctx.shadowColor = color; ctx.shadowBlur = w * 0.06;
    ctx.strokeRect(x - w / 2, top, w, h);
    ctx.fillStyle = color; ctx.font = `900 ${Math.max(6, h * (text.length > 5 ? 0.34 : 0.5))}px Orbitron, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, top + h / 2 + h * 0.03);
    ctx.restore();
  }
  function drawCrystal(x, yb, h) {
    const w = h * 0.4;
    ctx.fillStyle = '#1a0838'; ctx.strokeStyle = 'rgba(0,229,255,.8)'; ctx.lineWidth = Math.max(1, h * 0.012);
    ctx.beginPath(); ctx.moveTo(x - w / 2, yb); ctx.lineTo(x - w * 0.15, yb - h); ctx.lineTo(x + w * 0.2, yb - h * 0.75); ctx.lineTo(x + w / 2, yb); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  function drawGate(seg) {
    const p = seg.p1.screen, w = p.w * 1.25, h = p.w * 0.9, yb = p.y;
    ctx.save();
    ctx.lineWidth = Math.max(2, p.w * 0.035); ctx.strokeStyle = '#fff36b'; ctx.shadowColor = '#ffb300'; ctx.shadowBlur = p.w * 0.08;
    ctx.beginPath(); ctx.moveTo(p.x - w, yb); ctx.lineTo(p.x - w, yb - h); ctx.lineTo(p.x + w, yb - h); ctx.lineTo(p.x + w, yb); ctx.stroke();
    ctx.fillStyle = '#fff36b'; ctx.font = `900 ${Math.max(6, p.w * 0.16)}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText('CHECKPOINT', p.x, yb - h - p.w * 0.04);
    ctx.restore();
  }
  function drawOrb(x, yb, r) {
    const y = yb - r * 2.2 - Math.sin(S.t * 5 + x * 0.01) * r * 0.4;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, '#9ffcff'); g.addColorStop(0.5, 'rgba(0,229,255,.5)'); g.addColorStop(1, 'rgba(0,229,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.beginPath(); ctx.ellipse(x, y, r * 1.3, r * 0.45, S.t * 2, 0, Math.PI * 2); ctx.stroke();
  }
  // rear view of a car; (cx, by) = bottom centre, w = width in px
  function drawCar(cx, by, w, color, player) {
    const h = w * 0.52;
    ctx.save(); ctx.translate(cx, by);
    if (player) ctx.rotate(S.steer * 0.035);
    // shadow + underglow
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.ellipse(0, 0, w * 0.56, h * 0.12, 0, 0, Math.PI * 2); ctx.fill();
    const ug = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.6);
    ug.addColorStop(0, player ? 'rgba(0,229,255,.55)' : color + '66'); ug.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ug; ctx.beginPath(); ctx.ellipse(0, 0, w * 0.7, h * 0.22, 0, 0, Math.PI * 2); ctx.fill();
    // wheels
    ctx.fillStyle = '#05020a';
    ctx.fillRect(-w * 0.47, -h * 0.2, w * 0.15, h * 0.22); ctx.fillRect(w * 0.32, -h * 0.2, w * 0.15, h * 0.22);
    // body
    const bg = ctx.createLinearGradient(0, -h * 0.62, 0, 0);
    bg.addColorStop(0, player ? '#5a2a9a' : color); bg.addColorStop(0.5, player ? '#2a0f55' : shade(color)); bg.addColorStop(1, '#0a0418');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-w * 0.5, -h * 0.12); ctx.lineTo(-w * 0.48, -h * 0.55); ctx.quadraticCurveTo(-w * 0.46, -h * 0.64, -w * 0.36, -h * 0.64);
    ctx.lineTo(w * 0.36, -h * 0.64); ctx.quadraticCurveTo(w * 0.46, -h * 0.64, w * 0.48, -h * 0.55); ctx.lineTo(w * 0.5, -h * 0.12); ctx.closePath(); ctx.fill();
    // cabin + glass
    ctx.fillStyle = player ? '#1a0b33' : '#120720';
    ctx.beginPath(); ctx.moveTo(-w * 0.34, -h * 0.64); ctx.lineTo(-w * 0.24, -h); ctx.lineTo(w * 0.24, -h); ctx.lineTo(w * 0.34, -h * 0.64); ctx.closePath(); ctx.fill();
    const gl = ctx.createLinearGradient(-w * 0.2, -h, w * 0.2, -h * 0.68);
    gl.addColorStop(0, '#2a1a5a'); gl.addColorStop(0.5, '#6be8ff'); gl.addColorStop(0.55, '#1a1040'); gl.addColorStop(1, '#0a0620');
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.moveTo(-w * 0.29, -h * 0.68); ctx.lineTo(-w * 0.21, -h * 0.95); ctx.lineTo(w * 0.21, -h * 0.95); ctx.lineTo(w * 0.29, -h * 0.68); ctx.closePath(); ctx.fill();
    // rear wing
    ctx.fillStyle = player ? '#120626' : '#0a0418';
    ctx.fillRect(-w * 0.36, -h * 0.66, w * 0.03, h * 0.1); ctx.fillRect(w * 0.33, -h * 0.66, w * 0.03, h * 0.1);
    ctx.fillStyle = player ? '#3a1a70' : shade(color);
    ctx.beginPath(); ctx.moveTo(-w * 0.5, -h * 0.74); ctx.lineTo(w * 0.5, -h * 0.74); ctx.lineTo(w * 0.46, -h * 0.66); ctx.lineTo(-w * 0.46, -h * 0.66); ctx.closePath(); ctx.fill();
    if (player) { ctx.fillStyle = '#00e5ff'; ctx.fillRect(-w * 0.5, -h * 0.75, w, h * 0.012); }
    // tail light bar (glows)
    const lit = player && S.braking;
    ctx.save();
    ctx.shadowColor = '#ff1e5a'; ctx.shadowBlur = w > 60 ? w * (lit ? 0.18 : 0.08) : 0;
    ctx.fillStyle = lit ? '#ff6b8a' : '#ff1e5a';
    ctx.fillRect(-w * 0.45, -h * 0.47, w * 0.9, h * 0.08);
    ctx.fillStyle = '#ffd0dc'; ctx.fillRect(-w * 0.43, -h * 0.455, w * 0.12, h * 0.05); ctx.fillRect(w * 0.31, -h * 0.455, w * 0.12, h * 0.05);
    ctx.restore();
    // plate + exhausts
    ctx.fillStyle = player ? '#fff36b' : '#ddd'; ctx.fillRect(-w * 0.09, -h * 0.3, w * 0.18, h * 0.09);
    if (player && w > 100) { ctx.fillStyle = '#1a0b33'; ctx.font = `800 ${h * 0.065}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('JS-60', 0, -h * 0.255); }
    ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(-w * 0.28, -h * 0.13, w * 0.035, 0, 7); ctx.arc(w * 0.28, -h * 0.13, w * 0.035, 0, 7); ctx.fill();
    // nitro flames
    if (player && S.nitroOn) {
      ctx.globalCompositeOperation = 'lighter';
      for (const side of [-1, 1]) {
        const fl = h * (0.35 + Math.random() * 0.35);
        const fg = ctx.createLinearGradient(0, -h * 0.13, 0, -h * 0.13 + fl);
        fg.addColorStop(0, '#ffffff'); fg.addColorStop(0.3, '#6be8ff'); fg.addColorStop(1, 'rgba(60,80,255,0)');
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.moveTo(side * w * 0.28 - w * 0.04, -h * 0.13); ctx.lineTo(side * w * 0.28, -h * 0.13 + fl); ctx.lineTo(side * w * 0.28 + w * 0.04, -h * 0.13); ctx.closePath(); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }
  const shade = (hex) => { const n = parseInt(hex.slice(1), 16); const f = 0.45; return `rgb(${(n >> 16 & 255) * f | 0},${(n >> 8 & 255) * f | 0},${(n & 255) * f | 0})`; };

  function drawSprites(seg, n) {
    const p = seg.p1.screen, scale = p.scale, fog = fogAmount(n);
    if (p.y < 0 || scale <= 0) return;
    const unit = scale * W / 2;   // px per world unit
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, seg.clip); ctx.clip();
    ctx.globalAlpha = 1 - fog * 0.85;
    if (VIS.sprites) for (const s of seg.sprites) {
      const x = p.x + s.offset * p.w;
      if (s.type === 'palm') drawPalm(x, p.y, 1900 * unit, s.flip);
      else if (s.type === 'pole') drawPole(x, p.y, 1500 * unit);
      else if (s.type === 'sign') drawSign(x, p.y, 1500 * unit, s.text, s.color);
      else if (s.type === 'crystal') drawCrystal(x, p.y, 900 * s.h * unit);
      else if (s.type === 'gate') drawGate(seg);
    }
    if (VIS.sprites) for (const it of seg.items) if (!it.taken) drawOrb(p.x + it.offset * p.w, p.y, 110 * unit);
    if (VIS.cars) for (const car of seg.cars) {
      // place the car between p1 and p2 by its exact z for smooth motion
      const pct = (wrap(car.z, trackLength) % SEG) / SEG;
      const sx = lerp(seg.p1.screen.x, seg.p2.screen.x, pct), sy = lerp(seg.p1.screen.y, seg.p2.screen.y, pct), sw = lerp(seg.p1.screen.w, seg.p2.screen.w, pct);
      drawCar(sx + car.offset * sw, sy, CAR_W * sw, car.color, false);
    }
    ctx.restore();
  }

  function drawSpeedLines(pct) {
    if (pct < 0.75) return;
    const k = (pct - 0.75) / 0.5, n = Math.floor(30 * k) + 6;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = S.nitroOn ? 'rgba(120,240,255,.5)' : 'rgba(255,255,255,.18)';
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r0 = (0.35 + Math.random() * 0.4) * W, len = (0.08 + Math.random() * 0.2) * W * k;
      ctx.lineWidth = (1 + Math.random() * 2.5) * (W / 1920);
      ctx.beginPath(); ctx.moveTo(W / 2 + Math.cos(a) * r0, H * 0.45 + Math.sin(a) * r0 * 0.6); ctx.lineTo(W / 2 + Math.cos(a) * (r0 + len), H * 0.45 + Math.sin(a) * (r0 + len) * 0.6); ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- frame ----------
  function render() {
    const base = findSegment(S.position);
    const basePct = (S.position % SEG) / SEG;
    const pSeg = findSegment(S.position + playerZ);
    const pPct = ((S.position + playerZ) % SEG) / SEG;
    const playerY = lerp(pSeg.p1.world.y, pSeg.p2.world.y, pPct);
    const camY = playerY + CAM_H;

    ctx.save();
    if (S.shake > 0) ctx.translate((Math.random() - 0.5) * S.shake * (W / 1920), (Math.random() - 0.5) * S.shake * (W / 1920));

    // horizon height follows the hill slope a little
    const horizon = H / 2 - (lerp(base.p1.world.y, base.p2.world.y, basePct) - playerY) * 0 + H * 0.02;
    if (VIS.bg) drawBackground(horizon); else { ctx.fillStyle = VIS.neon ? '#05010d' : '#6ec6ff'; ctx.fillRect(0, 0, W, horizon); }
    ctx.fillStyle = '#0c031b'; ctx.fillRect(0, horizon, W, H - horizon);

    let maxy = H, x = 0, dx = -(base.curve * basePct);
    const visible = [];
    for (let n = 0; n < DRAW; n++) {
      const seg = segments[(base.index + n) % segments.length];
      const looped = seg.index < base.index;
      const camZ = S.position - (looped ? trackLength : 0);
      seg.clip = maxy;
      project(seg.p1, S.playerX * ROAD_W - x, camY, camZ);
      project(seg.p2, S.playerX * ROAD_W - x - dx, camY, camZ);
      x += dx; dx += seg.curve;
      visible.push([seg, n]);
      if (seg.p1.camera.z <= camDepth || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxy) { seg.hidden = true; continue; }
      seg.hidden = false;
      drawSegment(seg, n);
      maxy = seg.p1.screen.y;
    }
    // sprites back to front
    for (let i = visible.length - 1; i > 0; i--) {
      const [seg, n] = visible[i];
      if (seg.p1.camera.z > camDepth) drawSprites(seg, n);
    }

    if (VIS.fx) drawSpeedLines(S.speed / MAX_SPEED);

    // player car (bounces a bit with speed and on rough ground)
    const pct = S.speed / MAX_SPEED;
    const bounce = (Math.random() - 0.5) * pct * (Math.abs(S.playerX) > 1 ? 10 : 2.5) * (W / 1920);
    if (VIS.cars) drawCar(W / 2, H * 0.965 + bounce, W * 0.26, '#7a2bff', true);

    // particles
    ctx.globalCompositeOperation = 'lighter';
    if (VIS.fx) for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  // ---------- HUD / DOM ----------
  const $ = (id) => document.getElementById(id);
  const kmh = () => Math.round(S.speed / MAX_SPEED * 240);
  let lastHud = 0;
  function hud() {
    if (S.t - lastHud < 0.05) return; lastHud = S.t;
    const k = kmh();
    $('hSpeed').textContent = k;
    $('hSpeedBar').style.width = Math.min(100, k / (240 * NITRO_MAX) * 100) + '%';
    $('hNitro').style.width = S.nitro + '%';
    $('hNitro').parentElement.classList.toggle('full', S.nitro >= 99);
    $('hTime').textContent = Math.ceil(S.time);
    $('hTime').classList.toggle('low', S.time < 10 && S.mode === 'play');
    $('hScore').textContent = Math.floor(S.score).toLocaleString('en-US');
    $('hBest').textContent = Math.floor(Math.max(S.best, S.score)).toLocaleString('en-US');
    $('hCombo').textContent = S.combo > 1 ? `COMBO x${S.combo}` : '';
  }
  function popup(text, color) {
    const el = document.createElement('div');
    el.className = 'pop'; el.textContent = text; el.style.color = color;
    el.style.left = (50 + (Math.random() - 0.5) * 16) + '%'; el.style.top = (58 + (Math.random() - 0.5) * 8) + '%';
    $('fx').appendChild(el); setTimeout(() => el.remove(), 1150);
  }
  function centerMsg(text, small) {
    const c = $('center'); c.innerHTML = '';
    const el = document.createElement('span'); el.className = 'msg' + (small ? ' small' : ''); el.textContent = text;
    c.appendChild(el);
  }
  function flash(red) {
    const f = $('flash'); f.className = ''; void f.offsetWidth; f.className = 'on' + (red ? ' red' : '');
  }

  // ---------- flow ----------
  function startRace() {
    Sound.start();
    $('title').classList.add('hidden'); $('over').classList.add('hidden'); $('hud').classList.remove('hidden');
    resetRace();
    S.auto = !!window.__driveAuto; S.mode = 'countdown'; S.countdown = 3.2;
    let n = 3;
    const tick = () => {
      if (n > 0) { centerMsg(String(n)); Sound.beep(false); n--; setTimeout(tick, 800); }
      else { centerMsg('GO!'); Sound.beep(true); S.mode = 'play'; flash(); }
    };
    tick();
  }
  function endRace() {
    S.mode = 'over'; Sound.gameOver();
    const fin = Math.floor(S.score), isBest = fin > S.best;
    if (isBest) { S.best = fin; localStorage.setItem('neon-best', fin); }
    $('rDist').textContent = (S.dist / 1000).toFixed(2) + ' km';
    $('rTop').textContent = S.top + ' km/h';
    $('rNear').textContent = S.near; $('rCells').textContent = S.cells;
    $('rScore').textContent = fin.toLocaleString('en-US');
    $('rNew').classList.toggle('hidden', !isBest);
    setTimeout(() => { if (S.mode === 'over') { $('over').classList.remove('hidden'); } }, 1200);
  }

  // ---------- input ----------
  const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'nitro' };
  addEventListener('keydown', (e) => {
    if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
    if (e.code === 'Enter' && (S.mode === 'title' || (S.mode === 'over' && !$('over').classList.contains('hidden')))) startRace();
    if (e.code === 'KeyM') { Sound.start(); popup(Sound.toggleMusic() ? 'MUSIC ON' : 'MUSIC OFF', '#8ff7ff'); }
  });
  addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });
  $('btnStart').addEventListener('click', startRace);
  $('btnAgain').addEventListener('click', startRace);
  // touch: hold left/right half to steer, gas is automatic, button for nitro
  const isTouch = matchMedia('(pointer: coarse)').matches;
  if (isTouch) $('touchNitro').classList.remove('hidden');
  addEventListener('touchstart', (e) => { if (S.mode !== 'play') return; keys.up = true; for (const t of e.touches) { if (t.target.id === 'touchNitro') keys.nitro = true; else if (t.clientX < innerWidth / 2) keys.left = true; else keys.right = true; } }, { passive: true });
  addEventListener('touchend', (e) => { keys.left = keys.right = keys.nitro = false; for (const t of e.touches) { if (t.target.id === 'touchNitro') keys.nitro = true; else if (t.clientX < innerWidth / 2) keys.left = true; else keys.right = true; } }, { passive: true });

  // ---------- loop ----------
  let last = performance.now(), acc = 0;
  function frame(now) {
    acc += Math.min(0.25, (now - last) / 1000); last = now;
    while (acc >= STEP) { update(STEP); acc -= STEP; }
    render(); hud();
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  addEventListener('resize', resize);
  buildTrack(); resize(); resetRace();
  S.mode = 'title'; S.auto = true; S.speed = MAX_SPEED * 0.6;
  requestAnimationFrame(frame);

  // hooks for recording the YouTube video
  window.__drive = {
    get S() { return S; }, start: startRace, setAuto(v) { S.auto = v; window.__driveAuto = v; },
    keys, VIS, get cars() { return cars; }, segCount: () => segments.length,
  };
})();
