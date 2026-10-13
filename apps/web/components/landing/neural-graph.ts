/**
 * The landing-page hero: a codebase drawn as a living 3D neural network.
 *
 * - ~400 "neurons" grouped into lobes (modules), wired to their nearest
 *   neighbours, with a field of dust behind them for depth.
 * - Neurons fire at random. A firing sends signals along its synapses; a
 *   signal that arrives can make the next neuron fire, so activity ripples
 *   through the network in cascades.
 * - When a question is "asked", a path lights up between two lobes — the route
 *   the answer takes through the code.
 * - The camera orbits slowly, follows the pointer, and dollies in as the page
 *   scrolls. Bloom makes the activity glow.
 *
 * Plain three.js, no React. Loaded with a dynamic import so it never touches
 * the server bundle or blocks first paint.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  LineSegments,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

export interface NeuralGraph {
  /** Light up the path for question `index` (lobes from `routes`). */
  trace(index: number, instant?: boolean): void;
  clear(): void;
  dispose(): void;
}

interface Options {
  /** Lobe pairs per question: the answer travels from the first to the second. */
  routes: [number, number][];
  /** prefers-reduced-motion: keep it alive, but calmer and slower. */
  calm: boolean;
}

interface Neuron {
  p: Vector3;
  col: Color;
  size: number;
  lobe: number;
}

interface Synapse {
  to: number;
  edge: number;
}

interface Signal {
  edge: number;
  from: number;
  to: number;
  t: number;
  speed: number;
  /** Signals on the traced answer path are white and never cascade. */
  path: boolean;
}

const BACKGROUND = 0x09090b;

/** Lobes = modules of the codebase. Order matters: demo routes index into it. */
const LOBES = [
  { c: [-3.0, 1.3, 0.4], col: "#8b5cf6", n: 80, s: 1.55 },
  { c: [2.7, 2.0, -1.0], col: "#22d3ee", n: 70, s: 1.45 },
  { c: [0.3, -2.4, 1.1], col: "#34d399", n: 55, s: 1.3 },
  { c: [3.5, -1.5, 1.8], col: "#c4b5fd", n: 60, s: 1.35 },
  { c: [-1.4, -0.6, -3.0], col: "#67e8f9", n: 55, s: 1.35 },
  { c: [-0.2, 1.0, 2.6], col: "#818cf8", n: 50, s: 1.25 },
] as const;

const LOBE_LINKS: [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [0, 5],
  [1, 3],
  [1, 5],
  [2, 3],
  [2, 4],
  [3, 5],
  [4, 1],
];

const POINT_VERT = /* glsl */ `
attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
uniform float uPR;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float depth = -mv.z;
  vColor = aColor;
  vAlpha = aAlpha * clamp(1.25 - (depth - 12.0) / 16.0, 0.2, 1.0);
  gl_PointSize = aSize * uPR * (300.0 / depth);
  gl_Position = projectionMatrix * mv;
}`;

const POINT_FRAG = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5; float d = length(c);
  if (d > 0.5) discard;
  float glow = pow(1.0 - d * 2.0, 2.4);
  float core = smoothstep(0.14, 0.0, d);
  vec3 col = vColor * glow + vec3(1.0) * core * 0.85;
  gl_FragColor = vec4(col, (glow * 0.8 + core) * vAlpha);
}`;

const LINE_VERT = /* glsl */ `
attribute vec3 aColor; attribute float aAlpha;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vColor = aColor;
  vAlpha = aAlpha * clamp(1.25 - (-mv.z - 12.0) / 16.0, 0.15, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const LINE_FRAG = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
void main() { gl_FragColor = vec4(vColor, vAlpha); }`;

/** Deterministic PRNG so the network looks the same on every visit. */
function mulberry32(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createNeuralGraph(
  canvas: HTMLCanvasElement,
  { routes, calm }: Options,
): NeuralGraph {
  const host = canvas.parentElement ?? canvas;
  const speed = calm ? 0.4 : 1;

  // ── renderer + post-processing ────────────────────────────────────────
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  const pr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(pr);
  // The composer's OutputPass converts to sRGB once more, so hand it the
  // background in linear space or the page's #09090b comes out grey.
  renderer.setClearColor(new Color(BACKGROUND).convertSRGBToLinear(), 1);

  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.1, 120);
  camera.position.set(0, 0, 18);
  const group = new Group();
  scene.add(group);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(256, 256), 0.85, 0.45, 0.3);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const rnd = mulberry32(7);
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  // ── neurons ──────────────────────────────────────────────────────────
  const neurons: Neuron[] = [];
  const lobeStart: number[] = [];
  LOBES.forEach((lobe, li) => {
    lobeStart.push(neurons.length);
    for (let i = 0; i < lobe.n; i++) {
      const hub = i === 0;
      const r = hub ? 0 : lobe.s * (0.55 + rnd() * 0.45);
      neurons.push({
        p: new Vector3(
          lobe.c[0] + gauss() * r,
          lobe.c[1] + gauss() * r * 0.85,
          lobe.c[2] + gauss() * r,
        ),
        col: new Color(lobe.col),
        size: hub ? 2.4 : 0.55 + rnd() * 0.75,
        lobe: li,
      });
    }
  });
  const N = neurons.length;

  // ── synapses (k-nearest within a lobe + bridges between lobes) ──────
  const edges: [number, number][] = [];
  const adj: Synapse[][] = neurons.map(() => []);
  const seen = new Set<string>();
  const connect = (a: number, b: number) => {
    if (a === b || a < 0 || b < 0) return;
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    const edge = edges.length;
    edges.push([a, b]);
    adj[a]!.push({ to: b, edge });
    adj[b]!.push({ to: a, edge });
  };
  const nearestIn = (i: number, from: number, to: number, k: number) => {
    const here = neurons[i]!.p;
    const list: [number, number][] = [];
    for (let j = from; j < to; j++) {
      if (j !== i) list.push([here.distanceToSquared(neurons[j]!.p), j]);
    }
    list.sort((x, y) => x[0] - y[0]);
    return list.slice(0, k).map(([, j]) => j);
  };
  LOBES.forEach((lobe, li) => {
    const start = lobeStart[li]!;
    const end = start + lobe.n;
    for (let i = start; i < end; i++) {
      const k = i === start ? 6 : 2 + Math.floor(rnd() * 2);
      for (const j of nearestIn(i, start, end, k)) connect(i, j);
    }
  });
  LOBE_LINKS.forEach(([a, b]) => {
    const A = lobeStart[a]!;
    const B = lobeStart[b]!;
    connect(A, B); // hub ↔ hub: the "module dependency"
    for (let k = 0; k < 4; k++) {
      const i = A + Math.floor(rnd() * LOBES[a]!.n);
      const [j] = nearestIn(i, B, B + LOBES[b]!.n, 1);
      if (j !== undefined) connect(i, j);
    }
  });
  const E = edges.length;
  const edgeLength = edges.map(([a, b]) =>
    neurons[a]!.p.distanceTo(neurons[b]!.p),
  );

  // ── geometry: neurons ─────────────────────────────────────────────────
  const pointMaterial = () =>
    new ShaderMaterial({
      uniforms: { uPR: { value: pr } },
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

  const nPos = new Float32Array(N * 3);
  const nCol = new Float32Array(N * 3);
  const nSize = new Float32Array(N);
  const nAlpha = new Float32Array(N);
  neurons.forEach((n, i) => nPos.set([n.p.x, n.p.y, n.p.z], i * 3));
  const nGeo = new BufferGeometry();
  const nColAttr = new BufferAttribute(nCol, 3);
  const nSizeAttr = new BufferAttribute(nSize, 1);
  const nAlphaAttr = new BufferAttribute(nAlpha, 1);
  nGeo.setAttribute("position", new BufferAttribute(nPos, 3));
  nGeo.setAttribute("aColor", nColAttr);
  nGeo.setAttribute("aSize", nSizeAttr);
  nGeo.setAttribute("aAlpha", nAlphaAttr);
  const nMat = pointMaterial();
  group.add(new Points(nGeo, nMat));

  // ── geometry: synapses ───────────────────────────────────────────────
  const ePos = new Float32Array(E * 6);
  const eCol = new Float32Array(E * 6);
  const eAlpha = new Float32Array(E * 2);
  edges.forEach(([a, b], k) => {
    const pa = neurons[a]!.p;
    const pb = neurons[b]!.p;
    ePos.set([pa.x, pa.y, pa.z, pb.x, pb.y, pb.z], k * 6);
  });
  const eGeo = new BufferGeometry();
  const eColAttr = new BufferAttribute(eCol, 3);
  const eAlphaAttr = new BufferAttribute(eAlpha, 1);
  eGeo.setAttribute("position", new BufferAttribute(ePos, 3));
  eGeo.setAttribute("aColor", eColAttr);
  eGeo.setAttribute("aAlpha", eAlphaAttr);
  const eMat = new ShaderMaterial({
    vertexShader: LINE_VERT,
    fragmentShader: LINE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  group.add(new LineSegments(eGeo, eMat));

  // ── geometry: signals travelling along synapses ─────────────────────
  const MAX_SIGNALS = 420;
  const sPos = new Float32Array(MAX_SIGNALS * 3);
  const sCol = new Float32Array(MAX_SIGNALS * 3);
  const sSize = new Float32Array(MAX_SIGNALS);
  const sAlpha = new Float32Array(MAX_SIGNALS);
  const sGeo = new BufferGeometry();
  const sAttrs = [
    new BufferAttribute(sPos, 3),
    new BufferAttribute(sCol, 3),
    new BufferAttribute(sSize, 1),
    new BufferAttribute(sAlpha, 1),
  ] as const;
  sGeo.setAttribute("position", sAttrs[0]);
  sGeo.setAttribute("aColor", sAttrs[1]);
  sGeo.setAttribute("aSize", sAttrs[2]);
  sGeo.setAttribute("aAlpha", sAttrs[3]);
  const sMat = pointMaterial();
  group.add(new Points(sGeo, sMat));

  // ── dust: a faint field far behind, for depth ───────────────────────
  const D = 320;
  const dPos = new Float32Array(D * 3);
  const dCol = new Float32Array(D * 3);
  const dSize = new Float32Array(D);
  const dAlpha = new Float32Array(D);
  for (let i = 0; i < D; i++) {
    const r = 9 + rnd() * 16;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    dPos.set(
      [
        r * Math.sin(ph) * Math.cos(th),
        r * Math.sin(ph) * Math.sin(th) * 0.6,
        r * Math.cos(ph) - 6,
      ],
      i * 3,
    );
    const tint = rnd() < 0.5 ? [0.55, 0.45, 0.95] : [0.45, 0.8, 0.95];
    dCol.set(tint, i * 3);
    dSize[i] = 0.25 + rnd() * 0.45;
    dAlpha[i] = 0.25 + rnd() * 0.4;
  }
  const dGeo = new BufferGeometry();
  dGeo.setAttribute("position", new BufferAttribute(dPos, 3));
  dGeo.setAttribute("aColor", new BufferAttribute(dCol, 3));
  dGeo.setAttribute("aSize", new BufferAttribute(dSize, 1));
  dGeo.setAttribute("aAlpha", new BufferAttribute(dAlpha, 1));
  const dMat = pointMaterial();
  const dust = new Points(dGeo, dMat);
  scene.add(dust);

  // ── neural activity ──────────────────────────────────────────────────
  const activation = new Float32Array(N);
  const refractory = new Float32Array(N);
  const edgeGlow = new Float32Array(E);
  const twinklePhase = Float32Array.from({ length: N }, () => rnd() * 100);
  const signals: Signal[] = [];
  let spontaneous = 0;

  const send = (from: number, syn: Synapse, path = false) => {
    if (signals.length >= MAX_SIGNALS) return;
    signals.push({
      edge: syn.edge,
      from,
      to: syn.to,
      t: 0,
      speed: (2.6 + Math.random() * 1.6) / edgeLength[syn.edge]!,
      path,
    });
  };

  const fire = (i: number) => {
    if (refractory[i]! > 0) return;
    activation[i] = 1;
    refractory[i] = 0.9 + Math.random() * 0.6;
    for (const syn of adj[i]!) {
      if (Math.random() < 0.55) send(i, syn);
    }
  };

  // ── the traced answer path ──────────────────────────────────────────
  let path: number[] = [];
  let pathIndex = new Map<number, number>();
  let pathEdges = new Set<number>();
  let traceStart = 0;
  let focus = 0;
  let focusTarget = 0;
  let pathPulseTimer = 0;
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  const STEP_MS = 200;

  const bfs = (s: number, t: number): number[] => {
    const prev = new Int32Array(N).fill(-1);
    const queue = [s];
    prev[s] = s;
    while (queue.length) {
      const u = queue.shift()!;
      if (u === t) break;
      for (const { to } of adj[u]!) {
        if (prev[to] === -1) {
          prev[to] = u;
          queue.push(to);
        }
      }
    }
    if (prev[t] === -1) return [s];
    const out = [t];
    let cur = t;
    while (cur !== s) {
      cur = prev[cur]!;
      out.push(cur);
    }
    return out.reverse();
  };
  const edgeBetween = (a: number, b: number) => adj[a]!.find((s) => s.to === b);

  // ── camera: orbit + pointer + scroll ────────────────────────────────
  let rotY = 0.5;
  let mx = 0;
  let my = 0;
  let pmx = 0;
  let pmy = 0;
  let scroll = 0;
  let wide = true;
  const onPointer = (ev: PointerEvent) => {
    mx = (ev.clientX / window.innerWidth - 0.5) * 2;
    my = (ev.clientY / window.innerHeight - 0.5) * 2;
  };
  const onScroll = () => {
    const r = host.getBoundingClientRect();
    scroll = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height)));
  };
  window.addEventListener("pointermove", onPointer, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });

  const white = new Color(1, 1, 1);
  const tmp = new Color();

  const step = (now: number, dt: number) => {
    const t = now / 1000;
    const sdt = dt * speed;

    // spontaneous firing — fewer while an answer is being traced
    spontaneous += sdt * (7 - 5 * focus);
    while (spontaneous >= 1) {
      spontaneous -= 1;
      fire(Math.floor(Math.random() * N));
    }

    // signals travel; arrivals may cascade
    for (let k = signals.length - 1; k >= 0; k--) {
      const s = signals[k]!;
      s.t += sdt * s.speed;
      edgeGlow[s.edge] = Math.max(edgeGlow[s.edge]!, s.path ? 1 : 0.85);
      if (s.t >= 1) {
        signals.splice(k, 1);
        activation[s.to] = Math.min(1, activation[s.to]! + 0.7);
        if (!s.path && Math.random() < 0.42) fire(s.to);
      }
    }

    // keep pulses running along the answer path while it's shown
    const elapsed = now - traceStart;
    const revealed = path.length
      ? Math.min(path.length, Math.floor(elapsed / STEP_MS) + 1)
      : 0;
    if (path.length > 1 && focus > 0.3) {
      pathPulseTimer -= dt;
      if (pathPulseTimer <= 0) {
        pathPulseTimer = 0.18;
        const k = Math.floor(Math.random() * (path.length - 1));
        const syn = edgeBetween(path[k]!, path[k + 1]!);
        if (syn) send(path[k]!, syn, true);
      }
    }

    // decay
    const actDecay = Math.exp(-sdt * 2.4);
    const glowDecay = Math.exp(-sdt * 3.2);
    for (let i = 0; i < N; i++) {
      activation[i]! *= actDecay;
      if (refractory[i]! > 0) refractory[i]! -= sdt;
    }
    for (let e = 0; e < E; e++) edgeGlow[e]! *= glowDecay;

    focus += (focusTarget - focus) * Math.min(1, dt * 3.5);
    const dim = 1 - 0.6 * focus;

    // neurons
    for (let i = 0; i < N; i++) {
      const n = neurons[i]!;
      const onPath = (pathIndex.get(i) ?? Infinity) < revealed;
      const a = onPath ? 1 : activation[i]!;
      const twinkle = 0.75 + 0.25 * Math.sin(t * 1.3 + twinklePhase[i]!);
      tmp
        .copy(n.col)
        .multiplyScalar((0.62 + 0.38 * twinkle) * (onPath ? 1 : dim))
        .lerp(white, Math.min(1, a * 0.85));
      nCol.set([tmp.r, tmp.g, tmp.b], i * 3);
      nSize[i] = n.size * (1 + 1.7 * a) * (onPath ? 1.3 : 1);
      nAlpha[i] = Math.min(1, 0.55 + 0.45 * twinkle * dim + a);
    }
    nColAttr.needsUpdate = true;
    nSizeAttr.needsUpdate = true;
    nAlphaAttr.needsUpdate = true;

    // synapses
    for (let e = 0; e < E; e++) {
      const [a, b] = edges[e]!;
      const lit = pathEdges.has(e) && revealed > 1;
      const g = lit ? Math.max(0.75, edgeGlow[e]!) : edgeGlow[e]!;
      const base = 0.2 * dim;
      for (let v = 0; v < 2; v++) {
        const c = neurons[v === 0 ? a : b]!.col;
        tmp
          .copy(c)
          .multiplyScalar(0.75)
          .lerp(white, lit ? 0.85 : g * 0.55);
        eCol.set([tmp.r, tmp.g, tmp.b], (e * 2 + v) * 3);
        eAlpha[e * 2 + v] = base + g * (lit ? 0.9 : 0.75);
      }
    }
    eColAttr.needsUpdate = true;
    eAlphaAttr.needsUpdate = true;

    // signals
    for (let k = 0; k < MAX_SIGNALS; k++) {
      const s = signals[k];
      if (!s) {
        sAlpha[k] = 0;
        continue;
      }
      const pa = neurons[s.from]!.p;
      const pb = neurons[s.to]!.p;
      sPos.set(
        [
          pa.x + (pb.x - pa.x) * s.t,
          pa.y + (pb.y - pa.y) * s.t,
          pa.z + (pb.z - pa.z) * s.t,
        ],
        k * 3,
      );
      if (s.path) {
        sCol.set([1, 1, 1], k * 3);
        sSize[k] = 1.4;
        sAlpha[k] = 1;
      } else {
        const c = neurons[s.from]!.col;
        tmp.copy(c).lerp(white, 0.35);
        sCol.set([tmp.r, tmp.g, tmp.b], k * 3);
        sSize[k] = 0.85;
        sAlpha[k] = 0.95 * dim;
      }
    }
    for (const attr of sAttrs) attr.needsUpdate = true;

    // camera
    rotY += sdt * 0.075 * (1 - 0.7 * focus);
    pmx += (mx - pmx) * Math.min(1, dt * 2.2);
    pmy += (my - pmy) * Math.min(1, dt * 2.2);
    group.rotation.y = rotY + pmx * 0.35;
    group.rotation.x = 0.12 + pmy * 0.18 + scroll * 0.5;
    group.rotation.z = Math.sin(t * 0.15) * 0.04;
    const breathe = 1 + Math.sin(t * 0.55) * 0.015;
    group.scale.setScalar((wide ? 1.12 : 1) * breathe);
    camera.position.z = 18 - scroll * 5;
    camera.position.x = pmx * 0.6;
    camera.position.y = -pmy * 0.4;
    camera.lookAt(0, 0, 0);
    dust.rotation.y = rotY * 0.25;

    composer.render();
  };

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    wide = w > 900;
    group.position.set(wide ? 4.8 : 0, wide ? 0.2 : 0.3, 0);
    // Small screens: softer bloom, or the glow washes over the whole canvas.
    bloom.strength = wide ? 0.85 : 0.55;
    bloom.radius = wide ? 0.45 : 0.25;
  };

  let raf = 0;
  let last = performance.now();
  let visible = true;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (visible && !document.hidden) step(now, dt);
  };

  const ro = new ResizeObserver(resize);
  ro.observe(host);
  const io = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
  });
  io.observe(host);
  resize();
  onScroll();
  // Warm up so the first frame already shows activity.
  for (let i = 0; i < 40; i++) step(performance.now(), 1 / 30);
  raf = requestAnimationFrame(loop);

  return {
    trace(index, instant = false) {
      const route = routes[index % routes.length];
      if (!route) return;
      clearTimeout(clearTimer);
      const [la, lb] = route;
      const s = lobeStart[la]! + 3 + ((index * 7) % (LOBES[la]!.n - 3));
      const t = lobeStart[lb]! + 2 + ((index * 5) % (LOBES[lb]!.n - 2));
      path = bfs(s, t);
      pathIndex = new Map(path.map((n, k) => [n, k]));
      pathEdges = new Set(
        path
          .slice(1)
          .map((n, k) => edgeBetween(path[k]!, n)?.edge)
          .filter((e): e is number => e !== undefined),
      );
      traceStart = instant ? -1e9 : performance.now();
      focusTarget = 1;
      if (instant) focus = 1;
    },
    clear() {
      focusTarget = 0;
      clearTimer = setTimeout(() => {
        path = [];
        pathIndex = new Map();
        pathEdges = new Set();
      }, 700);
    },
    dispose() {
      cancelAnimationFrame(raf);
      clearTimeout(clearTimer);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", onScroll);
      for (const g of [nGeo, eGeo, sGeo, dGeo]) g.dispose();
      for (const m of [nMat, eMat, sMat, dMat]) m.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
