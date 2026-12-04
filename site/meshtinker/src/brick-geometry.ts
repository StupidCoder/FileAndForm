import { BufferGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial,
  ShapeUtils, Vector2, type Material } from 'three';
import { brickHeight, brickPitch, studHeight, studRadius, type Brick, type BrickLayout } from './brickify';
import { indexedGeometry } from './mesh';

export function brickGeometry(width: number, depth: number) {
  const positions: number[] = [], indices: number[] = [];
  const studStrips: { start: number; end: number; x: number; z: number; slope: number }[] = [];
  const halfWidth = (width * brickPitch - .2) / 2, halfDepth = (depth * brickPitch - .2) / 2;
  const bevel = .22;

  function rectangle(x: number, z: number) {
    return [[-x + bevel, -z], [x - bevel, -z], [x, -z + bevel], [x, z - bevel],
      [x - bevel, z], [-x + bevel, z], [-x, z - bevel], [-x, -z + bevel]].map(p => new Vector2(...p));
  }

  function ring(outline: Vector2[], y: number) {
    const start = positions.length / 3;
    for (const { x, y: z } of outline) positions.push(x, y, z);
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

  function face(outside: Ring, holes: Ring[], upward: boolean) {
    const loops = [outside, ...holes];
    const vertices = loops.flatMap(({ start, outline }) => outline.map((_, i) => start + i));
    for (const polygon of ShapeUtils.triangulateShape(outside.outline, holes.map(hole => hole.outline))) {
      const [a, b, c] = polygon.map(index => vertices[index]);
      const crossY = (positions[b * 3 + 2] - positions[a * 3 + 2]) * (positions[c * 3] - positions[a * 3]) -
        (positions[b * 3] - positions[a * 3]) * (positions[c * 3 + 2] - positions[a * 3 + 2]);
      if ((crossY > 0) === upward) indices.push(a, b, c);
      else indices.push(a, c, b);
    }
  }

  const outside = rectangle(halfWidth, halfDepth), inset = rectangle(halfWidth - bevel, halfDepth - bevel);
  const bottom = ring(inset, 0);
  const lowerBevel = ring(outside, bevel);
  const upperBevel = ring(outside, brickHeight - bevel);
  const top = ring(inset, brickHeight);
  sides(bottom, lowerBevel);
  sides(lowerBevel, upperBevel);
  sides(upperBevel, top);

  // The recess clears studs on the row below and leaves a closed brick surface.
  const inside = rectangle(halfWidth - .9, halfDepth - .9);
  const mouth = ring(inside, 0), ceiling = ring(inside, studHeight + .35);
  sides(mouth, ceiling, true);
  face(bottom, [mouth], false);
  face(ceiling, [], false);

  const feet: Ring[] = [];
  const studBevel = .15;
  for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
    const centerX = (x + .5 - width / 2) * brickPitch;
    const centerZ = (z + .5 - depth / 2) * brickPitch;
    function circle(radius: number) {
      return Array.from({ length: 16 }, (_, i) => {
        const angle = 2 * Math.PI * i / 16;
        return new Vector2(centerX + radius * Math.cos(angle), centerZ + radius * Math.sin(angle));
      });
    }
    const base = ring(circle(studRadius), brickHeight);
    const shoulder = ring(base.outline, brickHeight + studHeight - studBevel);
    const crown = ring(circle(studRadius - studBevel), brickHeight + studHeight);
    const wallStart = indices.length;
    sides(base, shoulder);
    const bevelStart = indices.length;
    sides(shoulder, crown);
    studStrips.push({ start: wallStart, end: bevelStart, x: centerX, z: centerZ, slope: 0 },
      { start: bevelStart, end: indices.length, x: centerX, z: centerZ, slope: 1 });
    face(crown, [], true);
    feet.push(base);
  }
  face(top, feet, true);

  const indexed = indexedGeometry({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) });
  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  // Give each planar face its own normals. Only the circular strips need
  // smooth radial normals, with the rim tilted to follow its 45° bevel.
  geometry.computeVertexNormals();
  const vertices = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
  for (const { start, end, x, z, slope } of studStrips) {
    const horizontal = 1 / Math.hypot(1, slope);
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
  const parts = new Map<string, Brick[]>();
  const { size, bricks } = layout;
  const placement = (brick: Brick) => [
    (brick.x + (brick.width - size[0]) / 2) * brickPitch,
    (brick.y - size[1] / 2) * brickHeight,
    (brick.z + (brick.depth - size[2]) / 2) * brickPitch,
  ] as const;
  const footprint = (brick: Brick) => `${brick.width} × ${brick.depth}`;
  function surface(brick: Brick) {
    const key = footprint(brick);
    let shape = geometry.get(key);
    if (!shape) {
      shape = brickGeometry(brick.width, brick.depth);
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
    for (const brick of bricks) {
      const key = footprint(brick), group = parts.get(key);
      if (group) group.push(brick);
      else parts.set(key, [brick]);
    }
    const transform = new Matrix4(), color = new Color();
    for (const batch of parts.values()) {
      const mesh = new InstancedMesh(surface(batch[0]), plastic(0xffffff), batch.length);
      batch.forEach((brick, i) => {
        mesh.setMatrixAt(i, transform.makeTranslation(...placement(brick)));
        mesh.setColorAt(i, color.setHex(brick.color));
      });
      group.add(mesh);
    }
  } else {
    bricks.forEach(brick => {
      const mesh = new Mesh(surface(brick), plastic(brick.color));
      mesh.name = footprint(brick);
      mesh.position.set(...placement(brick));
      group.add(mesh);
    });
  }

  return {
    group,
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
