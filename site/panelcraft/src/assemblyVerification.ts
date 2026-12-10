import {Box3, Vector3} from 'three';
import {components} from '../../cutcharm/src/geometry';
import {triangles} from './interference';
import {fabricated} from './joinery';
import {positionParent, type Piece, type Scene} from './model';

type Tuple = [number, number, number];
export type AssemblyStep = {
  scope: string;
  scopeParts: string[];
  label: string;
  moving: string[];
  placed: string[];
  offset: Tuple;
  stop?: number;
  blockers?: string[];
};
export type AssemblyPlan = {
  status: 'verified' | 'blocked' | 'limit' | 'unsupported' | 'empty';
  steps: AssemblyStep[];
};
type Prism = {vertices: Vector3[]; axes: Vector3[]; edges: Vector3[]; bounds: Box3};
const clearance = 0.01;
const budget = 100_000;

export function verificationPieces(scene: Scene): Piece[] {
  return scene.pieces.filter(piece => fabricated(piece.part)).flatMap(piece => {
    const split = scene.splits.get(piece.part.id);
    if (!split || split.error) return [piece];
    return split.leaves.map(section => ({
      ...piece,
      part: {...piece.part, id: piece.part.id + '/' + section.id, name: piece.part.name + ' · ' + section.id},
      paths: section.paths,
    }));
  });
}

const groupPalette = ['#497ca8', '#c9913e', '#449378', '#966fba', '#99964d', '#ad6888'];

function connectedGroups(scene: Scene) {
  const links = new Map(scene.pieces.filter(piece => fabricated(piece.part))
    .map(piece => [piece.part.id, new Set<string>()]));
  for (const [a, b] of scene.connections) {
    if (!links.has(a) || !links.has(b)) continue;
    links.get(a)!.add(b);
    links.get(b)!.add(a);
  }

  const visited = new Set<string>();
  const groups: Set<string>[] = [];
  for (const id of links.keys()) {
    if (visited.has(id)) continue;
    const group = new Set([id]);
    for (const member of group) {
      visited.add(member);
      for (const neighbor of links.get(member)!) group.add(neighbor);
    }
    groups.push(group);
  }

  return groups.sort((a, b) => b.size - a.size);
}

function cutPieceIds(scene: Scene, id: string) {
  const split = scene.splits.get(id);
  return split && !split.error ? split.leaves.map(leaf => id + '/' + leaf.id) : [id];
}

export function verificationGroupColors(scene: Scene) {
  const colors = new Map<string, string>();
  connectedGroups(scene).forEach((group, index) => {
    const color = groupPalette[index] ?? `hsl(${index * 137.508 % 360}, 45%, 52%)`;
    for (const id of group) {
      for (const pieceId of cutPieceIds(scene, id)) colors.set(pieceId, color);
    }
  });
  return colors;
}

function prismGeometry(piece: Piece): Prism[] {
  return triangles(piece.paths).map(triangle => {
    const vertices = [0, -piece.part.thickness].flatMap(z =>
      triangle.map(p => new Vector3(p.x, p.y, z).applyMatrix4(piece.world))
    );
    const planeEdges = triangle.map((_, i) => vertices[(i + 1) % 3].clone().sub(vertices[i]).normalize());
    const normal = vertices[0].clone().sub(vertices[3]).normalize();
    return {
      vertices, bounds: new Box3().setFromPoints(vertices),
      edges: [...planeEdges, normal],
      axes: [normal, ...planeEdges.map(edge => edge.clone().cross(normal))],
    };
  });
}
function extent(vertices: Vector3[], axis: Vector3): [number, number] {
  let min = Infinity, max = -Infinity;
  for (const vertex of vertices) {
    const value = vertex.dot(axis);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return [min, max];
}

function sweepBounds(a: Box3, b: Box3, direction: Vector3, limit: number) {
  let low = 0, high = limit;
  for (const axis of ['x', 'y', 'z'] as const) {
    const speed = direction[axis];
    const enter = b.min[axis] - a.max[axis] + clearance;
    const exit = b.max[axis] - a.min[axis] - clearance;
    if (enter >= exit) return false;
    if (Math.abs(speed) < 1e-8) {
      if (enter >= 0 || exit <= 0) return false;
    } else {
      low = Math.max(low, Math.min(enter / speed, exit / speed));
      high = Math.min(high, Math.max(enter / speed, exit / speed));
      if (high <= low) return false;
    }
  }
  return high > low;
}

// Intersect the distance intervals in which the two convex prisms overlap
// on every separating axis. This checks the whole slide, including thin tabs.
function sweepPrisms(a: Prism, b: Prism, direction: Vector3, limit: number) {
  let low = 0, high = limit;
  const axes = [...a.axes, ...b.axes, ...a.edges.flatMap(x => b.edges.map(y => x.clone().cross(y)))];
  for (const axis of axes) {
    if (axis.lengthSq() < 1e-12) continue;
    axis.normalize();
    const [amin, amax] = extent(a.vertices, axis);
    const [bmin, bmax] = extent(b.vertices, axis);
    const enter = bmin - amax + clearance;
    const exit = bmax - amin - clearance;
    if (enter >= exit) return 0;
    const speed = direction.dot(axis);
    if (Math.abs(speed) < 1e-8) {
      if (enter >= 0 || exit <= 0) return 0;
    } else {
      low = Math.max(low, Math.min(enter / speed, exit / speed));
      high = Math.min(high, Math.max(enter / speed, exit / speed));
      if (high <= low) return 0;
    }
  }
  return high;
}

type Member = {label: string; mask: bigint; items: number[]};
type Removal = {member: Member; direction: Vector3; distance: number; contents?: Removal[]};
type Trap = {remaining: Member; moving: Member; direction: Vector3; stop: number; blockers: number[]};

export function verifyAssembly(scene: Scene): AssemblyPlan {
  const pieces = verificationPieces(scene);
  if (!pieces.length) return {status: 'empty', steps: []};
  if (pieces.some(piece => piece.part.bend || components(piece.paths).length !== 1) || [...scene.splits.values()].some(split => split.error))
    return {status: 'unsupported', steps: []};
  const bits = pieces.map((_, i) => 1n << BigInt(i));
  const indices = (mask: bigint) => pieces.flatMap((_, i) => (bits[i] & mask) !== 0n ? [i] : []);
  const single = pieces.map((piece, i) => ({label: piece.part.name, mask: bits[i], items: [i]}));
  const all = bits.reduce((a, bit) => a | bit, 0n);
  const owners = new Map<string, number[]>();
  for (const [i, piece] of pieces.entries()) {
    let parent = positionParent(piece.part) ?? piece.part.owner;
    const visited = new Set<string>();
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      const current = scene.byId.get(parent)?.part;
      if (!current) break;
      if (current.kind === 'assembly') {
        const members = owners.get(parent) ?? [];
        members.push(i);
        owners.set(parent, members);
      }
      parent = positionParent(current) ?? current.owner;
    }
  }
  const assemblies = [...owners].flatMap(([id, items]): Member[] => items.length > 1 ? [{
    label: scene.byId.get(id)!.part.name,
    items, mask: items.reduce((mask, i) => mask | bits[i], 0n),
  }] : []).sort((a, b) => b.items.length - a.items.length);
  const root = assemblies.find(group => group.mask === all) ??
    {label: 'Assembly', mask: all, items: pieces.map((_, i) => i)};
  const prisms = pieces.map(prismGeometry);
  const bounds = prisms.map(group => group.reduce((box, prism) => box.union(prism.bounds), new Box3()));
  const indexById = new Map(pieces.map((piece, index) => [piece.part.id, index]));
  const jointGroups = connectedGroups(scene).map((group, index): Member => {
    const items = [...group].flatMap(id => cutPieceIds(scene, id).map(pieceId => indexById.get(pieceId)!));
    const mask = items.reduce((result, i) => result | bits[i], 0n);
    const assembly = assemblies.find(candidate => candidate.mask === mask);
    return {items, mask, label: assembly?.label ??
      (items.length === 1 ? single[items[0]].label : `Joint group ${index + 1}`)};
  });
  const glueOrder = scene.activeFaceGlues.map(glue => {
    const source = scene.byId.get(glue.source)!;
    const target = scene.byId.get(glue.target)!;
    const mask = (id: string) => cutPieceIds(scene, id).reduce((result, pieceId) =>
      result | (bits[indexById.get(pieceId)!] ?? 0n), 0n);
    const a = mask(glue.source);
    const b = mask(glue.target);
    // Build horizontal glue stacks from the bottom. For upright face joints,
    // start with the receiving panel and add pieces onto it.
    const horizontal = Math.abs(new Vector3(0, 0, 1).transformDirection(target.world).y) > 0.999;
    const height = (piece: Piece) =>
      new Vector3(0, 0, -piece.part.thickness / 2).applyMatrix4(piece.world).y;
    return horizontal && height(source) < height(target) ? [a, b] : [b, a];
  });
  const sceneBounds = bounds.reduce((box, b) => box.union(b), new Box3());
  const distance = sceneBounds.getSize(new Vector3()).length() + 15;
  const directions: Vector3[] = [];
  function addDirection(axis: Vector3) {
    axis.normalize();
    if (!directions.some(d => d.dot(axis) > 1 - 1e-8)) directions.push(axis);
  }
  for (const piece of pieces) for (const axis of [new Vector3(1), new Vector3(0, 1), new Vector3(0, 0, 1)]) {
    addDirection(axis.transformDirection(piece.world));
    addDirection(axis.clone().negate());
  }
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1])
    if (x || y || z) addDirection(new Vector3(x, y, z));
  const cache = new Map<string, number>();
  let tests = 0, coarseChecks = 0, work = 0, exhausted = false;
  function hit(a: number, b: number, d: number, complete = false) {
    const key = a + '/' + b + '/' + d;
    const existing = cache.get(key);
    if (!complete && existing !== undefined) return existing;
    const direction = directions[d];
    let last = 0;
    if (sweepBounds(bounds[a], bounds[b], direction, distance)) {
      for (const one of prisms[a]) for (const two of prisms[b]) {
        if (++coarseChecks > 10_000_000) {
          exhausted = true;
          return last;
        }
        if (!sweepBounds(one.bounds, two.bounds, direction, distance)) continue;
        if (++work > 300_000) {
          exhausted = true;
          return last;
        }
        last = Math.max(last, sweepPrisms(one, two, direction, distance));
        if (last && !complete) {
          cache.set(key, last);
          return last;
        }
      }
    }
    cache.set(key, last);
    return last;
  }
  function travel(moving: number[], obstacles: number[], direction: Vector3) {
    const radius = (box: Box3) => box.getSize(new Vector3()).dot(
      new Vector3(Math.abs(direction.x), Math.abs(direction.y), Math.abs(direction.z))
    ) / 2;
    const low = Math.min(...moving.map(i => bounds[i].getCenter(new Vector3()).dot(direction) - radius(bounds[i])));
    const high = Math.max(...obstacles.map(i => bounds[i].getCenter(new Vector3()).dot(direction) + radius(bounds[i])));
    return Math.max(12, high - low + 10);
  }
  let stalled: bigint | undefined;
  const found = new Map<bigint, Removal[] | null>();
  const finalFound = new Map<bigint, Removal[] | null>();
  const contains = (mask: bigint, member: Member) => (member.mask & mask) === member.mask;
  function search(mask: bigint, recordTrap: boolean, finalGroups?: Member[]): Removal[] | undefined {
    if (!mask) return [];
    const memo = finalGroups ? finalFound : found;
    const cached = memo.get(mask);
    if (cached !== undefined) return cached ?? undefined;
    if (++tests > budget || exhausted) {
      exhausted = true;
      return;
    }
    const remaining = indices(mask);
    if (remaining.length === 1) return [{member: single[remaining[0]], distance: 0, direction: directions[0]}];
    const choices = finalGroups ? finalGroups.filter(group => contains(mask, group)) : [
      ...assemblies.filter(group => group.mask !== mask && contains(mask, group)),
      ...remaining.map(i => single[i]),
    ];
    let canRemove = false;
    for (const member of choices) {
      const rest = mask ^ member.mask;
      if (glueOrder.some(([first, second]) => (member.mask & first) && (rest & second))) continue;
      const obstacles = indices(rest);
      for (const [d, direction] of directions.entries()) {
        const blocked = member.items.some(a => obstacles.some(b => hit(a, b, d) > 0));
        if (exhausted) return;
        if (blocked) continue;
        canRemove = true;
        const needsAssembly = !finalGroups && member.items.length > 1;
        const contents = needsAssembly ? search(member.mask, false) : undefined;
        if (needsAssembly && !contents) break;
        const tail = search(rest, recordTrap, finalGroups);
        if (!tail) break; // Any successful direction leaves the same remaining assembly.
        const plan = [{member, direction, distance: obstacles.length ? travel(member.items, obstacles, direction) : 0,
          contents}, ...tail];
        memo.set(mask, plan);
        return plan;
      }
    }
    if (recordTrap && (!canRemove || stalled === undefined) &&
      (stalled === undefined || remaining.length < indices(stalled).length)) stalled = mask;
    if (recordTrap) memo.set(mask, null);
  }

  const steps: AssemblyStep[] = [];
  const ids = (items: number[]) => items.map(i => pieces[i].part.id);
  function failed(scope: Member, finalGroups?: Member[]): AssemblyPlan {
    const mask = stalled ?? scope.mask;
    const remaining = indices(mask);
    const candidates = finalGroups ? finalGroups.filter(group => contains(mask, group)) : remaining.map(i => single[i]);
    let trap: Trap | undefined;
    if (!exhausted) for (const member of candidates) for (const [d, direction] of directions.entries()) {
      if (exhausted) break;
      const rest = mask ^ member.mask;
      if (glueOrder.some(([first, second]) => (member.mask & first) && (rest & second))) continue;
      const hits = indices(rest).map(other => ({other,
        stop: Math.max(...member.items.map(i => hit(i, other, d, true)))}));
      const stop = Math.max(0, ...hits.map(h => h.stop));
      if (stop && (!trap || stop < trap.stop)) trap = {
        remaining: {mask, label: scope.label, items: remaining},
        moving: member, direction, stop,
        blockers: hits.filter(h => h.stop >= stop - clearance && h.stop > 0).map(h => h.other),
      };
    }
    if (trap && !exhausted) {
      const move = trap;
      const obstacles = move.remaining.items.filter(i => !move.moving.items.includes(i));
      const distance = Math.max(move.stop + 8, travel(move.moving.items, obstacles, move.direction));
      steps.push({
        scope: scope.label, scopeParts: ids(move.remaining.items), label: move.moving.label,
        moving: ids(move.moving.items),
        placed: ids(obstacles),
        offset: move.direction.clone().multiplyScalar(distance).toArray(),
        stop: 1 - Math.min(1, (move.stop + 0.1) / distance), blockers: ids(move.blockers),
      });
    }
    return {status: exhausted ? 'limit' : 'blocked', steps};
  }

  function assemble(scope: Member, removals: Removal[]) {
    const assembly = removals.slice().reverse();
    for (const operation of assembly) if (operation.contents) assemble(operation.member, operation.contents);
    const placed: string[] = [];
    const scopeParts = ids(scope.items);
    for (const {member, direction, distance} of assembly) {
      const moving = ids(member.items);
      steps.push({scope: scope.label, scopeParts, label: member.label, moving, placed: placed.slice(),
        offset: direction.clone().multiplyScalar(distance).toArray()});
      placed.push(...moving);
    }
  }

  // With no built units, use the regular planning sequence. Otherwise build
  // each joint group in isolation and move only whole groups in the final pass.
  const finalGroups = jointGroups.length > 1 && jointGroups.some(group => group.items.length > 1)
    ? jointGroups.slice().reverse() : undefined;
  if (finalGroups) {
    for (const group of jointGroups) {
      if (group.items.length === 1) continue;
      stalled = undefined;
      const plan = search(group.mask, true);
      if (!plan) return failed(group);
      assemble(group, plan);
    }
  }
  stalled = undefined;
  const result = search(all, true, finalGroups);
  if (!result) return failed(root, finalGroups);
  assemble(root, result);
  return {status: 'verified', steps};
}
