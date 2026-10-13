/**
 * The landing-page hero: a codebase drawn as a living graph of modules.
 * When a question is "asked", a path lights up between two clusters — the
 * route the answer takes through the code.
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
  LineBasicMaterial,
  LineSegments,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from "three";

export interface NeuralGraph {
  /** Light up the path for question `index` (clusters from `routes`). */
  trace(index: number, instant?: boolean): void;
  clear(): void;
  dispose(): void;
}

interface Options {
  /** Cluster pairs per question: the answer travels from the first to the second. */
  routes: [number, number][];
  /** No animation (prefers-reduced-motion): render single frames on demand. */
  still: boolean;
}

interface GraphNode {
  p: Vector3;
  col: Color;
  deg: number;
  hub: boolean;
}

const CLUSTERS = [
  { c: [-2.8, 1.2, 0.3], col: "#8b5cf6", n: 38, s: 1.3 },
  { c: [2.5, 1.9, -0.9], col: "#22d3ee", n: 32, s: 1.2 },
  { c: [0.4, -2.3, 1.0], col: "#34d399", n: 22, s: 1.0 },
  { c: [3.3, -1.4, 1.7], col: "#c4b5fd", n: 24, s: 1.05 },
  { c: [-1.3, -0.5, -2.8], col: "#67e8f9", n: 22, s: 1.05 },
] as const;

const CLUSTER_LINKS: [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [1, 3],
  [2, 3],
  [3, 0],
  [4, 2],
  [1, 4],
];

const VERT = `
attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
uniform float uPR; varying vec3 vColor; varying float vAlpha;
void main() {
  vColor = aColor; vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPR * (300.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
varying vec3 vColor; varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5; float d = length(c);
  if (d > 0.5) discard;
  float glow = pow(1.0 - d * 2.0, 2.6);
  float core = smoothstep(0.13, 0.0, d);
  vec3 col = vColor * glow + vec3(1.0) * core * 0.8;
  gl_FragColor = vec4(col, (glow * 0.85 + core) * vAlpha);
}`;

/** Deterministic PRNG so the graph looks the same on every visit. */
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
  { routes, still }: Options,
): NeuralGraph {
  const host = canvas.parentElement ?? canvas;
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  const pr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(pr);
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 0, 17);
  const group = new Group();
  scene.add(group);

  const rnd = mulberry32(11);
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  // ── nodes ────────────────────────────────────────────────────────────
  const nodes: GraphNode[] = [];
  const starts: number[] = [];
  CLUSTERS.forEach((cl) => {
    starts.push(nodes.length);
    for (let i = 0; i < cl.n; i++) {
      const r = i === 0 ? 0 : cl.s * 0.8;
      nodes.push({
        p: new Vector3(
          cl.c[0] + gauss() * r,
          cl.c[1] + gauss() * r,
          cl.c[2] + gauss() * r,
        ),
        col: new Color(cl.col),
        deg: 0,
        hub: i === 0,
      });
    }
  });
  const N = nodes.length;

  // ── edges ────────────────────────────────────────────────────────────
  const edges: [number, number][] = [];
  const adj: number[][] = nodes.map(() => []);
  const seen = new Set<string>();
  const addEdge = (a: number, b: number) => {
    if (a === b || a < 0 || b < 0) return;
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([a, b]);
    adj[a]!.push(b);
    adj[b]!.push(a);
    nodes[a]!.deg++;
    nodes[b]!.deg++;
  };
  const nearest = (i: number, from: number, to: number, skip?: Set<number>) => {
    let best = -1;
    let bd = Infinity;
    for (let j = from; j < to; j++) {
      if (j === i || skip?.has(j)) continue;
      const d = nodes[i]!.p.distanceToSquared(nodes[j]!.p);
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    return best;
  };
  CLUSTERS.forEach((cl, ci) => {
    const start = starts[ci]!;
    const end = start + cl.n;
    for (let i = start + 1; i < end; i++) {
      addEdge(i, nearest(i, start, i));
      if (rnd() < 0.5) addEdge(i, nearest(i, start, end, new Set(adj[i]!)));
    }
  });
  CLUSTER_LINKS.forEach(([a, b]) => {
    for (let k = 0; k < 2; k++) {
      const i = starts[a]! + Math.floor(rnd() * CLUSTERS[a]!.n);
      addEdge(i, nearest(i, starts[b]!, starts[b]! + CLUSTERS[b]!.n));
    }
    addEdge(starts[a]!, starts[b]!);
  });

  const makeMaterial = () =>
    new ShaderMaterial({
      uniforms: { uPR: { value: pr } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

  // Node points
  const nPos = new Float32Array(N * 3);
  const nCol = new Float32Array(N * 3);
  const nSize = new Float32Array(N);
  const nAlpha = new Float32Array(N);
  const baseSize = new Float32Array(N);
  nodes.forEach((nd, i) => {
    nPos.set([nd.p.x, nd.p.y, nd.p.z], i * 3);
    baseSize[i] = 0.7 + Math.min(nd.deg, 6) * 0.13 + (nd.hub ? 0.9 : 0);
  });
  const nGeo = new BufferGeometry();
  nGeo.setAttribute("position", new BufferAttribute(nPos, 3));
  const nColAttr = new BufferAttribute(nCol, 3);
  const nSizeAttr = new BufferAttribute(nSize, 1);
  const nAlphaAttr = new BufferAttribute(nAlpha, 1);
  nGeo.setAttribute("aColor", nColAttr);
  nGeo.setAttribute("aSize", nSizeAttr);
  nGeo.setAttribute("aAlpha", nAlphaAttr);
  const nodeMat = makeMaterial();
  group.add(new Points(nGeo, nodeMat));

  // Edges
  const ePos = new Float32Array(edges.length * 6);
  const eCol = new Float32Array(edges.length * 6);
  edges.forEach(([ia, ib], k) => {
    const a = nodes[ia]!;
    const b = nodes[ib]!;
    ePos.set([a.p.x, a.p.y, a.p.z, b.p.x, b.p.y, b.p.z], k * 6);
    eCol.set(
      [
        a.col.r * 0.6,
        a.col.g * 0.6,
        a.col.b * 0.6,
        b.col.r * 0.6,
        b.col.g * 0.6,
        b.col.b * 0.6,
      ],
      k * 6,
    );
  });
  const eGeo = new BufferGeometry();
  eGeo.setAttribute("position", new BufferAttribute(ePos, 3));
  eGeo.setAttribute("color", new BufferAttribute(eCol, 3));
  const edgeMat = new LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.32,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  group.add(new LineSegments(eGeo, edgeMat));

  // The traced answer path
  const MAXSEG = 40;
  const pPos = new Float32Array(MAXSEG * 6);
  const pGeo = new BufferGeometry();
  const pPosAttr = new BufferAttribute(pPos, 3);
  pGeo.setAttribute("position", pPosAttr);
  pGeo.setDrawRange(0, 0);
  const pathMat = new LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  group.add(new LineSegments(pGeo, pathMat));

  // Sparks: signals travelling along edges
  const M = 56;
  const sPos = new Float32Array(M * 3);
  const sCol = new Float32Array(M * 3);
  const sSize = new Float32Array(M);
  const sAlpha = new Float32Array(M);
  const sGeo = new BufferGeometry();
  const sparkAttrs = [
    new BufferAttribute(sPos, 3),
    new BufferAttribute(sCol, 3),
    new BufferAttribute(sSize, 1),
    new BufferAttribute(sAlpha, 1),
  ];
  ["position", "aColor", "aSize", "aAlpha"].forEach((name, i) =>
    sGeo.setAttribute(name, sparkAttrs[i]!),
  );
  const sparkMat = makeMaterial();
  group.add(new Points(sGeo, sparkMat));
  const sparks = Array.from({ length: M }, () => {
    const [a, b] = edges[Math.floor(rnd() * edges.length)]!;
    return { a, b, t: rnd(), sp: 0.35 + rnd() * 0.55 };
  });

  // ── tracing state ───────────────────────────────────────────────────
  let path: number[] = [];
  let pathIndex = new Map<number, number>();
  let traceStart = 0;
  let focus = 0;
  let focusTarget = 0;
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  const SEG_MS = 230;
  const white = new Color(1, 1, 1);
  const tmp = new Color();

  const bfs = (s: number, t: number): number[] => {
    const prev = new Int32Array(N).fill(-1);
    const queue = [s];
    prev[s] = s;
    while (queue.length) {
      const u = queue.shift() as number;
      if (u === t) break;
      for (const v of adj[u]!) {
        if (prev[v]! === -1) {
          prev[v] = u;
          queue.push(v);
        }
      }
    }
    if (prev[t]! === -1) return [s];
    const out = [t];
    let cur = t;
    while (cur !== s) {
      cur = prev[cur]!;
      out.push(cur);
    }
    return out.reverse();
  };

  // ── pointer parallax + layout ───────────────────────────────────────
  let rotY = 0.4;
  let mx = 0;
  let my = 0;
  let pmx = 0;
  let pmy = 0;
  const onMove = (ev: PointerEvent) => {
    const r = host.getBoundingClientRect();
    mx = ((ev.clientX - r.left) / r.width - 0.5) * 2;
    my = ((ev.clientY - r.top) / r.height - 0.5) * 2;
  };
  window.addEventListener("pointermove", onMove, { passive: true });

  const draw = (now: number, dt: number) => {
    focus += (focusTarget - focus) * Math.min(1, dt * 3.5);
    const elapsed = now - traceStart;
    const revealed = path.length
      ? Math.min(path.length, Math.floor(elapsed / SEG_MS) + 1)
      : 0;
    const tsec = now / 1000;

    for (let i = 0; i < N; i++) {
      const nd = nodes[i]!;
      const k = pathIndex.get(i);
      const onPath = k !== undefined && k < revealed;
      let size = baseSize[i]!;
      let alpha = 0.9 + 0.1 * Math.sin(tsec * 1.4 + i * 1.7);
      if (onPath) {
        tmp.copy(nd.col).lerp(white, 0.5 * focus);
        size *= 1 + 1.1 * focus;
        alpha = 1;
      } else {
        tmp.copy(nd.col).multiplyScalar(1 - 0.7 * focus);
        alpha *= 1 - 0.5 * focus;
      }
      nCol[i * 3] = tmp.r;
      nCol[i * 3 + 1] = tmp.g;
      nCol[i * 3 + 2] = tmp.b;
      nSize[i] = size;
      nAlpha[i] = alpha;
    }
    nColAttr.needsUpdate = true;
    nSizeAttr.needsUpdate = true;
    nAlphaAttr.needsUpdate = true;
    edgeMat.opacity = 0.32 * (1 - 0.65 * focus);

    let segs = 0;
    for (let k = 0; k < path.length - 1 && k < MAXSEG; k++) {
      const f = Math.max(0, Math.min(1, (elapsed - k * SEG_MS) / SEG_MS));
      if (f <= 0) break;
      const a = nodes[path[k]!]!.p;
      const b = nodes[path[k + 1]!]!.p;
      pPos.set(
        [
          a.x,
          a.y,
          a.z,
          a.x + (b.x - a.x) * f,
          a.y + (b.y - a.y) * f,
          a.z + (b.z - a.z) * f,
        ],
        segs * 6,
      );
      segs++;
    }
    pGeo.setDrawRange(0, segs * 2);
    pPosAttr.needsUpdate = true;
    pathMat.opacity = 0.9 * focus;

    const tracing = path.length > 1 && focus > 0.05;
    for (let k = 0; k < M; k++) {
      const s = sparks[k]!;
      let a: Vector3;
      let b: Vector3;
      let t: number;
      if (tracing && k < 8) {
        const total = path.length - 1;
        const pos = (tsec * 2.2 + k * (total / 8)) % total;
        const seg = Math.min(total - 1, Math.floor(pos));
        a = nodes[path[seg]!]!.p;
        b = nodes[path[seg + 1]!]!.p;
        t = pos - seg;
        sCol.set([1, 1, 1], k * 3);
        sSize[k] = 1.1;
        sAlpha[k] = focus;
      } else {
        if (!still) s.t += dt * s.sp;
        if (s.t >= 1) {
          const nb = adj[s.b]!;
          s.a = s.b;
          s.b = nb[Math.floor(Math.random() * nb.length)]!;
          s.t = 0;
        }
        a = nodes[s.a]!.p;
        b = nodes[s.b]!.p;
        t = s.t;
        const c = nodes[s.a]!.col;
        sCol.set([c.r, c.g, c.b], k * 3);
        sSize[k] = 0.6;
        sAlpha[k] = 0.95 * (1 - 0.75 * focus);
      }
      sPos.set(
        [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t],
        k * 3,
      );
    }
    for (const attr of sparkAttrs) attr.needsUpdate = true;

    if (!still) rotY += dt * 0.09 * (1 - 0.8 * focus);
    pmx += (mx - pmx) * Math.min(1, dt * 2);
    pmy += (my - pmy) * Math.min(1, dt * 2);
    group.rotation.y = rotY + pmx * 0.25;
    group.rotation.x = 0.16 + pmy * 0.12;
    renderer.render(scene, camera);
  };

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (w > 900) {
      group.position.set(4.4, 0.2, 0);
      group.scale.setScalar(1);
    } else {
      group.position.set(0, 0.2, 0);
      group.scale.setScalar(1.05);
    }
    if (still) draw(performance.now(), 0);
  };

  let raf = 0;
  let last = performance.now();
  let visible = true;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (visible && !document.hidden) draw(now, dt);
  };

  const ro = new ResizeObserver(resize);
  ro.observe(host);
  const io = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
  });
  io.observe(host);
  resize();
  if (still) draw(performance.now(), 0);
  else raf = requestAnimationFrame(loop);

  return {
    trace(index, instant = false) {
      const route = routes[index % routes.length];
      if (!route) return;
      clearTimeout(clearTimer);
      const [ca, cb] = route;
      const s = starts[ca]! + 3 + ((index * 5) % (CLUSTERS[ca]!.n - 3));
      const t = starts[cb]! + 2 + ((index * 3) % (CLUSTERS[cb]!.n - 2));
      path = bfs(s, t);
      pathIndex = new Map(path.map((n, k) => [n, k]));
      traceStart = instant ? -1e9 : performance.now();
      focusTarget = 1;
      if (instant) focus = 1;
      draw(performance.now(), 0);
    },
    clear() {
      focusTarget = 0;
      clearTimer = setTimeout(() => {
        path = [];
        pathIndex = new Map();
      }, 600);
    },
    dispose() {
      cancelAnimationFrame(raf);
      clearTimeout(clearTimer);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      nGeo.dispose();
      eGeo.dispose();
      pGeo.dispose();
      sGeo.dispose();
      nodeMat.dispose();
      edgeMat.dispose();
      pathMat.dispose();
      sparkMat.dispose();
      renderer.dispose();
    },
  };
}
