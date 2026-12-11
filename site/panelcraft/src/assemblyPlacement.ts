import {bendStations, divideEdge, foldFrame, foldedPoint} from './bends';
import {Box3, Matrix4, Vector2, Vector3} from 'three';
import {descendants, isPlaceholder, memberAtScope, positionParent, type Part, type Scene} from './model';
import {flushEdgeSnaps, type FlushEdgeSnap} from './flushEdgeSnap';

export function mountingFrame(model: Scene, part: Part) {
  const parent = model.byId.get(positionParent(part) ?? '');
  if (parent?.part.bend && !part.pose && part.kind !== 'assembly')
    return parent.world
      .clone()
      .multiply(foldFrame(parent.part.bend, parent.part.thickness, part.u, part.v));
  return parent?.world ?? new Matrix4().makeRotationX(Math.PI / 2);
}

export const limitPosition = (value: number) => Math.max(-600, Math.min(600, Number(value.toFixed(8))));

function snapBounds(model: Scene, part: Part, hidden: Set<string>, toAxes: Matrix4) {
  const branch = descendants([...model.byId.values()].map(({part}) => part), part.id);
  const moving = new Box3();
  const targets: {box: Box3; name: string}[] = [];
  const point = new Vector3();
  for (const solid of model.solids) {
    const id = solid.part.id;
    if (hidden.has(id)) continue;
    if (
      !model.joinery &&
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
  return {moving, targets};
}

export function assemblyCopyPosition(model: Scene, part: Part): Pick<Part, 'u' | 'v' | 'pose'> {
  const axes = mountingFrame(model, part).clone().invert();
  const {moving, targets} = snapBounds(model, part, new Set(), axes);
  const origin = new Vector3(part.u, part.v, part.pose?.z ?? 0);
  const box = moving.isEmpty() ? new Box3(new Vector3(), new Vector3()) : moving;
  const obstacles = [box, ...targets.map(target => target.box)];
  const coordinates = part.pose ? (['x', 'y', 'z'] as const) : (['x', 'y'] as const);
  const candidates = coordinates.flatMap(axis => obstacles.flatMap(obstacle => [
    {axis, distance: obstacle.max[axis] - box.min[axis] + 5},
    {axis, distance: obstacle.min[axis] - box.max[axis] - 5},
  ]));
  // Keep the new assembly on the same level whenever there is room.
  candidates.sort((a, b) => Number(a.axis === 'z') - Number(b.axis === 'z') ||
    Math.abs(a.distance) - Math.abs(b.distance));
  const next = candidates.find(({axis, distance}) => {
    if (Math.abs(origin[axis] + distance) > 600) return false;
    const shift = new Vector3();
    shift[axis] = distance;
    const moved = box.clone().translate(shift);
    return obstacles.every(obstacle => !moved.intersectsBox(obstacle));
  });
  if (next) origin[next.axis] += next.distance;
  else origin.x = limitPosition(part.u + (part.u > 0 ? -5 : 5));
  return {u: origin.x, v: origin.y, pose: part.pose && {...part.pose, z: origin.z}};
}

export function translationSnaps(
  model: Scene,
  part: Part,
  hidden: Set<string>,
  origin: Vector3,
  axis: string,
  project: (point: Vector3) => Vector2,
  cameraNormal?: Vector3,
) {
  const {moving, targets} = snapBounds(model, part, hidden, new Matrix4());
  const flush = flushEdgeSnaps(model, part, hidden, origin, axis, project, cameraNormal);
  const axes = (['x', 'y', 'z'] as const).filter(key => axis.includes(key.toUpperCase()));
  const screenOrigin = project(origin.clone());
  const reach = axes.map(key => {
    const unit = origin.clone();
    unit[key]++;
    return Math.min(3, 7 / Math.max(0.001, project(unit).distanceTo(screenOrigin)));
  });
  return (position: Vector3): {position: Vector3; name: string; flush?: FlushEdgeSnap['flush']} | undefined => {
    const aligned = flush?.(position);
    if (aligned) return aligned;
    if (moving.isEmpty()) return;
    const delta = position.clone().sub(origin);
    const closest: {key: 'x' | 'y' | 'z'; shift: number; score: number; name: string}[] = [];
    for (const {box, name} of targets) {
      for (const [index, key] of axes.entries()) {
        const matchesFootprint = (['x', 'y', 'z'] as const).every(other =>
          other === key || (moving.max[other] + delta[other] >= box.min[other] - 0.01 &&
            moving.min[other] + delta[other] <= box.max[other] + 0.01)
        );
        if (!matchesFootprint) continue;
        const low = moving.min[key] + delta[key], high = moving.max[key] + delta[key];
        for (const [shift, touches] of [
          [box.min[key] - low, false], [box.max[key] - high, false],
          [box.min[key] - high, true], [box.max[key] - low, true],
        ] as const) {
          if (Math.abs(shift) > reach[index]) continue;
          // Prefer the common outer plane near a tie so the stock can fully
          // overlap. Opposing faces still snap when approaching a butt seam.
          const score = Math.abs(shift) + (touches ? 0.35 : 0);
          if (!closest[index] || score < closest[index].score) closest[index] = {key, shift, score, name};
        }
      }
    }
    const matches = closest.filter(Boolean);
    if (!matches.length) return;
    const snapped = position.clone();
    for (const {key, shift} of matches) snapped[key] += shift;
    return {position: snapped, name: matches[0].name};
  };
}

export function placementSnaps(model: Scene, part: Part, hidden: Set<string>) {
  const angle = (part.angle * Math.PI) / 180;
  const toAxes = new Matrix4().makeRotationZ(-angle).multiply(mountingFrame(model, part).clone().invert());
  const {moving, targets} = snapBounds(model, part, hidden, toAxes);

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
          const rank = Number(touches && !part.pose) * 2 + Number(dx !== undefined && dy !== undefined);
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
