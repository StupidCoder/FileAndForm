// Fit the finished outside contour in the panel's own plane. Each run between
// two corners develops into one rectangular blank with parallel bend bands.
import {Vector2} from 'three';
import {components, offset, solid} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';

export type WallSpan = {length: number; turn: number}; // signed radians, measured on the mid-surface
export interface WallRun {
  start: Vector2;
  heading: number;
  spans: WallSpan[];
}
export const outlineFitTolerance = 0.08;
const TAU = Math.PI * 2;
const diff = (a: Vector2, b: Vector2) => a.clone().sub(b);
const direction = (a: Vector2, b: Vector2) => diff(b, a).normalize();
const left = (a: Vector2) => new Vector2(-a.y, a.x);
const turn = (a: Vector2, b: Vector2) => Math.atan2(a.cross(b), a.dot(b));
const unit = (a: number) => new Vector2(Math.cos(a), Math.sin(a));
const fail = (s: string): never => {
  throw new Error(s);
};
const tooTight = 'A curve is too tight for this stock thickness. Enlarge the outline or soften the corner.';
const tooSmall = 'There is too little room for a floor joint. Enlarge the outline or use thinner stock.';

type Arc = WallSpan & {from: Vector2; tangent: Vector2};
function toPoint(from: Vector2, tangent: Vector2, to: Vector2): Arc {
  const d = diff(to, from),
    a = 2 * turn(tangent, d),
    chord = d.length();
  return {from, tangent, turn: a, length: Math.abs(a) < 1e-7 ? chord : (chord * a) / (2 * Math.sin(a / 2))};
}
function at(arc: Arc, f: number) {
  const a = arc.turn * f;
  if (Math.abs(arc.turn) < 1e-7) return arc.from.clone().addScaledVector(arc.tangent, arc.length * f);
  const r = arc.length / arc.turn;
  return arc.from
    .clone()
    .addScaledVector(arc.tangent, r * Math.sin(a))
    .addScaledVector(left(arc.tangent), r * (1 - Math.cos(a)));
}
function deviation(arc: Arc, p: Vector2) {
  const d = diff(p, arc.from);
  if (Math.abs(arc.turn) < 1e-7)
    return at(arc, Math.max(0, Math.min(1, d.dot(arc.tangent) / arc.length))).distanceTo(p);
  const r = arc.length / arc.turn,
    center = arc.from.clone().addScaledVector(left(arc.tangent), r);
  const angle = turn(diff(arc.from, center), diff(p, center)) * Math.sign(r);
  if ((angle + TAU) % TAU <= Math.abs(arc.turn)) return Math.abs(center.distanceTo(p) - Math.abs(r));
  return Math.min(arc.from.distanceTo(p), at(arc, 1).distanceTo(p));
}
function vertexTangent(a: Vector2, b: Vector2, c: Vector2) {
  const u = diff(b, a),
    v = diff(c, b);
  return u.clone().multiplyScalar(v.lengthSq()).addScaledVector(v, u.lengthSq()).normalize();
}
// A pair of arcs joins the two endpoint tangents continuously. Subdivide only
// when the actual outline departs from the pair by more than the fit tolerance.
function fit(points: Vector2[], from: number, to: number, t0: Vector2, t1: Vector2): Arc[] {
  const p = points[from],
    q = points[to],
    d = diff(q, p);
  const projection = d.dot(t0) + d.dot(t1);
  const divisor = projection + Math.sqrt(projection ** 2 + 2 * (1 - t0.dot(t1)) * d.lengthSq());
  if (divisor > 1e-8 && d.lengthSq() > 1e-8) {
    const mid = p
      .clone()
      .add(q)
      .addScaledVector(diff(t0, t1), d.lengthSq() / divisor)
      .multiplyScalar(0.5);
    const a = toPoint(p, t0, mid),
      reverse = toPoint(q, t1.clone().negate(), mid);
    const b = {
      from: mid,
      tangent: unit(t1.angle() + reverse.turn),
      length: reverse.length,
      turn: -reverse.turn,
    };
    if (
      [a, b].every((v) => Number.isFinite(v.length) && v.length > 0.000001) &&
      points
        .slice(from + 1, to)
        .every((v) => Math.min(deviation(a, v), deviation(b, v)) < outlineFitTolerance)
    )
      return [a, b];
  }
  if (to - from < 2) return fail(tooTight);
  const m = (from + to) >> 1,
    tangent = vertexTangent(points[m - 1], points[m], points[m + 1]);
  return [...fit(points, from, m, t0, tangent), ...fit(points, m, to, tangent, t1)];
}

function fitRun(pts: Vector2[], startTangent?: Vector2, endTangent?: Vector2): WallRun {
  const n = pts.length - 1;
  const lengths = pts.slice(1).map((p, i) => p.distanceTo(pts[i]));
  // Isolate long straight edges meeting densely sampled splines at a tangent.
  const flat = lengths.map(
    (len, i) => n === 1 || len > 3 * Math.min(lengths[i - 1] ?? Infinity, lengths[i + 1] ?? Infinity)
  );
  function tangent(i: number) {
    if (i === 0 && startTangent) return startTangent;
    if (i === n && endTangent) return endTangent;
    if (i > 0 && flat[i - 1]) return direction(pts[i - 1], pts[i]);
    if (i < n && flat[i]) return direction(pts[i], pts[i + 1]);
    if (i > 0 && i < n) return vertexTangent(pts[i - 1], pts[i], pts[i + 1]);
    const start = i === 0,
      a = start ? 0 : n - 2;
    const chord = direction(pts[a], pts[a + 1]),
      lastChord = direction(pts[a + 1], pts[a + 2]);
    const middle = vertexTangent(pts[a], pts[a + 1], pts[a + 2]);
    // Reflect the middle tangent about the chord to recover a circular endpoint tangent.
    const edge = start ? chord : lastChord;
    return unit(2 * edge.angle() - middle.angle());
  }
  const spans: WallSpan[] = [];
  function append(seg: WallSpan) {
    const prev = spans.at(-1);
    // Equal curvature is one bend (or one flat), even across sampled vertices.
    if (
      prev &&
      Math.abs(prev.turn / prev.length - seg.turn / seg.length) * Math.max(prev.length, seg.length) < 0.00025
    ) {
      prev.length += seg.length;
      prev.turn += seg.turn;
    } else spans.push({length: seg.length, turn: seg.turn});
  }
  for (let i = 0; i < n; ) {
    if (flat[i]) {
      append({length: pts[i].distanceTo(pts[i + 1]), turn: 0});
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && !flat[j]) j++;
    for (const arc of fit(pts, i, j, tangent(i), tangent(j))) append(arc);
    i = j;
  }
  return {start: pts[0].clone(), heading: tangent(0).angle(), spans};
}

export function wallOutline(paths: Paths, t: number, seam: number, extra: number[] = [], inset = 0) {
  const islands = components(paths);
  if (islands.length !== 1) return fail('Choose a panel with one continuous outside edge.');
  const outer = solid(islands[0][0]);
  if (!Number.isFinite(inset) || inset < 0) return fail('Use a non-negative wall inset.');
  const contours = inset ? offset([outer], -inset, 'miter') : [outer];
  if (contours.length !== 1) return fail('The inset removes or splits the wall outline. Reduce the inset.');
  // Fillets that meet on an edge can leave two tangent points a few
  // microns apart after polygon rounding. A heading on that tiny edge
  // is unreliable and would turn one smooth transition into two seams.
  const original: Vector2[] = [];
  const minEdge = 0.005;
  for (const p of solid(contours[0])) {
    const point = new Vector2(p.X, p.Y);
    if (!original.length || point.distanceTo(original.at(-1)!) > minEdge) original.push(point);
  }
  if (original.length > 1 && original[0].distanceTo(original.at(-1)!) <= minEdge) original.pop();
  if (original.length < 3) return fail('Choose a panel with one continuous outside edge.');
  const vertexTurns = original.map((v, i) =>
    turn(direction(original.at(i - 1)!, v), direction(v, original[(i + 1) % original.length]))
  );
  const closed = vertexTurns.every((a) => Math.abs(a) <= Math.PI / 7);
  const stations = [0];
  original.forEach((v, i) => stations.push(stations[i] + v.distanceTo(original[(i + 1) % original.length])));
  const targets = [...new Set([...(closed ? [seam] : []), ...extra])]
    .map((p) => (stations.at(-1)! * p) / 100)
    .sort((a, b) => a - b);
  const ring: Vector2[] = [],
    seamIndices = new Set<number>();
  const chosen = new Set<number>();
  original.forEach((p, i) => {
    const start = stations[i],
      end = stations[i + 1],
      len = end - start,
      next = (i + 1) % original.length;
    const index = ring.length;
    ring.push(p);
    if (Math.abs(vertexTurns[i]) > Math.PI / 7) seamIndices.add(index);
    for (const s of targets.filter((s) => s >= start && s < end)) {
      // Preserve curve sample spacing. On long straight segments insert the
      // split at the requested station, including mid-edge on a rectangle.
      if (s - start < 0.01 || (len < 2 * t && s - start <= end - s)) chosen.add(i);
      else if (end - s < 0.01 || len < 2 * t) chosen.add(next);
      else {
        seamIndices.add(ring.length);
        ring.push(p.clone().lerp(original[next], (s - start) / len));
      }
    }
  });
  const selectedVertices = new Set([...chosen].map((i) => original[i]));
  ring.forEach((v, i) => {
    if (selectedVertices.has(v)) seamIndices.add(i);
  });
  const seams = [...seamIndices].sort((a, b) => a - b),
    n = ring.length;
  // A cut on a smooth perimeter gives both strip ends the same tangent.
  // Estimating each end independently can invent a corner and a large setback.
  function seamTangent(i: number) {
    const p = ring[i],
      prev = ring.at(i - 1)!,
      next = ring[(i + 1) % n];
    const incoming = diff(p, prev),
      outgoing = diff(next, p);
    if (Math.abs(turn(incoming, outgoing)) > Math.PI / 7) return;
    if (incoming.length() > 3 * outgoing.length()) return incoming.normalize();
    if (outgoing.length() > 3 * incoming.length()) return outgoing.normalize();
    return vertexTangent(prev, p, next);
  }
  const runs = seams.map((begin, i) => {
    const end = seams[(i + 1) % seams.length],
      points = [ring[begin]];
    for (let j = (begin + 1) % n; ; j = (j + 1) % n) {
      points.push(ring[j]);
      if (j === end) break;
    }
    const run = fitRun(points, seamTangent(begin), seamTangent(end));
    const heading = unit(run.heading);
    run.start.addScaledVector(left(heading), t / 2 + 0.002);
    // Offset an arc analytically. Its sweep and tangents stay the same while
    // the developed mid-surface length changes by the signed turning angle.
    for (const span of run.spans) {
      span.length -= (t / 2 + 0.002) * span.turn;
      if (span.length <= 0) return fail(tooTight);
    }
    return run;
  });
  const ends = runs.map((run) => unit(run.heading + run.spans.reduce((sum, s) => sum + s.turn, 0)));
  const anglesAtSeam = runs.map((r, i) => turn(ends[(i + runs.length - 1) % runs.length], unit(r.heading)));
  function trim(run: WallRun, amount: number, front: boolean) {
    if (amount < 0) {
      const target = front ? run.spans[0] : run.spans.at(-1)!;
      if (front) run.start.addScaledVector(unit(run.heading), amount);
      if (!target.turn) target.length -= amount;
      else if (front) run.spans.unshift({length: -amount, turn: 0});
      else run.spans.push({length: -amount, turn: 0});
      return;
    }
    while (amount > 1e-8 && run.spans.length) {
      const span = front ? run.spans[0] : run.spans.at(-1)!;
      const used = Math.min(amount, span.length),
        fraction = used / span.length;
      if (front) {
        run.start = at({...span, from: run.start, tangent: unit(run.heading)}, fraction);
        run.heading += fraction * span.turn;
      }
      amount -= used;
      span.length -= used;
      span.turn *= 1 - fraction;
      if (span.length < 1e-7) {
        if (front) run.spans.shift();
        else run.spans.pop();
      }
    }
    if (!run.spans.length) return fail(tooSmall);
  }
  runs.forEach((run, i) => {
    const a = anglesAtSeam[i],
      b = anglesAtSeam[(i + 1) % runs.length];
    // Clip the approaching end to the inner face of the other wall. An
    // oblique joint cut square needs clearance for its far corner as well.
    function setbacks(angle: number) {
      if (Math.abs(angle) < 0.01) return [0, 0];
      const m = (t / 2 + 0.002) * Math.tan(angle / 2);
      const butt = ((t / 2) * (1 + Math.abs(Math.cos(angle)))) / Math.abs(Math.sin(angle));
      return [m - butt, m + butt];
    }
    trim(run, setbacks(a)[0], true);
    // At a reentrant corner the approaching curved face bulges beyond its
    // tangent. Leave its sagitta across one stock thickness at the butt.
    const last = run.spans.at(-1)!;
    const curveRadius = Math.abs(last.length / last.turn);
    const reach = t / Math.max(0.1, Math.abs(Math.sin(b)));
    const clearance =
      b < -0.01 && last.turn
        ? reach ** 2 / (curveRadius + Math.sqrt(Math.max(0, curveRadius ** 2 - reach ** 2)))
        : 0;
    trim(run, setbacks(b)[1] + clearance, false);
  });
  return {runs, closed, smoothSeams: anglesAtSeam.map((angle) => Math.abs(angle) < 0.01)};
}
