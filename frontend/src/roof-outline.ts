// Sloped roofs over a free outline (fork): a gable or hip section with corners of its own (`points`), so every
// eave runs along its wall on a house that is not square. Each sloped edge carries a plane rising inwards from its
// eave; the roof is the lowest of them over the outline. Convex outlines only – any other falls back to the rectangle.
// No three.js here: the editor uses it as well. An unmodified NeonPlan draws such a section as its rectangle.

import type { RoofSection, Vec2 } from "./model.ts";
import type { Q, SectionGeometry, SectionOverhang } from "./roof-sections.ts";

const DEG = Math.PI / 180;

export type OutlineSide = "a" | "b" | "u0" | "u1";

/** One edge of the outline in the section's frame (u along the ridge, v across it). */
export interface OutlineEdge {
  p: [number, number];
  q: [number, number];
  len: number;
  /** Unit normal into the section. */
  n: [number, number];
  side: OutlineSide;
  /** Height of the eave, and the rise of the plane per metre inwards; null under a gable (no plane). */
  eave: number;
  rise: number | null;
}

/** A wall under an edge: its top as [metres along the edge, height]. */
export interface OutlineWall {
  edge: OutlineEdge;
  profile: [number, number][];
}

type Shaped = Pick<RoofSection, "x0" | "z0" | "x1" | "z1" | "axis" | "flip" | "shape"> & Partial<RoofSection>;

/** The outline without repeated corners and corners in a line, going round with its inside on the left; null when it is not convex. */
function convex(points: readonly [number, number][]): [number, number][] | null {
  let area = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    area += p[0] * q[1] - q[0] * p[1];
  });
  const turned = area < 0 ? [...points].reverse() : [...points];
  const apart = turned.filter((p, i) => {
    const q = turned[(i + 1) % turned.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3;
  });
  const out: [number, number][] = [];
  for (let i = 0; i < apart.length; i++) {
    const p = apart[(i + apart.length - 1) % apart.length];
    const q = apart[i];
    const r = apart[(i + 1) % apart.length];
    const [ax, ay, bx, by] = [q[0] - p[0], q[1] - p[1], r[0] - q[0], r[1] - q[1]];
    // the sine of the turn at the corner
    const sin = (ax * by - ay * bx) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
    if (sin < -1e-3) return null;
    if (sin > 1e-3) out.push(q);
  }
  return out.length >= 3 ? out : null;
}

/** The edges of a section drawn over its own outline; null for every other section (drawn from its rectangle). */
export function outlineEdges(s: Shaped): OutlineEdge[] | null {
  if ((s.shape !== "gable" && s.shape !== "hip") || s.dormer || s.open || !s.points || s.points.length < 3) return null;
  const [x0, x1] = [Math.min(s.x0, s.x1), Math.max(s.x0, s.x1)];
  const [z0, z1] = [Math.min(s.z0, s.z1), Math.max(s.z0, s.z1)];
  // the same frame as the rectangle's (sectionUV)
  const uv = (p: Vec2): [number, number] => (s.axis === "x" ? [p[0], s.flip ? z1 - p[1] : p[1] - z0] : [p[1], s.flip ? x1 - p[0] : p[0] - x0]);
  const pts = convex(s.points.map(uv));
  if (!pts) return null;
  const rise = (deg: number | undefined) => Math.tan(Math.min(80, Math.max(0, deg ?? 35)) * DEG);
  const [ea, eb] = [s.eave_a ?? 0, s.eave_b ?? 0];
  const hipped = (end: RoofSection["end_u0"]) => (end ?? s.shape) !== "gable";
  const edges = pts.map((p, i): OutlineEdge => {
    const q = pts[(i + 1) % pts.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n: [number, number] = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
    const side: OutlineSide = Math.abs(n[1]) >= Math.abs(n[0]) ? (n[1] > 0 ? "a" : "b") : n[0] > 0 ? "u0" : "u1";
    if (side === "a") return { p, q, len, n, side, eave: ea, rise: rise(s.pitch_a) };
    if (side === "b") return { p, q, len, n, side, eave: eb, rise: rise(s.pitch_b) };
    return { p, q, len, n, side, eave: Math.min(ea, eb), rise: hipped(side === "u0" ? s.end_u0 : s.end_u1) ? rise(s.pitch_a) : null };
  });
  return edges.some((e) => e.rise !== null) ? edges : null;
}

/** Metres from an edge into the section. */
export const inFrom = (e: OutlineEdge, u: number, v: number): number => (u - e.p[0]) * e.n[0] + (v - e.p[1]) * e.n[1];

const heightOf = (e: OutlineEdge, u: number, v: number): number => e.eave + (e.rise ?? 0) * inFrom(e, u, v);

/** A polygon's part where `f` (linear in the plan) is not negative. */
export function keepWhere(poly: readonly Q[], f: (u: number, v: number) => number): Q[] {
  const out: Q[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = f(p[0], p[1]);
    const fq = f(q[0], q[1]);
    if (fp >= -1e-9) out.push(p);
    if (fp >= -1e-9 !== fq >= -1e-9) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
    }
  }
  // a cut through a corner leaves it twice
  return out.filter((p, i) => out.length < 2 || !near(p, out[(i + 1) % out.length]));
}

const near = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;

/** The planes, rim, ridges and walls of a section over its own outline (like sectionGeometry); null for every other section. */
export function outlineGeometry(s: Shaped, ov: SectionOverhang): (SectionGeometry & { walls: OutlineWall[]; planes: { edge: OutlineEdge; face: Q[] }[] }) | null {
  const edges = outlineEdges(s);
  if (!edges) return null;
  const sloped = edges.filter((e) => e.rise !== null);
  const top = (u: number, v: number) => Math.min(...sloped.map((e) => heightOf(e, u, v)));
  const us = edges.map((e) => e.p[0]);
  const vs = edges.map((e) => e.p[1]);
  const M = 50;
  let foot: Q[] = [
    [Math.min(...us) - M, Math.min(...vs) - M, 0],
    [Math.max(...us) + M, Math.min(...vs) - M, 0],
    [Math.max(...us) + M, Math.max(...vs) + M, 0],
    [Math.min(...us) - M, Math.max(...vs) + M, 0],
  ];
  for (const e of edges) foot = keepWhere(foot, (u, v) => inFrom(e, u, v) + Math.max(0, ov[e.side]));
  const planes: { edge: OutlineEdge; face: Q[] }[] = [];
  for (const e of sloped) {
    let face = foot;
    for (const o of sloped) if (o !== e) face = keepWhere(face, (u, v) => heightOf(o, u, v) - heightOf(e, u, v));
    if (face.length >= 3) planes.push({ edge: e, face: face.map(([u, v]): Q => [u, v, heightOf(e, u, v)]) });
  }
  // the rim: the outline with its overhang, and where a ridge runs out over it
  const corners = planes.flatMap((p) => p.face);
  const rim: Q[] = [];
  foot.forEach((p, i) => {
    const q = foot[(i + 1) % foot.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [du, dv] = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
    const on = corners
      .map((c): [number, number, Q] => [(c[0] - p[0]) * du + (c[1] - p[1]) * dv, Math.abs((c[0] - p[0]) * dv - (c[1] - p[1]) * du), c])
      .filter(([t, off]) => off < 1e-6 && t > 1e-6 && t < len - 1e-6)
      .sort((a, b) => a[0] - b[0])
      .map(([, , c]) => c);
    for (const c of [[p[0], p[1], top(p[0], p[1])] as Q, ...on]) if (!rim.length || !near(rim[rim.length - 1], c)) rim.push(c);
  });
  // a ridge, hip or valley line wherever two planes share an edge
  const ridges: [Q, Q][] = [];
  planes.forEach((a, i) => {
    for (const b of planes.slice(i + 1)) {
      const both = a.face.filter((c) => b.face.some((d) => near(c, d)));
      const end = both.find((c) => !near(c, both[0]));
      if (end) ridges.push([both[0], end]);
    }
  });
  const walls = edges.map((edge): OutlineWall => {
    const at = (t: number): [number, number] => [edge.p[0] + ((edge.q[0] - edge.p[0]) * t) / edge.len, edge.p[1] + ((edge.q[1] - edge.p[1]) * t) / edge.len];
    if (edge.rise !== null) return { edge, profile: [[0, edge.eave], [edge.len, edge.eave]] };
    // under a gable the top bends where two planes are equally high
    const ts = new Set([0, edge.len]);
    for (const a of sloped)
      for (const b of sloped) {
        const d0 = heightOf(a, ...at(0)) - heightOf(b, ...at(0));
        const d1 = heightOf(a, ...at(edge.len)) - heightOf(b, ...at(edge.len));
        if (d0 * d1 < 0) ts.add((edge.len * d0) / (d0 - d1));
      }
    return { edge, profile: [...ts].sort((x, y) => x - y).map((t) => [t, top(...at(t))]) };
  });
  return { faces: planes.map((p) => p.face), rim, ridges, gable: null, gables: [null, null], walls, planes };
}

/** The highest point of a section over its own outline; null for every other section. */
export function outlineRidge(s: Shaped): number | null {
  const g = outlineGeometry(s, { a: 0, b: 0, u0: 0, u1: 0 });
  return g ? Math.max(...g.faces.flatMap((f) => f.map((q) => q[2]))) : null;
}

/** A plane cut at the outline: what lies over the walls, and the pieces of its overhang. */
export function splitAtOutline(edges: readonly OutlineEdge[], face: Q[]): { body: Q[]; rest: { edge: OutlineEdge; piece: Q[] }[] } {
  let body = face;
  const rest: { edge: OutlineEdge; piece: Q[] }[] = [];
  for (const e of edges) {
    const out = keepWhere(body, (u, v) => -inFrom(e, u, v));
    if (out.length >= 3) rest.push({ edge: e, piece: out });
    body = keepWhere(body, (u, v) => inFrom(e, u, v));
  }
  return { body, rest };
}

/**
 * The overhang of a section over its own outline where the edge it hangs off lies under another roof's body: left out,
 * like overhangTrim does for a rectangle. `height` is the section's height at a point, `outside` the parts of a line
 * that are not under such a body.
 */
export function outlineTrim(edges: readonly OutlineEdge[], height: (u: number, v: number) => number | null, outside: (p: Q, q: Q) => [Q, Q][]): { faces: (f: Q[]) => Q[][]; line: (p: Q, q: Q) => [Q, Q][] } {
  // just inside the edge
  const E = 0.05;
  const along = (e: OutlineEdge, p: Q) => ((p[0] - e.p[0]) * (e.q[0] - e.p[0]) + (p[1] - e.p[1]) * (e.q[1] - e.p[1])) / e.len;
  /** The stretches of an edge that are not under a body, in metres along it; open at their outer ends. */
  const kept = (e: OutlineEdge): [number, number][] => {
    const pt = (t: number): Q => {
      const u = e.p[0] + ((e.q[0] - e.p[0]) * t) / e.len + e.n[0] * E;
      const v = e.p[1] + ((e.q[1] - e.p[1]) * t) / e.len + e.n[1] * E;
      return [u, v, height(u, v) ?? e.eave];
    };
    const [t0, t1] = [Math.min(E * 2, e.len / 2), Math.max(e.len - E * 2, e.len / 2)];
    return outside(pt(t0), pt(t1)).map(([p, q]) => {
      const [a, b] = [along(e, p), along(e, q)];
      return [a <= t0 + 1e-6 ? -Infinity : a, b >= t1 - 1e-6 ? Infinity : b];
    });
  };
  const stretches = new Map(edges.map((e) => [e, kept(e)]));
  const whole = (e: OutlineEdge) => stretches.get(e)!.some(([a, b]) => a === -Infinity && b === Infinity);
  return {
    faces: (f) => {
      const { body, rest } = splitAtOutline(edges, f);
      // nothing cut: the plane in one piece
      if (rest.every((r) => whole(r.edge))) return [f];
      const parts = rest.flatMap(({ edge, piece }) =>
        stretches.get(edge)!.map(([a, b]) => {
          let part = piece;
          if (a > -Infinity) part = keepWhere(part, (u, v) => along(edge, [u, v, 0]) - a);
          if (b < Infinity) part = keepWhere(part, (u, v) => b - along(edge, [u, v, 0]));
          return part;
        }),
      );
      return [body, ...parts].filter((p) => p.length >= 3);
    },
    line: (p, q) => {
      const mid: [number, number] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const edge = edges.reduce((a, b) => (inFrom(b, ...mid) < inFrom(a, ...mid) ? b : a));
      if (inFrom(edge, ...mid) > -1e-6 || whole(edge)) return [[p, q]];
      const [a, b] = [along(edge, p), along(edge, q)];
      const at = (t: number): Q => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      // a line running out from the edge stays or goes as a whole
      if (Math.abs(b - a) < 1e-6) return stretches.get(edge)!.some(([x, y]) => a >= x && a <= y) ? [[p, q]] : [];
      return stretches.get(edge)!.flatMap(([x, y]): [Q, Q][] => {
        const [t0, t1] = [(x - a) / (b - a), (y - a) / (b - a)].sort((m, n) => m - n);
        const [lo, hi] = [Math.max(0, t0), Math.min(1, t1)];
        return hi - lo > 1e-6 ? [[at(lo), at(hi)]] : [];
      });
    },
  };
}

/**
 * The corners a section gets when it is to follow the walls: every corner of its rectangle moved to the nearest of
 * the given wall corners within `reach`, each taken once; a corner with none near stays. Null when nothing moved.
 */
export function snapCorners(corners: readonly Vec2[], targets: readonly Vec2[], reach: number): Vec2[] | null {
  const pairs = corners
    .flatMap((c, i) => targets.map((t, k) => ({ i, k, d: Math.hypot(c[0] - t[0], c[1] - t[1]) })))
    .filter((p) => p.d <= reach)
    .sort((p, q) => p.d - q.d);
  const out = corners.map((c): Vec2 => [c[0], c[1]]);
  const [done, used] = [new Set<number>(), new Set<number>()];
  for (const { i, k } of pairs) {
    if (done.has(i) || used.has(k)) continue;
    done.add(i);
    used.add(k);
    out[i] = [targets[k][0], targets[k][1]];
  }
  return done.size ? out : null;
}

/**
 * The same onto the outline of the outer walls: first onto its real corners (not the slight bends where two nearly
 * straight walls meet), and a corner with none near straight onto the nearest wall.
 */
export function cornersOnOutline(corners: readonly Vec2[], outline: readonly Vec2[], reach: number): Vec2[] {
  const n = outline.length;
  const real = outline.filter((q, i) => {
    const [p, r] = [outline[(i + n - 1) % n], outline[(i + 1) % n]];
    const [a, b] = [Math.atan2(q[1] - p[1], q[0] - p[0]), Math.atan2(r[1] - q[1], r[0] - q[0])];
    return Math.abs(Math.sin(a - b)) > 0.05;
  });
  const snapped = snapCorners(corners, real, reach) ?? corners;
  return corners.map((c, i): Vec2 => {
    if (snapped[i][0] !== c[0] || snapped[i][1] !== c[1]) return [snapped[i][0], snapped[i][1]];
    let best: Vec2 = [c[0], c[1]];
    let near = reach;
    outline.forEach((p, k) => {
      const d: Vec2 = [outline[(k + 1) % n][0] - p[0], outline[(k + 1) % n][1] - p[1]];
      const t = Math.min(1, Math.max(0, ((c[0] - p[0]) * d[0] + (c[1] - p[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
      const at: Vec2 = [p[0] + d[0] * t, p[1] + d[1] * t];
      const off = Math.hypot(at[0] - c[0], at[1] - c[1]);
      if (off < near) [best, near] = [at, off];
    });
    return best;
  });
}
