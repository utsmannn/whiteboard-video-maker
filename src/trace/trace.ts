// Turns a black-and-white bitmap into pen strokes: the centre line of drawn lines, or the
// outline of filled shapes. No imports, so build scripts can run it straight from Node.

export type Pt = [number, number];
export type Bitmap = { w: number; h: number; on: Uint8Array };

const N8: Pt[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/** Zhang-Suen thinning: a one-pixel-wide skeleton of the bitmap. */
export function thin(b: Bitmap): Uint8Array {
  const { w, h } = b;
  const img = new Uint8Array(b.on);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : img[y * w + x]);
  const kill: number[] = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          if (!img[y * w + x]) continue;
          const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
          const n = p.reduce((s, v) => s + v, 0);
          if (n < 2 || n > 6) continue;
          let a = 0;
          for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) a++;
          if (a !== 1) continue;
          if (pass === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
          kill.push(y * w + x);
        }
      if (kill.length) changed = true;
      for (const k of kill) img[k] = 0;
      kill.length = 0;
    }
  }
  // Thinning leaves staircase corners with three neighbours, which read as junctions: drop
  // every pixel whose neighbours stay connected to each other without it.
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!img[y * w + x]) continue;
      const set = N8.filter(([dx, dy]) => at(x + dx, y + dy));
      if (set.length < 2) continue;
      const seen = new Set([0]);
      for (let grew = true; grew; ) {
        grew = false;
        set.forEach((q, i) => {
          if (seen.has(i)) return;
          for (const j of seen)
            if (Math.abs(q[0] - set[j][0]) <= 1 && Math.abs(q[1] - set[j][1]) <= 1) {
              seen.add(i);
              grew = true;
              return;
            }
        });
      }
      if (seen.size === set.length) img[y * w + x] = 0;
    }
  return img;
}

/** Connected groups of on-pixels (8-neighbour), as lists of indices. */
function components(on: Uint8Array, w: number, h: number): number[][] {
  const seen = new Uint8Array(on.length);
  const out: number[][] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || seen[i]) continue;
    const comp: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      comp.push(k);
      const x = k % w, y = (k - x) / w;
      for (const [dx, dy] of N8) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (on[j] && !seen[j]) (seen[j] = 1), stack.push(j);
      }
    }
    out.push(comp);
  }
  return out;
}

const len = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/** Ramer-Douglas-Peucker. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3 || tol <= 0) return pts;
  const [f, l] = [pts[0], pts[pts.length - 1]];
  // A closed loop has no chord to measure from: split it at the point farthest from its start.
  if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-6) {
    let far = 1;
    for (let i = 1; i < pts.length - 1; i++) if (Math.hypot(pts[i][0] - f[0], pts[i][1] - f[1]) > Math.hypot(pts[far][0] - f[0], pts[far][1] - f[1])) far = i;
    return [...simplify(pts.slice(0, far + 1), tol), ...simplify(pts.slice(far), tol).slice(1)];
  }
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const l = Math.hypot(dx, dy) || 1;
    let best = -1, far = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / l;
      if (d > far) (far = d), (best = i);
    }
    if (best > 0) (keep[best] = 1), stack.push([a, best], [best, b]);
  }
  return pts.filter((_, i) => keep[i]);
}

export type TraceOptions = {
  /** Drop strokes shorter than this, in pixels. */
  minLength?: number;
  /** RDP tolerance in pixels. */
  simplify?: number;
  /** Keep blobs too small for a centre line as short dashes (dots of letters). Default true. */
  dots?: boolean;
};

/**
 * Centre lines of a line drawing. Short spurs that thinning leaves at corners are cut, and at
 * a crossing the straightest pair of branches becomes one stroke. Blobs too small to have a
 * centre line (dots) come back as a short dash through their middle.
 */
export function centerlines(b: Bitmap, o: TraceOptions = {}): Pt[][] {
  const { w, h } = b;
  const sk = thin(b);
  const area = b.on.reduce((s, v) => s + v, 0);
  const skelLen = sk.reduce((s, v) => s + v, 0) || 1;
  const thick = Math.max(1, area / skelLen);
  const out: Pt[][] = [];

  // Dots: ink components whose skeleton is shorter than the ink is thick.
  for (const comp of components(b.on, w, h)) {
    const s = comp.filter((k) => sk[k]).length;
    if (s > thick * 1.5) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const k of comp) {
      const x = k % w, y = (k - x) / w;
      (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    }
    for (const k of comp) sk[k] = 0;
    if (o.dots === false) continue;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const r = Math.max(1, (x1 - x0) / 4);
    out.push([[cx + r, cy], [cx - r, cy]]);
  }

  const deg = (k: number) => {
    const x = k % w, y = (k - x) / w;
    let n = 0;
    for (const [dx, dy] of N8) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && sk[ny * w + nx]) n++;
    }
    return n;
  };
  const nbrs = (k: number) => {
    const x = k % w, y = (k - x) / w;
    const r: number[] = [];
    for (const [dx, dy] of N8) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && sk[ny * w + nx]) r.push(ny * w + nx);
    }
    return r;
  };
  const pt = (k: number): Pt => [k % w, Math.floor(k / w)];

  // Edges between nodes (ends and junction pixels), traced along two-neighbour pixels.
  type Edge = { px: number[]; a: number; b: number; dead?: boolean };
  const build = () => {
    const node = new Int32Array(w * h).fill(-1);
    let nodes = 0;
    // Adjacent junction pixels form one node.
    for (let k = 0; k < sk.length; k++) {
      if (!sk[k] || node[k] >= 0 || deg(k) === 2) continue;
      const id = nodes++;
      const stack = [k];
      node[k] = id;
      while (stack.length) {
        const c = stack.pop()!;
        if (deg(c) < 3) continue;
        for (const n of nbrs(c)) if (node[n] < 0 && deg(n) >= 3) (node[n] = id), stack.push(n);
      }
    }
    const used = new Uint8Array(w * h);
    const edges: Edge[] = [];
    for (let k = 0; k < sk.length; k++) {
      if (!sk[k] || node[k] < 0) continue;
      for (const n0 of nbrs(k)) {
        if (node[n0] === node[k] || used[n0]) continue;
        const px = [k];
        let prev = k, cur = n0;
        while (node[cur] < 0) {
          used[cur] = 1;
          px.push(cur);
          const next = nbrs(cur).find((n) => n !== prev && !px.includes(n) && (node[n] >= 0 || !used[n]));
          if (next === undefined) break;
          (prev = cur), (cur = next);
        }
        if (node[cur] >= 0) {
          if (px.length === 1 && edges.some((e) => e.px.length === 2 && ((e.px[0] === cur && e.px[1] === k) || (e.px[0] === k && e.px[1] === cur)))) continue;
          px.push(cur);
        }
        edges.push({ px, a: node[k], b: node[cur] >= 0 ? node[cur] : -1 });
      }
    }
    // Closed loops with no node at all.
    for (let k = 0; k < sk.length; k++) {
      if (!sk[k] || node[k] >= 0 || used[k]) continue;
      const px = [k];
      used[k] = 1;
      let prev = -1, cur = k;
      for (;;) {
        const next = nbrs(cur).find((n) => n !== prev && !used[n]);
        if (next === undefined) break;
        used[next] = 1;
        px.push(next);
        (prev = cur), (cur = next);
      }
      px.push(k);
      edges.push({ px, a: -2, b: -2 });
    }
    return { edges, node, nodes };
  };

  // Cut spurs: a branch from a junction to a free end, shorter than the ink is thick.
  for (let pass = 0; pass < 3; pass++) {
    const { edges, node } = build();
    const ends = new Map<number, number>();
    for (const e of edges) for (const n of [e.a, e.b]) if (n >= 0) ends.set(n, (ends.get(n) ?? 0) + 1);
    let cut = false;
    for (const e of edges) {
      const free = (n: number) => n >= 0 && ends.get(n) === 1;
      const spur = (free(e.a) && (ends.get(e.b) ?? 0) >= 3) || (free(e.b) && (ends.get(e.a) ?? 0) >= 3);
      if (spur && e.px.length < thick * 1.6) {
        for (const k of e.px) if (node[k] < 0 || ends.get(node[k]) === 1) sk[k] = 0;
        cut = true;
      }
    }
    if (!cut) break;
  }

  const { edges } = build();
  const polys = edges.map((e) => e.px.map(pt));
  // At each node, join the straightest pairs of branches.
  const dir = (p: Pt[], fromStart: boolean): Pt => {
    const reach = Math.min(p.length - 1, Math.max(2, Math.round(thick * 2)));
    const a = fromStart ? p[0] : p[p.length - 1];
    const b = fromStart ? p[reach] : p[p.length - 1 - reach];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  type End = { e: number; start: boolean };
  const at = new Map<number, End[]>();
  edges.forEach((e, i) => {
    if (e.a >= 0) at.set(e.a, [...(at.get(e.a) ?? []), { e: i, start: true }]);
    if (e.b >= 0) at.set(e.b, [...(at.get(e.b) ?? []), { e: i, start: false }]);
  });
  const link = new Map<string, End>();
  const key = (x: End) => `${x.e}:${x.start}`;
  for (const ends of at.values()) {
    const pairs: [number, End, End][] = [];
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        if (ends[i].e === ends[j].e) continue;
        const di = dir(polys[ends[i].e], ends[i].start), dj = dir(polys[ends[j].e], ends[j].start);
        pairs.push([di[0] * dj[0] + di[1] * dj[1], ends[i], ends[j]]);
      }
    pairs.sort((p, q) => p[0] - q[0]);
    const taken = new Set<string>();
    for (const [cos, x, y] of pairs) {
      // Opposite directions (cos near -1) continue each other; a sharp corner does not.
      if (cos > -0.5 || taken.has(key(x)) || taken.has(key(y))) continue;
      taken.add(key(x)), taken.add(key(y));
      link.set(key(x), y), link.set(key(y), x);
    }
  }
  const done = new Uint8Array(edges.length);
  const chain = (i: number, start: boolean): Pt[] => {
    // Walk from edge i entering at `start`, following links out the far end.
    const pts: Pt[] = [];
    let e = i, s = start;
    while (e >= 0 && !done[e]) {
      done[e] = 1;
      const p = s ? polys[e] : [...polys[e]].reverse();
      pts.push(...(pts.length ? p.slice(1) : p));
      const next = link.get(`${e}:${!s}`);
      if (!next) break;
      (e = next.e), (s = next.start);
    }
    return pts;
  };
  for (let i = 0; i < edges.length; i++) {
    if (done[i]) continue;
    // Start from an end that nothing continues, so a chain is not cut in the middle.
    let e = i, s = true;
    for (let guard = 0; guard < edges.length; guard++) {
      const back = link.get(`${e}:${s}`);
      if (!back || back.e === i) break;
      (e = back.e), (s = !back.start);
    }
    const pts = chain(e, s);
    if (pts.length > 1) out.push(pts);
  }

  const minLength = o.minLength ?? 0;
  return out.map((p) => simplify(p, o.simplify ?? 0.8)).filter((p) => p.length > 1 && (len(p) >= minLength || (o.dots !== false && len(p) < thick * 1.5 + 2)));
}

/** Outlines of filled shapes (marching squares), as closed strokes. */
export function outlines(b: Bitmap, o: TraceOptions = {}): Pt[][] {
  const { w, h, on } = b;
  const v = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : on[y * w + x]);
  // Edge segments between grid corners, keyed by their start, with ink kept on the left.
  const seg = new Map<number, number[]>();
  const id = (x: number, y: number) => y * (w + 2) + x;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const k = id(x0, y0);
    const list = seg.get(k);
    if (list) list.push(id(x1, y1));
    else seg.set(k, [id(x1, y1)]);
  };
  for (let y = -1; y < h; y++)
    for (let x = -1; x < w; x++) {
      const a = v(x, y), b2 = v(x + 1, y), c = v(x, y + 1);
      if (a !== b2) a ? add(x + 1, y + 1, x + 1, y) : add(x + 1, y, x + 1, y + 1);
      if (a !== c) a ? add(x, y + 1, x + 1, y + 1) : add(x + 1, y + 1, x, y + 1);
    }
  const out: Pt[][] = [];
  const xy = (k: number): Pt => [(k % (w + 2)) - 0.5, Math.floor(k / (w + 2)) - 0.5];
  for (const [start] of seg) {
    while (seg.get(start)?.length) {
      const pts: Pt[] = [xy(start)];
      let cur = start;
      for (;;) {
        const list = seg.get(cur);
        if (!list?.length) break;
        const next = list.pop()!;
        pts.push(xy(next));
        cur = next;
        if (cur === start) break;
      }
      out.push(pts);
    }
  }
  const minLength = o.minLength ?? 0;
  return out.map((p) => simplify(p, o.simplify ?? 1)).filter((p) => p.length > 2 && len(p) >= minLength);
}
