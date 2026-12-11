import {Matrix4, Vector3} from 'three';
import {solidSlabFootprint} from './interference';
import {poseRotation} from './position';
import {descendants, isPlaceholder, memberAtScope, type Part, type Scene} from './model';

export const resizeGrips = [
  {x: -1, y: -1, label: 'Resize top left'},
  {x: 0, y: -1, label: 'Resize top'},
  {x: 1, y: -1, label: 'Resize top right'},
  {x: -1, y: 0, label: 'Resize left'},
  {x: 1, y: 0, label: 'Resize right'},
  {x: -1, y: 1, label: 'Resize bottom left'},
  {x: 0, y: 1, label: 'Resize bottom'},
  {x: 1, y: 1, label: 'Resize bottom right'},
] as const;
export type ResizeGrip = (typeof resizeGrips)[number];
export type AssemblyEdit = Partial<Pick<Part, 'width' | 'height' | 'u' | 'v' | 'angle' | 'bend' | 'bendPlacement' | 'stockOffset' | 'clearance' | 'protrusion' | 'pose'>>;

export function resizeFrame(piece: Scene['pieces'][number]) {
  const p = piece.part;
  if (p.kind === 'assembly' || p.profileSource || p.layer || p.fastener) return;
  // An authored replacement outline is sized with its shapes in Design.
  const stockDriven = (p.design ?? []).reduce(
    (live, s) =>
      s.operation === 'outline' ? !!s.stockContour : live || (s.operation === 'add' && !!s.stockContour),
    !p.orderedDesign
  );
  if (!stockDriven) return;
  const seated = !!p.parent && !p.pose && !p.flat && !isPlaceholder(p);
  const height = piece.span ?? p.height;
  return {width: p.width, height, cx: p.stockOffset?.x ?? 0, cy: (seated ? -height / 2 : 0) + (p.stockOffset?.y ?? 0), seated, span: p.kind === 'shelf'};
}
type Frame = NonNullable<ReturnType<typeof resizeFrame>>;
export function gripPoint(f: Frame, g: ResizeGrip, z: number) {
  return new Vector3(f.cx + (g.x * f.width) / 2, f.cy + (g.y * f.height) / 2, z);
}
type Segment = {a: Vector3; b: Vector3; name: string};

// Clip candidate panel edges to the selected sheet's thickness. A long base
// edge crossing the wall plane supplies a snap even if its endpoints are far away.
export function resizeTargets(model: Scene, piece: Scene['pieces'][number], hidden: Set<string>) {
  const p = piece.part;
  const moving = p.parent
    ? descendants(
        [...model.byId.values()].map((q) => q.part),
        p.id
      )
    : new Set([p.id]);
  const inverse = piece.world.clone().invert();
  const segments: Segment[] = [];
  const support = model.supportFor(p)?.part.id;
  for (const solid of model.solids) {
    const id = solid.part.id;
    if (
      moving.has(id) ||
      solid.part.profileSource === p.id ||
      hidden.has(id) ||
      (!model.joinery && id !== support && !memberAtScope(model.byId, id, p.owner))
    )
      continue;
    const relative = new Matrix4().multiplyMatrices(inverse, solid.world);
    function edge(a: Vector3, b: Vector3) {
      const lo = -p.thickness - 0.001,
        hi = 0.001;
      if (Math.max(a.z, b.z) < lo || Math.min(a.z, b.z) > hi) return;
      const dz = b.z - a.z;
      if (Math.abs(dz) > 1e-10) {
        const t0 = (lo - a.z) / dz,
          t1 = (hi - a.z) / dz;
        segments.push({
          a: a.clone().lerp(b, Math.max(0, Math.min(t0, t1))),
          b: a.clone().lerp(b, Math.min(1, Math.max(t0, t1))),
          name: solid.part.name,
        });
      } else segments.push({a, b, name: solid.part.name});
    }
    const paths = isPlaceholder(solid.part) ? solid.paths : solid.veneerPaths;
    for (const contour of paths) {
      const front = contour.map((v) => new Vector3(v.X, v.Y, 0).applyMatrix4(relative));
      const back = contour.map((v) => new Vector3(v.X, v.Y, -solid.part.thickness).applyMatrix4(relative));
      for (let i = 0; i < front.length; i++) {
        const j = (i + 1) % front.length;
        edge(front[i], front[j]);
        edge(back[i], back[j]);
        edge(front[i], back[i]);
      }
    }
    // A wall's faces can cross the resize edge far from the wall's perimeter.
    // Use the material inside the moving sheet's slab to capture those faces.
    if (model.joinery && !p.bend && !solid.part.bend && solid.part.kind === 'panel' &&
      Math.abs(relative.elements[10]) < 1 - 1e-8) {
      const footprint = solidSlabFootprint(paths, relative, solid.part.thickness, -p.thickness, 0);
      const {elements} = relative;
      const atFace = (value: number, normal: number, front: number) => {
        if (Math.abs(normal) < 1 - 1e-10) return value;
        // The polygon union rounds to microns. Keep a square face's exact
        // station so rounding cannot turn full overlap into partial overlap.
        const back = front - normal * solid.part.thickness;
        return [front, back].find(depth => Math.abs(depth - value) < 0.001) ?? value;
      };
      for (const ring of footprint) {
        const points = ring.map(({X, Y}) =>
          new Vector3(atFace(X, elements[8], elements[12]), atFace(Y, elements[9], elements[13]), 0));
        points.forEach((a, i) => segments.push({a, b: points[(i + 1) % points.length], name: solid.part.name}));
      }
    }
  }
  return segments;
}

export function resizedPanel(
  p: Part,
  f: Frame,
  g: ResizeGrip,
  dx: number,
  dy: number,
  targets: Segment[],
  reachX: number,
  reachY: number
) {
  const initial = gripPoint(f, g, 0);
  const anchor = {x: 2 * f.cx - initial.x, y: 2 * f.cy - initial.y};
  let x = initial.x + dx,
    y = initial.y + dy;
  let snapName = '';
  function snap(axis: 'x' | 'y', value: number, low: number, high: number, reach: number) {
    const other = axis === 'x' ? 'y' : 'x';
    let nearest = reach,
      result = value;
    for (const {a, b, name} of targets) {
      if (Math.min(a[other], b[other]) > high + reach || Math.max(a[other], b[other]) < low - reach) continue;
      for (const pt of [a, b]) {
        if (Math.abs(a[axis] - b[axis]) > 0.001 && (pt[other] < low - reach || pt[other] > high + reach))
          continue;
        const distance = Math.abs(pt[axis] - value);
        if (distance < nearest) {
          nearest = distance;
          result = pt[axis];
          snapName = name;
        }
      }
    }
    return result;
  }
  if (g.x)
    x = snap(
      'x',
      x,
      g.y ? Math.min(anchor.y, y) : f.cy - f.height / 2,
      g.y ? Math.max(anchor.y, y) : f.cy + f.height / 2,
      reachX
    );
  if (g.y)
    y = snap(
      'y',
      y,
      g.x ? Math.min(anchor.x, x) : f.cx - f.width / 2,
      g.x ? Math.max(anchor.x, x) : f.cx + f.width / 2,
      reachY
    );
  const dimension = (v: number) => Math.max(1, Math.min(600, Number(v.toFixed(5))));
  const width = g.x ? dimension((x - anchor.x) * g.x) : p.width;
  const height = g.y ? dimension((y - anchor.y) * g.y) : p.height;
  const shiftX = (g.x * (width - p.width)) / 2,
    shiftY = f.seated ? 0 : (g.y * (height - p.height)) / 2;
  if (p.pose) {
    const shift = new Vector3(shiftX, shiftY, 0).applyMatrix4(poseRotation({pose: p.pose, angle: p.angle}));
    const round = (n: number) => Number(n.toFixed(8));
    const u = round(p.u + shift.x), v = round(p.v + shift.y), z = round(p.pose.z + shift.z);
    if (Math.max(Math.abs(u), Math.abs(v), Math.abs(z)) > 600) return;
    return {fields: {width, height, u, v, pose: {...p.pose, z}}, snapName};
  }
  const a = p.parent ? (p.angle * Math.PI) / 180 : 0,
    face = p.parent ? p.face : 1;
  const u = p.u + shiftX * Math.cos(a) - shiftY * face * Math.sin(a);
  const v = p.v + shiftX * Math.sin(a) + shiftY * face * Math.cos(a);
  if (Math.abs(u) > 600 || Math.abs(v) > 600) return;
  return {fields: {width, height, u: Number(u.toFixed(8)), v: Number(v.toFixed(8))}, snapName};
}
