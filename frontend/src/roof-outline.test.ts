import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBuilding, newFloor, polygonArea, type Room, type RoofSection, type Vec2 } from "./model.ts";
import { outlineEdges, outlineGeometry, cornersOnOutline, snapCorners } from "./roof-outline.ts";
import { onSection, polygonBox, ridgeHeight, roofUnderAt, ROOF_THICK, sectionCovers, sectionGeometry, sectionHeightAt, sectionUV } from "./roof-sections.ts";
import { roofFaces } from "./solar.ts";
import { buildRoof } from "./viewer/roof.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const NONE = { a: 0, b: 0, u0: 0, u1: 0 };
const area = (f: readonly (readonly number[])[]) => Math.abs(polygonArea(f.map((q) => [q[0], q[1]] as Vec2)));
const rect: Vec2[] = [[0, 0], [12, 0], [12, 8], [0, 8]];
// a house whose right wall leans
const lean: Vec2[] = [[0, 0], [10, 0], [12, 8], [0, 8]];
const section = (points: Vec2[], patch: Partial<RoofSection> = {}): RoofSection => ({ id: "s", ...polygonBox(points), points, shape: "hip", axis: "x", eave_a: 3, eave_b: 3, pitch_a: 45, pitch_b: 45, base: 3, ...patch });

test("a square outline gives the same roof as the rectangle", () => {
  for (const shape of ["hip", "gable"] as const)
    for (const axis of ["x", "z"] as const)
      for (const flip of [false, true]) {
        // (a hip ridge across the short way: the rectangle steepens its ends, a free outline keeps the pitch)
        if (shape === "hip" && axis === "z") continue;
        const own = section(rect, { shape, axis, flip });
        const plain = { ...own, points: null };
        const ov = { a: 0.4, b: 0.3, u0: 0.5, u1: 0 };
        const [g, h] = [sectionGeometry(own, ov), sectionGeometry(plain, ov)];
        near(ridgeHeight(own), ridgeHeight(plain));
        near(g.faces.reduce((n, f) => n + area(f), 0), h.faces.reduce((n, f) => n + area(f), 0));
        for (const p of [[1, 1], [6, 2], [11.5, 4.2], [3, 7.5]] as Vec2[]) {
          const [u, v] = sectionUV(own, p[0], p[1]);
          // (a rectangle's hip ends start at the corner of its overhang, a free outline keeps every pitch)
          near(sectionHeightAt(g, u, v)!, sectionHeightAt(h, u, v)!, shape === "hip" ? 0.35 : 1e-6);
        }
      }
});

test("every eave of a hip roof lies level on its own leaning wall", () => {
  const g = outlineGeometry(section(lean), NONE)!;
  assert.equal(g.faces.length, 4);
  near(g.faces.reduce((n, f) => n + area(f), 0), polygonArea(lean) < 0 ? -polygonArea(lean) : polygonArea(lean));
  for (const t of [0.1, 0.5, 0.9]) near(sectionHeightAt(g, 10 + 2 * t - 1e-7, 8 * t)!, 3, 1e-4);
  // one ridge, four hips, all meeting above the eaves
  assert.equal(g.ridges.length, 5);
});

test("the corners may go round either way", () => {
  near(ridgeHeight(section(lean)), ridgeHeight(section([...lean].reverse())));
});

test("a gable keeps upright ends: a wall up to the ridge under each", () => {
  const s = section(lean, { shape: "gable" });
  const g = outlineGeometry(s, NONE)!;
  assert.equal(g.faces.length, 2);
  const ends = g.walls.filter((w) => w.edge.rise === null);
  assert.deepEqual(ends.map((w) => w.edge.side).sort(), ["u0", "u1"]);
  for (const w of ends) {
    assert.equal(w.profile.length, 3);
    near(w.profile[1][1], 7);
  }
  // one end hipped on its own
  assert.equal(outlineGeometry(section(lean, { shape: "gable", end_u1: "hip" }), NONE)!.faces.length, 3);
});

test("a dented outline, a dormer and a canopy keep their rectangle", () => {
  assert.equal(outlineEdges(section([[0, 0], [6, 3], [12, 0], [12, 8], [0, 8]])), null);
  assert.equal(outlineEdges(section(lean, { dormer: true })), null);
  assert.equal(outlineEdges(section(lean, { open: true })), null);
  assert.equal(outlineEdges(section(lean, { shape: "flat" })), null);
  // corners in a line do not matter
  assert.equal(outlineEdges(section([[0, 0], [5, 0], [10, 0], [12, 8], [0, 8]]))!.length, 4);
});

test("only points inside the outline are on the section, and the walls end under its slopes", () => {
  const s = section(lean);
  assert.ok(onSection(s, 9.9, 1));
  assert.ok(!onSection(s, 11.5, 1));
  const b = { settings: { roof: { type: "custom", sections: [s], overhang: 0.4 } } };
  near(roofUnderAt(b, 6, 1)!, 4 - ROOF_THICK);
  assert.equal(roofUnderAt(b, 11.5, 1), null);
});

test("covers: deep over the walls, only the slab on the overhang", () => {
  const s = section(lean);
  const covers = sectionCovers(s, sectionGeometry(s, { a: 0.5, b: 0.5, u0: 0.5, u1: 0.5 }).faces);
  const sum = (deep: boolean) => covers.filter((c) => Number.isFinite(c.depth) !== deep).reduce((n, c) => n + area(c.poly), 0);
  near(sum(true), 88, 1e-4);
  assert.ok(sum(false) > 19 && sum(false) < 24);
});

test("the 3D roof and the solar faces follow the outline", () => {
  const b = emptyBuilding();
  const floor = newFloor("f", "F", 0);
  floor.height = 3;
  const room: Room = { id: "r", name: "R", area_id: null, points: lean, floor_material: "wood" };
  floor.rooms = [room];
  b.floors = [floor];
  for (const shape of ["hip", "gable"] as const) {
    b.settings.roof = { ...b.settings.roof, type: "custom", overhang: 0, sections: [section(lean, { shape })] };
    const [part] = buildRoof(b);
    for (let i = 0; i < part.solid.p.length; i += 3) assert.ok(part.solid.p[i] <= 10 + part.solid.p[i + 2] / 4 + 1e-4, "nothing beyond the leaning wall");
    assert.ok(part.solid.p.every(Number.isFinite) && part.lines.p.every(Number.isFinite));
    const faces = roofFaces(b);
    assert.deepEqual(faces.map((f) => f.key), shape === "hip" ? ["s:a", "s:b", "s:c", "s:d"] : ["s:a", "s:b"]);
    for (const f of faces) {
      assert.ok(f.n[1] > 0);
      const [x0, x1] = f.span(f.ls / 2);
      assert.ok(x1 > x0 && x0 >= -1e-6 && x1 <= f.lu + 1e-6);
    }
  }
  // looking outwards: the top side to −z, the right end to +x
  const hip = (b.settings.roof.sections = [section(lean)]) && roofFaces(b);
  assert.ok(hip.find((f) => f.side === "a")!.facing[1] < -0.9);
  assert.ok(hip.find((f) => f.side === "d")!.facing[0] > 0.9);
});

test("no overhang is left where the edge runs under another roof", () => {
  const b = emptyBuilding();
  const floor = newFloor("f", "F", 0);
  floor.rooms = [{ id: "r", name: "R", area_id: null, points: [[0, 0], [20, 0], [20, 8], [0, 8]], floor_material: "wood" }];
  b.floors = [floor];
  // a low wing running on under a higher roof whose edge lies in the same line: the wing's eave ends where it goes under
  const high = section([[10, 0], [20, 0], [20, 8], [10, 8]], { id: "high", shape: "gable", axis: "z", eave_a: 4, eave_b: 4, base: 2.5 });
  const wing = section([[0, 0], [15, 0], [15, 8], [0, 8]], { id: "wing", shape: "gable", eave_a: 2.5, eave_b: 2.5, pitch_a: 15, pitch_b: 15, base: 2.5 });
  b.settings.roof = { ...b.settings.roof, type: "custom", overhang: 0.4, sections: [high, wing] };
  const [part] = buildRoof(b);
  const low: number[] = [];
  for (let i = 0; i < part.solid.p.length; i += 3) if (part.solid.p[i + 2] < -0.1 && part.solid.p[i + 1] < 2.6) low.push(part.solid.p[i]);
  assert.ok(low.length > 0 && Math.max(...low) < 10.5, `eave up to ${Math.max(...low)}`);
});

test("corners snap to the nearest wall corner, each taken once", () => {
  assert.deepEqual(snapCorners([[0, 0], [10, 0]], [[0.3, 0], [9, 1], [30, 30]], 2), [[0.3, 0], [9, 1]]);
  assert.equal(snapCorners([[0, 0]], [[5, 5]], 2), null);
  assert.deepEqual(snapCorners([[0, 0], [1, 0]], [[0.4, 0]], 2), [[0.4, 0], [1, 0]]);
});

test("corners go to the outline's real corners, past a slight bend, or straight onto a wall", () => {
  const outline: [number, number][] = [[0, 0], [10, 0], [10.5, 2], [11.99, 8], [0, 8]];
  assert.deepEqual(cornersOnOutline([[0.5, 0.5], [10.6, 1.5], [11, 7], [0.3, 7.8]], outline, 2.5), [[0, 0], [10, 0], [11.99, 8], [0, 8]]);
  // no corner within reach: square onto the nearest wall; none near at all: it stays
  assert.deepEqual(cornersOnOutline([[5, 0.4]], outline, 2), [[5, 0]]);
  assert.deepEqual(cornersOnOutline([[5, 40]], outline, 2), [[5, 40]]);
});
