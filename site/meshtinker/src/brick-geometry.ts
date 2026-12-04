import { BufferGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial,
  ShapeUtils, Vector2, type Material } from 'three';
import { brickHeight, brickPitch, defaultBrickSettings, studHeight, studRadius,
  type Brick, type BrickLayout, type BrickShape } from './brickify';
import { indexedGeometry } from './mesh';
import { planBrickAssembly } from './brick-connections';

export function brickGeometry(width: number, depth: number, detailedUnderside = false, slope?: BrickShape): BufferGeometry {
  if (detailedUnderside && width < depth) return brickGeometry(depth, width, true).rotateY(Math.PI / 2);
  const positions: number[] = [], indices: number[] = [];
  const roundStrips: { start: number; end: number; x: number; z: number; slope: number; inward: boolean }[] = [];
  const halfWidth = (width * brickPitch - .2) / 2, halfDepth = (depth * brickPitch - .2) / 2;
  const bevel = .22;
  const twoByFour = Math.max(width, depth) === 4 && Math.min(width, depth) === 2;
  // The measured 3001 has a 1 mm roof. The smaller LDraw brick references use 4 LDU.
  const recessDepth = brickHeight - (twoByFour ? 1 : 1.6);

  function rectangle(x: number, z: number) {
    return [[-x + bevel, -z], [x - bevel, -z], [x, -z + bevel], [x, z - bevel],
      [x - bevel, z], [-x + bevel, z], [-x, z - bevel], [-x, -z + bevel]].map(p => new Vector2(...p));
  }

  function circle(x: number, z: number, radius: number) {
    return Array.from({ length: 16 }, (_, i) => {
      const angle = 2 * Math.PI * i / 16;
      return new Vector2(x + radius * Math.cos(angle), z + radius * Math.sin(angle));
    });
  }

  function ring(outline: Vector2[], height: number | ((z: number) => number)) {
    const start = positions.length / 3;
    for (const { x, y: z } of outline) positions.push(x, typeof height === 'number' ? height : height(z), z);
    return { start, outline };
  }
  type Ring = ReturnType<typeof ring>;

  function sides(bottom: Ring, top: Ring, inward = false) {
    const size = bottom.outline.length;
    for (let i = 0; i < size; i++) {
      const next = (i + 1) % size;
      const a = bottom.start + i, b = bottom.start + next, c = top.start + next, d = top.start + i;
      if (inward) indices.push(a, b, d, b, c, d);
      else indices.push(a, d, b, b, d, c);
    }
  }

  function roundSides(bottom: Ring, top: Ring, x: number, z: number, inward = false, slope = 0) {
    const start = indices.length;
    sides(bottom, top, inward);
    roundStrips.push({ start, end: indices.length, x, z, slope, inward });
  }

  function face(outside: Ring, holes: Ring[], upward: boolean, perimeter?: number[], sweepAlongZ = false) {
    const loops = [outside, ...holes];
    const vertices = loops.flatMap(({ start, outline }) => outline.map((_, i) => start + i));
    if (perimeter) vertices.splice(0, outside.outline.length, ...perimeter);
    // On the inclined panel, sweep across the stud row so the triangulator
    // does not join the two holes along their collinear chords.
    const [outline, ...openings] = loops.map(loop => sweepAlongZ ? loop.outline.map(p => new Vector2(p.y, -p.x)) : loop.outline);
    for (const polygon of ShapeUtils.triangulateShape(outline, openings)) {
      const [a, b, c] = polygon.map(index => vertices[index]);
      const crossY = (positions[b * 3 + 2] - positions[a * 3 + 2]) * (positions[c * 3] - positions[a * 3]) -
        (positions[b * 3] - positions[a * 3]) * (positions[c * 3 + 2] - positions[a * 3 + 2]);
      if ((crossY > 0) === upward) indices.push(a, b, c);
      else indices.push(a, c, b);
    }
  }

  // Tube and peg footprints become holes in the cavity ceiling so each
  // support shares a boundary with the brick and exports as a single solid.
  function support(x: number, z: number, radius: number, boreRadius = 0) {
    const outline = circle(x, z, radius);
    const base = ring(outline, 0), joint = ring(outline, recessDepth);
    roundSides(base, joint, x, z);
    face(base, boreRadius ? [bore(x, z, boreRadius)] : [], false);
    return joint;
  }

  function bore(x: number, z: number, radius: number) {
    const outline = circle(x, z, radius);
    const base = ring(outline, 0), roof = ring(outline, recessDepth);
    roundSides(base, roof, x, z, true);
    face(roof, [], false);
    return base;
  }

  // The measured 2 × 4 has grip ribs along its walls, a center brace,
  // and blind recesses under the studs. See Bartneck's 3001 drawing.
  // https://www.bartneck.de/wp-content/uploads/2019/04/lego-2x4-brick-dimensions-measurements-3001.pdf
  function measuredCavity(bottom: Ring) {
    const wall = 1.2, ribHalf = .4, ribBottom = recessDepth - 6.3;
    const tubeRadius = 6.51 / 2;
    const innerZ = halfDepth - wall;
    const nearLeft = new Vector2(-ribHalf, -innerZ), nearRight = new Vector2(ribHalf, -innerZ);
    const farLeft = new Vector2(-ribHalf, innerZ), farRight = new Vector2(ribHalf, innerZ);
    const corners = rectangle(halfWidth - wall, innerZ);
    const inside: Vector2[] = [];

    for (let side = 0; side < corners.length; side++) {
      const start = corners[side];
      inside.push(start);
      if (side % 2 !== 0) continue;
      const end = corners[side + 1];
      const direction = end.clone().sub(start).normalize();
      const inward = new Vector2(-direction.y, direction.x).multiplyScalar(.2);
      const midpoint = start.clone().lerp(end, .5);
      const count = side % 4 === 0 ? width : depth;
      const cuts: Vector2[][] = [];
      for (let i = 0; i < count; i++) {
        const center = midpoint.clone().addScaledVector(direction, (i + .5 - count / 2) * brickPitch);
        const a = center.clone().addScaledVector(direction, -.3);
        const b = center.clone().addScaledVector(direction, .3);
        cuts.push([a, a.clone().add(inward), b.clone().add(inward), b]);
      }
      if (side === 0) cuts.push([nearLeft, nearRight]);
      if (side === 4) cuts.push([farRight, farLeft]);
      cuts.sort(([a], [b]) => a.dot(direction) - b.dot(direction));
      for (const cut of cuts) inside.push(...cut);
    }

    const mouth = ring(inside, 0), wallAtBrace = ring(inside, ribBottom);
    face(bottom, [mouth], false);
    sides(mouth, wallAtBrace, true);

    const theta = Math.acos(ribHalf / tubeRadius);
    const z = Math.sqrt(tubeRadius * tubeRadius - ribHalf * ribHalf);
    const nearTubeRight = new Vector2(ribHalf, -z), farTubeRight = new Vector2(ribHalf, z);
    const nearTubeLeft = new Vector2(-ribHalf, -z), farTubeLeft = new Vector2(-ribHalf, z);
    function arc(start: Vector2, end: Vector2, angle: number, endAngle: number, steps: number) {
      const points = [start];
      for (let i = 1; i < steps; i++) {
        const t = angle + (endAngle - angle) * i / steps;
        points.push(new Vector2(tubeRadius * Math.cos(t), tubeRadius * Math.sin(t)));
      }
      return [...points, end];
    }
    const rightArc = arc(nearTubeRight, farTubeRight, -theta, theta, 8);
    const farArc = arc(farTubeRight, farTubeLeft, theta, Math.PI - theta, 2);
    const leftArc = arc(farTubeLeft, nearTubeLeft, Math.PI - theta, Math.PI + theta, 8);
    const nearArc = arc(nearTubeLeft, nearTubeRight, Math.PI + theta, 2 * Math.PI - theta, 2);
    const tube = [rightArc, farArc, leftArc, nearArc].flatMap(points => points.slice(0, -1));
    const outerBase = ring(tube, 0), outerAtBrace = ring(tube, ribBottom);
    roundSides(outerBase, outerAtBrace, 0, 0);
    face(outerBase, [bore(0, 0, studRadius)], false);

    face(ring([farLeft, farRight, ...farArc], ribBottom), [], false);
    face(ring([nearRight, nearLeft, ...nearArc], ribBottom), [], false);

    function chamber(from: Vector2, to: Vector2, tubeArc: Vector2[], side: number) {
      const start = inside.indexOf(from), end = inside.indexOf(to);
      const wallPath = end >= start ? inside.slice(start, end + 1) : [...inside.slice(start), ...inside.slice(0, end + 1)];
      const outline = [...wallPath, ...tubeArc.slice().reverse()];
      const floor = ring(outline, ribBottom), roof = ring(outline, recessDepth);
      // Only the circular portion of this chamber wall uses radial normals.
      const arcStart = indices.length + wallPath.length * 6;
      sides(floor, roof, true);
      roundStrips.push({ start: arcStart, end: arcStart + (tubeArc.length - 1) * 6, x: 0, z: 0, slope: 0, inward: false });

      const holes = [support(side * brickPitch, 0, tubeRadius, studRadius)];
      for (const x of [side * brickPitch / 2, side * brickPitch * 1.5]) for (const z of [-brickPitch / 2, brickPitch / 2]) {
        const loop = circle(x, z, 1.3);
        const opening = ring(loop, recessDepth), end = ring(loop, recessDepth + 1.7);
        roundSides(opening, end, x, z, true);
        face(end, [], false);
        holes.push(opening);
      }
      face(roof, holes, false);
    }
    chamber(nearRight, farRight, rightArc, 1);
    chamber(farLeft, nearLeft, leftArc, -1);
  }

  function rectangularBody() {
    const outside = rectangle(halfWidth, halfDepth), inset = rectangle(halfWidth - bevel, halfDepth - bevel);
    const bottom = ring(inset, 0);
    const lowerBevel = ring(outside, bevel);
    const upperBevel = ring(outside, brickHeight - bevel);
    const top = ring(inset, brickHeight);
    sides(bottom, lowerBevel);
    sides(lowerBevel, upperBevel);
    sides(upperBevel, top);

    if (detailedUnderside && twoByFour) measuredCavity(bottom);
    else {
      const wall = detailedUnderside ? 1.5 : .9;
      const inside = rectangle(halfWidth - wall, halfDepth - wall);
      const mouth = ring(inside, 0), ceiling = ring(inside, recessDepth);
      sides(mouth, ceiling, true);
      face(bottom, [mouth], false);
      const supports: Ring[] = [];
      if (detailedUnderside) {
        for (let x = 1; x < width; x++) {
          const center = (x - width / 2) * brickPitch;
          supports.push(depth === 1 ? support(center, 0, 1.6) : support(center, 0, 3.2, studRadius));
        }
      }
      face(ceiling, supports, false);
    }
    face(top, studs(depth), true);
  }

  function studs(rows: number) {
    const feet: Ring[] = [];
    const studBevel = .15;
    for (let z = 0; z < rows; z++) for (let x = 0; x < width; x++) {
      const centerX = (x + .5 - width / 2) * brickPitch;
      const centerZ = (z + .5 - depth / 2) * brickPitch;
      const base = ring(circle(centerX, centerZ, studRadius), brickHeight);
      const shoulder = ring(base.outline, brickHeight + studHeight - studBevel);
      const crown = ring(circle(centerX, centerZ, studRadius - studBevel), brickHeight + studHeight);
      roundSides(base, shoulder, centerX, centerZ);
      roundSides(shoulder, crown, centerX, centerZ, false, 1);
      face(crown, [], true);
      feet.push(base);
    }
    return feet;
  }

  // A vertical, stud-sized pocket intersects the inclined face in a circular
  // segment, as on the underside of LEGO part 3747b.
  function studClearance(x: number, z: number, rise: number) {
    const radius = studRadius + .1;
    const height = studHeight + .9;
    const edge = height / rise;
    const angle = Math.acos((z - edge) / radius);
    const segments = 12;
    const outline = Array.from({ length: segments + 1 }, (_, i) => {
      const theta = -angle + (2 * angle * i) / segments;
      const depth = i === 0 || i === segments ? edge : z - radius * Math.cos(theta);
      return new Vector2(x + radius * Math.sin(theta), depth);
    });
    const opening = ring(outline, z => z * rise), ceiling = ring(outline, height);
    const start = indices.length;
    for (let i = 0; i < segments; i++) {
      const a = opening.start + i, b = a + 1, d = ceiling.start + i, c = d + 1;
      // The ceiling and opening meet along the chord and at both arc ends.
      if (i > 0) indices.push(a, b, d);
      if (i + 1 < segments) indices.push(b, c, d);
    }
    roundStrips.push({ start, end: indices.length, x, z, slope: 0, inward: true });
    face(ceiling, [], false);
    return opening;
  }

  function slopedBody(shape: BrickShape) {
    const upright = shape === 'slope';
    const tip = brickHeight - brickPitch;
    // The full-height column is at negative Z for both profiles. The flat
    // top and bottom edges carry only the connections exposed on that side.
    const profile = (upright ? [[-halfDepth, 0], [halfDepth, 0], [halfDepth, tip], [0, brickHeight], [-halfDepth, brickHeight]] :
      [[-halfDepth, 0], [0, 0], [halfDepth, brickHeight - tip], [halfDepth, brickHeight], [-halfDepth, brickHeight]])
      .map(([z, y]) => new Vector2(z, y));
    const start = positions.length / 3;
    for (const x of [-halfWidth, halfWidth]) for (const { x: z, y } of profile) positions.push(x, y, z);
    for (const [a, b, c] of ShapeUtils.triangulateShape(profile, [])) {
      indices.push(start + a, start + b, start + c, start + a + 5, start + c + 5, start + b + 5);
    }
    for (let i = 0; i < 5; i++) {
      const next = (i + 1) % 5;
      if (i === 0 || i === 3 || (!upright && i === 1)) continue;
      indices.push(start + i, start + i + 5, start + next, start + i + 5, start + next + 5, start + next);
    }
    // Join the triangulated panels to the same perimeter vertices as the prism.
    function panel(i: number, j: number, holes: Ring[], upward: boolean, sweepAlongZ = false) {
      const outline = [new Vector2(-halfWidth, profile[i].x), new Vector2(halfWidth, profile[i].x),
        new Vector2(halfWidth, profile[j].x), new Vector2(-halfWidth, profile[j].x)];
      const corners = [start + i, start + i + 5, start + j + 5, start + j];
      face({ outline, start: 0 }, holes, upward, corners, sweepAlongZ);
    }
    const inset = 1.2;
    const end = upright ? halfDepth - inset : -inset;
    const opening = [new Vector2(-halfWidth + inset, -halfDepth + inset), new Vector2(halfWidth - inset, -halfDepth + inset),
      new Vector2(halfWidth - inset, end), new Vector2(-halfWidth + inset, end)];
    const mouth = ring(opening, 0), ceiling = ring(opening, upright ? 2.2 : recessDepth);
    sides(mouth, ceiling, true);
    face(ceiling, [], false);
    panel(0, 1, [mouth], false);
    if (!upright) {
      const halfPitch = brickPitch / 2;
      const rise = (brickHeight - tip) / halfDepth;
      panel(1, 2, [-halfPitch, halfPitch].map(x => studClearance(x, halfPitch, rise)), false, true);
    }
    panel(3, 4, studs(upright ? 1 : 2), true);
  }

  if (slope) slopedBody(slope);
  else rectangularBody();

  const indexed = indexedGeometry({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) });
  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  // Give each planar face its own normals. Only the circular strips need
  // smooth radial normals, with the rim tilted to follow its 45° bevel.
  geometry.computeVertexNormals();
  const vertices = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
  for (const { start, end, x, z, slope, inward } of roundStrips) {
    const horizontal = (inward ? -1 : 1) / Math.hypot(1, slope);
    for (let corner = start; corner < end; corner++) {
      const dx = vertices.getX(corner) - x, dz = vertices.getZ(corner) - z;
      const scale = horizontal / Math.hypot(dx, dz);
      normals.setXYZ(corner, dx * scale, slope * horizontal, dz * scale);
    }
  }
  return geometry;
}

export function brickObjects(layout: BrickLayout, instanced: boolean) {
  const group = new Group();
  group.name = 'Brickify';
  const geometry = new Map<string, BufferGeometry>();
  const materials = new Map<number, MeshPhysicalMaterial>();
  const batches: { mesh: InstancedMesh; steps: number[] }[] = [];
  const { size, bricks } = layout;
  const detailedUnderside = layout.settings.detailedUnderside ?? defaultBrickSettings.detailedUnderside;
  const placement = (brick: Brick) => [
    (brick.x + (brick.width - size[0]) / 2) * brickPitch,
    (brick.y - size[1] / 2) * brickHeight,
    (brick.z + (brick.depth - size[2]) / 2) * brickPitch,
  ] as const;
  const footprint = (brick: Brick) => `${brick.width} × ${brick.depth}${brick.shape ? ' ' + brick.shape : ''}`;
  function surface(brick: Brick) {
    const key = footprint(brick);
    let shape = geometry.get(key);
    if (!shape) {
      shape = brickGeometry(brick.width, brick.depth, detailedUnderside, brick.shape);
      geometry.set(key, shape);
    }
    return shape;
  }
  function plastic(color: number) {
    let material = materials.get(color);
    if (!material) {
      material = new MeshPhysicalMaterial({ name: `Plastic #${color.toString(16).padStart(6, '0')}`,
        color, roughness: .27, clearcoat: .35, clearcoatRoughness: .21 });
      materials.set(color, material);
    }
    return material;
  }
  if (instanced) {
    const assembly = layout.assembly ?? planBrickAssembly(layout);
    const ranks = new Int32Array(bricks.length).fill(assembly.steps.length + 1);
    assembly.steps.forEach(({ piece }, i) => { ranks[piece] = i + 1; });
    const parts = new Map<string, { brick: Brick; step: number }[]>();
    bricks.forEach((brick, i) => {
      const key = footprint(brick), group = parts.get(key);
      const item = { brick, step: ranks[i] };
      if (group) group.push(item);
      else parts.set(key, [item]);
    });
    const transform = new Matrix4(), color = new Color();
    for (const batch of parts.values()) {
      batch.sort((a, b) => a.step - b.step);
      const mesh = new InstancedMesh(surface(batch[0].brick), plastic(0xffffff), batch.length);
      batch.forEach(({ brick }, i) => {
        mesh.setMatrixAt(i, transform.makeRotationY((brick.turn ?? 0) * Math.PI / 2).setPosition(...placement(brick)));
        mesh.setColorAt(i, color.setHex(brick.color));
      });
      batches.push({ mesh, steps: batch.map(item => item.step) });
      group.add(mesh);
    }
  } else {
    bricks.forEach(brick => {
      const mesh = new Mesh(surface(brick), plastic(brick.color));
      mesh.name = footprint(brick);
      mesh.position.set(...placement(brick));
      mesh.rotation.y = (brick.turn ?? 0) * Math.PI / 2;
      group.add(mesh);
    });
  }

  return {
    group,
    setAssemblyStep(step?: number) {
      for (const { mesh, steps } of batches) {
        const hidden = step === undefined ? -1 : steps.findIndex(rank => rank > step);
        mesh.count = hidden === -1 ? steps.length : hidden;
      }
    },
    setWireframe(enabled: boolean, wire: Material) {
      group.children.forEach(child => {
        if (child instanceof InstancedMesh) child.material = enabled ? wire : plastic(0xffffff);
      });
    },
    dispose() {
      group.children.forEach(child => { if (child instanceof InstancedMesh) child.dispose(); });
      geometry.forEach(shape => shape.dispose());
      materials.forEach(material => material.dispose());
    },
  };
}
