import {bendStations, divideEdge, foldFrame, foldedPoint} from './bends';
import {Box3, Matrix4, Vector2, Vector3} from 'three';
import {descendants, isPlaceholder, memberAtScope, positionParent, type Part, type Scene} from './model';

export function mountingFrame(model: Scene, part: Part) {
  const parent = model.byId.get(positionParent(part) ?? '');
  if (parent?.part.bend && part.kind !== 'assembly')
    return parent.world
      .clone()
      .multiply(foldFrame(parent.part.bend, parent.part.thickness, part.u, part.v));
  return parent?.world ?? new Matrix4().makeRotationX(Math.PI / 2);
}

export const limitPosition = (value: number) => Math.max(-600, Math.min(600, Number(value.toFixed(8))));

export function placementSnaps(model: Scene, part: Part, hidden: Set<string>) {
  const branch = descendants(
    [...model.byId.values()].map((p) => p.part),
    part.id
  );
  const angle = (part.angle * Math.PI) / 180;
  const toAxes = new Matrix4().makeRotationZ(-angle).multiply(mountingFrame(model, part).clone().invert());
  const moving = new Box3();
  const targets: {box: Box3; name: string}[] = [];
  const point = new Vector3();
  for (const solid of model.solids) {
    const id = solid.part.id;
    if (hidden.has(id)) continue;
    if (
      !branch.has(id) &&
      !memberAtScope(model.byId, id, part.owner) &&
      id !== model.supportFor(part)?.part.id
    )
      continue;
    const relative = new Matrix4().multiplyMatrices(toAxes, solid.world);
    const box = new Box3();
    // Use the finished panel edges, excluding projecting joint tabs. Placeholder
    // primitives have their own outline and thickness.
    const paths = isPlaceholder(solid.part) ? solid.paths : solid.veneerPaths;
    const bend = solid.part.bend,
      thickness = solid.part.thickness;
    const stations = bend ? bendStations(bend, thickness) : [];
    for (const path of paths)
      for (const {X, Y} of bend
        ? path.flatMap((p, i) => divideEdge(p, path[(i + 1) % path.length], bend.axis, stations))
        : path) {
        if (bend) {
          for (const z of [0, -thickness])
            box.expandByPoint(foldedPoint(X, Y, z, bend, thickness).applyMatrix4(relative));
          continue;
        }
        box.expandByPoint(point.set(X, Y, 0).applyMatrix4(relative));
        box.expandByPoint(point.set(X, Y, -solid.part.thickness).applyMatrix4(relative));
      }
    if (box.isEmpty()) continue;
    if (branch.has(id)) moving.union(box);
    else targets.push({box, name: solid.part.name});
  }

  return (du: number, dv: number, reach: number) => {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const x = c * du + s * dv,
      y = -s * du + c * dv;
    let best: {dx: number; dy: number; rank: number; distance: number; name: string} | undefined;
    if (moving.isEmpty()) return;
    for (const {box, name} of targets) {
      if (moving.max.z < box.min.z - 0.01 || moving.min.z > box.max.z + 0.01) continue;
      const left = moving.min.x + x,
        right = moving.max.x + x;
      const top = moving.min.y + y,
        bottom = moving.max.y + y;
      if (
        right < box.min.x - reach ||
        left > box.max.x + reach ||
        bottom < box.min.y - reach ||
        top > box.max.y + reach
      )
        continue;
      const differences = (lo: number, hi: number, a: number, b: number) =>
        [a - lo, a - hi, b - lo, b - hi].filter((d) => Math.abs(d) <= reach);
      const xs = differences(left, right, box.min.x, box.max.x);
      const ys = differences(top, bottom, box.min.y, box.max.y);
      for (const dx of [...xs, undefined])
        for (const dy of [...ys, undefined]) {
          if (dx === undefined && dy === undefined) continue;
          const mx = dx ?? 0,
            my = dy ?? 0;
          const overlapX = Math.min(right + mx, box.max.x) - Math.max(left + mx, box.min.x);
          const overlapY = Math.min(bottom + my, box.max.y) - Math.max(top + my, box.min.y);
          if (Math.min(overlapX, overlapY) < -0.00001) continue;
          // Prefer a butt joint with a shared edge over overlapping walls or point contact.
          const touches =
            Math.abs(Math.min(overlapX, overlapY)) < 0.00001 && Math.max(overlapX, overlapY) > 0.01;
          const rank = Number(touches) * 2 + Number(dx !== undefined && dy !== undefined);
          const distance = mx * mx + my * my;
          if (!best || rank > best.rank || (rank === best.rank && distance < best.distance)) {
            best = {dx: mx, dy: my, rank, distance, name};
          }
        }
    }
    if (best)
      return {
        u: part.u + du + c * best.dx - s * best.dy,
        v: part.v + dv + s * best.dx + c * best.dy,
        name: best.name,
      };
  };
}

// A wall can be square to another wall even when both are oblique to the workplane axes.
export function rotationStops(model: Scene, part: Part, hidden: Set<string>) {
  const branch = descendants(
    [...model.byId.values()].map((p) => p.part),
    part.id
  );
  const inverse = mountingFrame(model, part).clone().invert();
  const support = model.supportFor(part);
  const headings: number[] = [];
  for (const piece of model.pieces) {
    if (
      branch.has(piece.part.id) ||
      hidden.has(piece.part.id) ||
      piece.part.owner !== part.owner ||
      (support
        ? model.supportFor(piece.part) !== support
        : positionParent(piece.part) !== positionParent(part))
    )
      continue;
    const relative = inverse.clone().multiply(piece.world);
    const [x, y, z] = relative.elements;
    if (Math.abs(z) < 0.00001) headings.push((Math.atan2(y, x) * 180) / Math.PI);
  }
  return (angle: number) => {
    let stop = Math.round(angle / 15) * 15;
    for (const heading of headings) {
      const square = heading + 90 * Math.round((angle - heading) / 90);
      if (Math.abs(square - angle) < Math.abs(stop - angle)) stop = square;
    }
    return Math.abs(stop - angle) <= 3 ? stop : Math.round(angle * 10) / 10;
  };
}

// Choose the two mounting axes that best match the visible horizontal and vertical.
export function arrowDelta(key: string, u: Vector2, v: Vector2, mm: number) {
  const horizontal = key === 'ArrowRight' || key === 'ArrowLeft';
  const swap = Math.abs(v.x) + Math.abs(u.y) > Math.abs(u.x) + Math.abs(v.y);
  const alongU = horizontal !== swap;
  const axis = alongU ? u : v;
  const sign = Math.sign(horizontal ? axis.x : axis.y) || 1;
  const delta = sign * mm * (key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1);
  return {u: alongU ? delta : 0, v: alongU ? 0 : delta};
}
