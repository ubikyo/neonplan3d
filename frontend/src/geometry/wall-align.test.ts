import assert from "node:assert/strict";
import { test } from "node:test";
import { newFloor, polygonArea, type Furniture, type Room, type Vec2, type WallAlign } from "../model.ts";
import { floorOutline } from "../roof-sections.ts";
import { netRoomArea } from "./area.ts";
import { snapToWall } from "./snap.ts";
import { freeWallFaces, generateWalls } from "./walls.ts";

const sizes = { exterior: 0.4, interior: 0.2 };
const room = (id: string, x0: number, z0: number, x1: number, z1: number, extra: Partial<Room> = {}): Room => ({ id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], floor_material: "wood", ...extra });
const all = (a: WallAlign): WallAlign[] => [a, a, a, a];
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const box = (pts: Vec2[]) => [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
const outer = (rooms: Room[]) => box(generateWalls(rooms, sizes).walls.flatMap((w) => w.footprint)).map((v) => Math.round(v * 1000) / 1000);

test("an outer wall stands outside its line, on it or inside it, with closed corners", () => {
  for (const [align, out] of [[null, 0.4], ["out", 0.4], ["center", 0.2], ["in", 0]] as const) {
    const r = room("a", 0, 0, 5, 4, align ? { wall_aligns: all(align) } : {});
    assert.deepEqual(outer([r]), [0 - out, 0 - out, 5 + out, 4 + out].map((v) => v + 0));
    // no gap and no overlap at the corners: the footprints add up to the ring between the two faces
    const ring = (5 + 2 * out) * (4 + 2 * out) - (5 + 2 * (out - 0.4)) * (4 + 2 * (out - 0.4));
    near(generateWalls([r], sizes).walls.reduce((n, w) => n + Math.abs(polygonArea(w.footprint)), 0), ring);
    const o = box(floorOutline([r], [], 0.4, 0.2)!);
    [0 - out, 0 - out, 5 + out, 4 + out].forEach((v, i) => near(o[i], v));
  }
});

test("a room drawn clockwise has the same inside", () => {
  const r = room("a", 0, 0, 5, 4, { wall_aligns: all("in") });
  assert.deepEqual(outer([{ ...r, points: [...r.points].reverse() }]), [0, 0, 5, 4]);
});

test("a shared wall goes to the side asked for, from either room", () => {
  const a = (x?: WallAlign) => room("a", 0, 0, 4, 3, x ? { wall_aligns: [null, x, null, null] } : {});
  const b = (x?: WallAlign) => room("b", 4, 0, 8, 3, x ? { wall_aligns: [null, null, null, x] } : {});
  const xs = (rooms: Room[]) => box(generateWalls(rooms, sizes).walls.find((w) => !w.exterior)!.footprint);
  const check = (rooms: Room[], x0: number, x1: number) => (near(xs(rooms)[0], x0), near(xs(rooms)[2], x1));
  check([a(), b()], 3.9, 4.1);
  check([a("in"), b()], 3.8, 4);
  check([a("out"), b()], 4, 4.2);
  check([a(), b("in")], 4, 4.2);
  check([a(), b("out")], 3.8, 4);
});

test("a shared wall can be set flush with the outer wall it carries on", () => {
  // a's right wall carries on past b: automatic it follows the outer wall's inner face, by hand it goes where it is told
  const a = room("a", 0, 0, 4, 6, { wall_aligns: [null, "center", null, null] });
  const b = room("b", 4, 0, 8, 3);
  const walls = generateWalls([a, b], { exterior: 0.4, interior: 0.4 }).walls.filter((w) => Math.abs(w.a[0] - 4) < 1e-6 && Math.abs(w.b[0] - 4) < 1e-6);
  assert.equal(walls.length, 2);
  for (const w of walls) near(w.left, 0.2), near(w.right, 0.2);
});

test("a free wall stands beside its line, left and right as seen in the plan", () => {
  near(freeWallFaces({}, 0.2).left, 0.1);
  // drawn to the right in the plan (z runs down): its left is up, towards the smaller z
  const z = (align: "left" | "right") => box(generateWalls([], sizes, [{ id: "w", a: [0, 0], b: [3, 0], align }]).walls[0].footprint);
  near(z("left")[1], -0.2);
  near(z("left")[3], 0);
  near(z("right")[1], 0);
  near(z("right")[3], 0.2);
});

test("net area and furniture follow the wall's inner face", () => {
  const r = room("a", 0, 0, 5, 4, { wall_aligns: all("in") });
  const floor = { ...newFloor("f", "F", 0), rooms: [r] };
  near(netRoomArea(r, floor, sizes), 4.2 * 3.2);
  const item: Furniture = { id: "s", type: "sofa", x: 2, z: 0.9, rotation: 0, w: 1, d: 0.8, h: 0.8, variant: null };
  near(snapToWall(floor, item, { wall_exterior: 0.4, wall_interior: 0.2 })!.z, 0.8);
  near(snapToWall({ ...floor, rooms: [room("a", 0, 0, 5, 4)] }, { ...item, z: 0.5 }, { wall_exterior: 0.4, wall_interior: 0.2 })!.z, 0.4);
});

test("the outline at the walls' own faces takes their own thickness", () => {
  const r = room("a", 0, 0, 5, 4, { wall_thickness: [0.5, null, null, null] });
  const at = (faces: boolean) => box(floorOutline([r], [], 0.4, 0.2, false, faces)!);
  near(at(false)[1], -0.4);
  near(at(true)[1], -0.5);
  near(at(true)[3], 4.4);
});
