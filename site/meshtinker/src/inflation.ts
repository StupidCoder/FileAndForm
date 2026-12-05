import type { ReportWork } from './mesh-progress';
import { MathUtils, Vector3 } from 'three';
import { bounds, type MeshData } from './mesh';
import { refineCrossingFaces } from './refine-crossings';
import { inflationCollisions } from './inflation-collisions';

export type InflationSettings = { volume: number; stretch: number; stiffening: number; bend: number; rebuild: boolean; adaptive?: boolean; ground?: boolean };
export type InflationStep = { positions: Float32Array; volume: number; topology?: Pick<MeshData, 'indices' | 'appearance'> };
export const inflationVolumeRange = { min: 25, max: 500 };
export const defaultInflation: InflationSettings = { volume: 100, stretch: 45, stiffening: 60, bend: 30, rebuild: false, adaptive: false, ground: false };

type Edge = { a: number; b: number; c: number; d: number; restLength: number; restAngle: number; tension: number; bend: number };
type Shell = { vertices: number[]; faces: number[]; volume: number };

function surfaceTopology(positions: Float64Array, indices: Uint32Array) {
  const count = positions.length / 3;
  const neighbours = Array.from({ length: count }, (_, vertex) => new Set([vertex]));
  const edges = new Map<number, Edge>();
  const inverseMass = new Float64Array(count);
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const u = new Vector3(), v = new Vector3();
  let totalArea = 0;
  let lengthSum = 0;
  for (let start = 0; start < indices.length; start += 3) {
    a.fromArray(positions, indices[start] * 3);
    b.fromArray(positions, indices[start + 1] * 3);
    c.fromArray(positions, indices[start + 2] * 3);
    const area = u.subVectors(b, a).cross(v.subVectors(c, a)).length() / 2;
    totalArea += area;
    for (let j = 0; j < 3; j++) {
      const first = indices[start + j], second = indices[start + (j + 1) % 3], third = indices[start + (j + 2) % 3];
      inverseMass[first] += area / 3;
      neighbours[first].add(second);
      neighbours[second].add(first);
      const key = Math.min(first, second) * count + Math.max(first, second);
      const edge = edges.get(key);
      if (edge) edge.d = third;
      else {
        const restLength = u.fromArray(positions, first * 3).distanceTo(v.fromArray(positions, second * 3));
        lengthSum += restLength;
        edges.set(key, { a: first * 3, b: second * 3, c: third * 3, d: -1, restLength, restAngle: 0, tension: 0, bend: 0 });
      }
    }
  }

  const shellAt = new Int32Array(count).fill(-1);
  const shells: Shell[] = [];
  for (let seed = 0; seed < count; seed++) {
    if (shellAt[seed] >= 0 || !inverseMass[seed]) continue;
    const id = shells.length, vertices = [seed];
    shellAt[seed] = id;
    for (let i = 0; i < vertices.length; i++) {
      for (const other of neighbours[vertices[i]]) {
        if (shellAt[other] >= 0) continue;
        shellAt[other] = id;
        vertices.push(other);
      }
    }
    shells.push({ vertices, faces: [], volume: 0 });
  }
  for (let face = 0; face < indices.length; face += 3) shells[shellAt[indices[face]]].faces.push(face);
  // Pressure force scales with the surface area around a vertex. Give coarse panels
  // their true inverse mass so they accelerate evenly with finer panels. Limit the
  // response of tiny slivers to keep contact stable on repaired meshes.
  const pressureMass = inverseMass.map(area => area > 0 ? Math.min(6, totalArea / count / area) : 0);
  for (let i = 0; i < count; i++) inverseMass[i] = pressureMass[i] ? Math.max(.15, pressureMass[i]) : 0;
  for (const edge of edges.values()) edge.d *= 3;
  return { edges: [...edges.values()], pressureMass, inverseMass, neighbours, shells, meanEdge: lengthSum / edges.size };
}

// The signed dihedral gradient rotates the two faces around their common
// edge. It can round a fold without trying to fix the opposite corners at a
// fixed distance, which would also resist stretching those faces.
function hingeSolver(positions: Float64Array, mass: Float64Array) {
  const origin = new Vector3(), edge = new Vector3(), sideA = new Vector3(), sideB = new Vector3();
  const normalA = new Vector3(), normalB = new Vector3(), cross = new Vector3();
  const gradients = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  function hingeAngle(h: Edge) {
    origin.fromArray(positions, h.a);
    edge.fromArray(positions, h.b).sub(origin);
    sideA.fromArray(positions, h.c).sub(origin);
    sideB.fromArray(positions, h.d).sub(origin);
    normalA.crossVectors(edge, sideA);
    normalB.crossVectors(sideB, edge);
    return Math.atan2(cross.crossVectors(normalA, normalB).dot(edge) / edge.length(), normalA.dot(normalB));
  }
  return {
    angle: hingeAngle,
    project(h: Edge, compliance: number, relaxation: number) {
      const angle = hingeAngle(h);
      const edgeLength = edge.length(), lengthSquared = edgeLength * edgeLength;
      const squareA = normalA.lengthSq(), squareB = normalB.lengthSq();
      if (squareA < 1e-16 || squareB < 1e-16 || lengthSquared < 1e-12) return;
      gradients[2].copy(normalA).multiplyScalar(-edgeLength / squareA);
      gradients[3].copy(normalB).multiplyScalar(-edgeLength / squareB);
      gradients[1].copy(gradients[2]).multiplyScalar(-sideA.dot(edge) / lengthSquared)
        .addScaledVector(gradients[3], -sideB.dot(edge) / lengthSquared);
      gradients[0].copy(gradients[1]).add(gradients[2]).add(gradients[3]).negate();
      const p = [h.a, h.b, h.c, h.d];
      let weight = compliance;
      for (let i = 0; i < 4; i++) weight += mass[p[i] / 3] * gradients[i].lengthSq();
      const difference = MathUtils.euclideanModulo(angle - h.restAngle + Math.PI, 2 * Math.PI) - Math.PI;
      const impulse = (-difference - compliance * h.bend) / weight * relaxation;
      h.bend += impulse;
      for (let i = 0; i < 4; i++) {
        const at = p[i], amount = mass[at / 3] * impulse;
        positions[at] += gradients[i].x * amount;
        positions[at + 1] += gradients[i].y * amount;
        positions[at + 2] += gradients[i].z * amount;
      }
    },
  };
}

const stiffeningOnset = 1.35;

function strainStiffness(excessSquared: number, strength: number) {
  return 1 + strength * Math.min(511, 32 * excessSquared * (1 + excessSquared));
}

function stretchEdge(positions: Float64Array, mass: Float64Array, edge: Edge, compliance: number, relaxation: number,
    stiffening: number, strain?: Float64Array) {
  const { a, b, restLength } = edge;
  const x = positions[a] - positions[b], y = positions[a + 1] - positions[b + 1], z = positions[a + 2] - positions[b + 2];
  const length = Math.sqrt(x * x + y * y + z * z);
  if (length < 1e-10) return;
  if (strain && restLength > 0) {
    const excess = Math.max(0, length - stiffeningOnset * restLength);
    const squared = excess * excess;
    strain[a / 3] += squared;
    strain[b / 3] += squared;
    compliance /= Math.sqrt(strainStiffness(squared / (restLength * restLength), stiffening));
  }
  const firstMass = mass[a / 3], secondMass = mass[b / 3];
  const impulse = (restLength - length - compliance * edge.tension) / (firstMass + secondMass + compliance) * relaxation;
  edge.tension += impulse;
  const fa = impulse * firstMass / length, fb = impulse * secondMass / length;
  positions[a] += x * fa; positions[a + 1] += y * fa; positions[a + 2] += z * fa;
  positions[b] -= x * fb; positions[b + 1] -= y * fb; positions[b + 2] -= z * fb;
}

function volumeSolver(positions: Float64Array, indices: Uint32Array, mass: Float64Array) {
  const gradient = new Float64Array(positions.length);
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const origin = new Vector3(), cross = new Vector3();

  function accumulate(at: number) {
    gradient[at] += cross.x;
    gradient[at + 1] += cross.y;
    gradient[at + 2] += cross.z;
  }

  function volume(shell: Shell, differentiate: boolean) {
    let volumeSix = 0;
    origin.fromArray(positions, shell.vertices[0] * 3);
    if (differentiate) {
      for (const vertex of shell.vertices) gradient.fill(0, vertex * 3, vertex * 3 + 3);
    }
    for (const face of shell.faces) {
      const i = indices[face] * 3, j = indices[face + 1] * 3, k = indices[face + 2] * 3;
      a.fromArray(positions, i).sub(origin);
      b.fromArray(positions, j).sub(origin);
      c.fromArray(positions, k).sub(origin);
      volumeSix += a.dot(cross.crossVectors(b, c));
      if (differentiate) {
        // We solve for six times the volume. Its gradient at a vertex of
        // a closed surface is the sum of incident oriented double areas.
        cross.crossVectors(b.sub(a), c.sub(a));
        accumulate(i); accumulate(j); accumulate(k);
      }
    }
    return volumeSix;
  }

  return {
    volume: (shell: Shell) => volume(shell, false),
    project(shell: Shell, factor: number) {
      const diff = shell.volume * factor - volume(shell, true);
      let weight = 0;
      for (const vertex of shell.vertices) {
        const i = vertex * 3;
        weight += mass[vertex] * (gradient[i] ** 2 + gradient[i + 1] ** 2 + gradient[i + 2] ** 2);
      }
      if (weight <= 1e-16) return;
      const impulse = diff / weight;
      for (const vertex of shell.vertices) {
        const i = vertex * 3, step = mass[vertex] * impulse;
        positions[i] += step * gradient[i];
        positions[i + 1] += step * gradient[i + 1];
        positions[i + 2] += step * gradient[i + 2];
      }
    },
  };
}

function pressureState(mesh: MeshData, center: number[], span: number, stiffening: number,
    initialMeanEdge?: number, deformed?: Float64Array) {
  const positions = Float64Array.from(mesh.positions, (point, i) => (point - center[i % 3]) / span);
  const topology = surfaceTopology(positions, mesh.indices);
  const { edges, inverseMass, pressureMass, neighbours, shells } = topology;
  const meanEdge = initialMeanEdge ?? topology.meanEdge;
  // Express the constraint solve in average-edge units. That keeps the
  // material controls usable after subdividing or changing the model size.
  positions.forEach((value, i) => { positions[i] = value / meanEdge; });
  const rest = positions.slice();
  const hinge = hingeSolver(positions, inverseMass);
  for (const edge of edges) {
    edge.restLength /= meanEdge;
    edge.restAngle = hinge.angle(edge);
  }
  const strain = stiffening ? new Float64Array(inverseMass.length) : undefined;
  const restLengthSquared = strain?.slice();
  const volumeMass = strain ? pressureMass.slice() : pressureMass;
  if (restLengthSquared) {
    for (const { a, b, restLength } of edges) {
      restLengthSquared[a / 3] += restLength * restLength;
      restLengthSquared[b / 3] += restLength * restLength;
    }
  }
  const volume = volumeSolver(positions, mesh.indices, volumeMass);
  for (const shell of shells) {
    shell.volume = volume.volume(shell);
    if (Math.abs(shell.volume) < 1e-8) throw Error('Inflate needs a mesh with nonzero volume.');
  }
  if (deformed) positions.set(deformed);
  const collision = inflationCollisions(positions, mesh.indices, neighbours);
  const previous = positions.slice();
  return { mesh, meanEdge, rest, positions, previous, edges, inverseMass, hinge, shells, strain,
    restLengthSquared, pressureMass, volumeMass, volume, collision };
}

// Retessellate in rest space and in the current pose with identical edge splits.
// Both incident faces share a midpoint, including across UV and material seams.
function refineStretched(state: ReturnType<typeof pressureState>, faceBudget: number) {
  const { mesh, positions, rest } = state;
  const count = mesh.indices.length / 3;
  const limit = Math.floor((faceBudget - count) / 6);
  if (limit < 1) return;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const doubleArea = (p: Float64Array, i: number) => {
    a.fromArray(p, 3 * mesh.indices[i]);
    b.fromArray(p, 3 * mesh.indices[i + 1]).sub(a);
    c.fromArray(p, 3 * mesh.indices[i + 2]).sub(a);
    return b.cross(c).length();
  };
  const growing: { face: number; area: number }[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const area = doubleArea(positions, i);
    // Compare against the original average edge scale as well as local strain.
    if (area > 1.4 && area > 1.55 * doubleArea(rest, i)) growing.push({ face: i / 3, area });
  }
  if (!growing.length) return;
  if (growing.length > limit) {
    growing.sort((a, b) => b.area - a.area);
    growing.length = limit;
  }
  const extra: number[] = [];
  const refined = refineCrossingFaces(mesh, growing.map(({ face }) => face), (a, b) => {
    for (let axis = 0; axis < 3; axis++) extra.push((positions[3 * a + axis] + positions[3 * b + axis]) / 2);
  });
  const current = new Float64Array(refined.positions.length);
  current.set(positions);
  current.set(extra, positions.length);
  return { mesh: refined, current };
}

function fartherFromRest(from: number, to: number) {
  return (from > 100 && to >= from) || (from < 100 && to <= from);
}

export function canExtendInflation(from: InflationSettings, to: InflationSettings) {
  return fartherFromRest(from.volume, to.volume) &&
    from.stretch === to.stretch && from.bend === to.bend && from.stiffening === to.stiffening &&
    from.rebuild === to.rebuild && !!from.adaptive === !!to.adaptive && !!from.ground === !!to.ground;
}

export function createPressureSolver(mesh: MeshData, settings: InflationSettings) {
  const box = bounds(mesh), center = box.getCenter(new Vector3()).toArray();
  const span = box.getSize(new Vector3()).length();
  if (!span) throw Error('Inflate needs a mesh with nonzero volume.');
  const resistance = (value: number, fallback: number) => Number.isFinite(value) ? MathUtils.clamp(value, 0, 100) : fallback;
  const stretch = .12 * 10 ** (2.5 * (1 - resistance(settings.stretch, defaultInflation.stretch) / 100));
  const bend = .15 * 10 ** (3 * (1 - resistance(settings.bend, defaultInflation.bend) / 100));
  const stiffening = resistance(settings.stiffening, defaultInflation.stiffening) / 100;
  let state = pressureState(mesh, center, span, stiffening);
  const meanEdge = state.meanEdge;
  const floor = (box.min.y - center[1]) / span / meanEdge;
  function projectFloor() {
    if (!settings.ground) return false;
    let moved = false;
    for (let i = 1; i < state.positions.length; i += 3) {
      if (state.positions[i] >= floor) continue;
      state.positions[i] = floor;
      moved = true;
    }
    return moved;
  }
  function resolveContacts() {
    projectFloor();
    const { collision, previous, inverseMass } = state;
    if (!collision.resolveCrossings(previous, inverseMass)) return false;
    return !projectFloor() || !collision.intersects();
  }
  const original = state.shells.reduce((sum, shell) => sum + Math.abs(shell.volume), 0);
  const measureVolume = () => state.shells.reduce((sum, shell) => sum + Math.abs(state.volume.volume(shell)), 0) / original;
  const faces = mesh.indices.length / 3;
  const faceBudget = faces + Math.min(80000, Math.max(1536, faces * 3));
  let nextRefinement = 1.2;
  let topologyChanged = true;
  const increment = .05;
  const tolerance = .01;
  let reach = 1, actual = 1, step = increment;
  const snapshot = () => Float32Array.from(state.positions, (value, i) => {
    const world = value * meanEdge * span + center[i % 3];
    return settings.ground && i % 3 === 1 ? Math.max(box.min.y, world) : world;
  });
  let lastTarget = 100;
  function advance(target: number, onStep?: (step: InflationStep) => void, onWork?: ReportWork) {
    if (!Number.isFinite(target) || target < inflationVolumeRange.min || target > inflationVolumeRange.max)
      throw Error('Set the target volume between 25% and 500%.');
    const goal = target / 100;
    const direction = Math.sign(goal - 1);
    if (lastTarget !== 100 && !fartherFromRest(lastTarget, target))
      throw Error('The pressure solver can only continue in the same direction.');
    if (lastTarget === 100) {
      onWork?.({ label: 'Checking the starting surface' });
      if (state.collision.intersects()) throw Error('The starting mesh intersects itself. Try rebuilding the simulation mesh or repairing the model in Prepare.');
    }
    lastTarget = target;
    function emitStep() {
      if (!onStep) return;
      const topology = topologyChanged ? { indices: state.mesh.indices, appearance: state.mesh.appearance } : undefined;
      onStep({ positions: snapshot(), volume: actual * 100, topology });
      topologyChanged = false;
    }
    while (direction * (goal - reach) > 1e-7 && step >= increment / 32) {
      const { positions, previous, edges, inverseMass, hinge, shells, volume, collision, strain, restLengthSquared, volumeMass, pressureMass } = state;
      const next = reach + direction * Math.min(step, Math.abs(goal - reach));
      for (const edge of edges) { edge.tension = 0; edge.bend = 0; }
      // On a retry, reduce the elastic correction as well as the volume
      // increment so the same fold is not forced through itself again.
      const relaxation = step / increment;
      for (let iteration = 0; iteration < 8; iteration++) {
        onWork?.({ label: 'Solving pressure step', fraction: iteration / 9 });
        strain?.fill(0);
        for (const edge of edges) stretchEdge(positions, inverseMass, edge, stretch, relaxation, stiffening, strain);
        for (const edge of edges) hinge.project(edge, bend, relaxation);
        // Weight the volume correction by local tensile strain so it can
        // move the remaining, more flexible surface when one region hardens.
        // Rest-length weighting prevents tiny edges dominating nearby faces.
        if (strain && restLengthSquared) {
          for (let i = 0; i < strain.length; i++) {
            volumeMass[i] = pressureMass[i] / strainStiffness(strain[i] / (restLengthSquared[i] || 1), stiffening);
          }
        }
        for (const shell of shells) volume.project(shell, next);
        projectFloor();
        if (iteration === 3 || iteration === 7) {
          collision.separate(previous, inverseMass, .14);
          projectFloor();
        }
      }
      onWork?.({ label: 'Checking surface contact', fraction: 8 / 9 });
      const resolved = resolveContacts();
      const measured = resolved ? measureVolume() : NaN;
      // Contact corrections can change volume too. Retry if they send the
      // solve past its target or erase progress already made.
      if (!Number.isFinite(measured) || direction * (measured - next) > tolerance || direction * (measured - actual) < -tolerance) {
        positions.set(previous);
        step /= 2;
        continue;
      }
      previous.set(positions);
      reach = next;
      actual = measured;
      onWork?.({ label: 'Pressure step complete', fraction: 1 });
      if (settings.adaptive && reach >= nextRefinement && reach < goal - 1e-7) {
        nextRefinement = reach + .2;
        onWork?.({ label: 'Refining stretched faces' });
        const refined = refineStretched(state, faceBudget);
        if (refined) {
          const candidate = pressureState(refined.mesh, center, span, stiffening, meanEdge, refined.current);
          if (candidate.collision.intersects()) candidate.collision.dispose();
          else {
            state.collision.dispose();
            state = candidate;
            topologyChanged = true;
          }
        }
      }
      emitStep();
      step = Math.min(increment, step * 1.3);
    }
    // On fine meshes the last contact solve can leave the measured volume
    // short even after every requested pressure step succeeded. Settle that
    // residual in small, collision-checked increments.
    if (Math.abs(goal - reach) < 1e-7) {
      const { positions, previous, volume, shells } = state;
      let increment = .01;
      for (let pass = 0; pass < 24 && Math.abs(goal - actual) > .00005; pass++) {
        onWork?.({ label: 'Settling volume' });
        const target = actual + MathUtils.clamp(goal - actual, -increment, increment);
        for (const shell of shells) volume.project(shell, target);
        const measured = resolveContacts() ? measureVolume() : NaN;
        if (!Number.isFinite(measured) || Math.abs(goal - measured) >= Math.abs(goal - actual)) {
          positions.set(previous);
          increment *= .5;
          if (increment < .00005) break;
          continue;
        }
        actual = measured;
        previous.set(positions);
        emitStep();
      }
    }
    return { mesh: { ...state.mesh, positions: snapshot() }, volume: actual * 100, limited: Math.abs(goal - actual) > tolerance };
  }
  return { advance, dispose: () => state.collision.dispose() };
}
