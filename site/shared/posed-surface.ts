import { BufferAttribute, BufferGeometry, InstancedMesh, Mesh, Vector3, type Layers, type Material, type Object3D } from 'three';
import { posedNormals } from './posed-normals';

type SurfaceRange = { mesh: Mesh; start: number; count: number; material: Material };
export type SurfaceData = {
    attributes: Record<string, { array: Float32Array; itemSize: number }>;
    groups: BufferGeometry['groups'];
};

/** Match the visible triangle ranges Three draws, including material visibility and clipping by draw range. */
export function surfaceRanges(root: Object3D, layers: Layers) {
    const ranges: SurfaceRange[] = [];
    root.traverseVisible(node => {
        if (!(node instanceof Mesh) || node instanceof InstancedMesh || !node.layers.test(layers)) return;
        const geometry: BufferGeometry = node.geometry;
        const length = geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0;
        const { start, count } = geometry.drawRange;
        const groups = Array.isArray(node.material) ? geometry.groups : [{ start: 0, count: length, materialIndex: 0 }];
        for (const group of groups) {
            const material: Material | undefined = Array.isArray(node.material)
                ? node.material[group.materialIndex ?? 0] : node.material;
            if (!material?.visible) continue;
            const first = Math.max(start, group.start);
            const end = Math.min(start + count, group.start + group.count, length);
            const vertices = Math.floor((end - first) / 3) * 3;
            if (vertices > 0) ranges.push({ mesh: node, start: first, count: vertices, material });
        }
    });
    return ranges;
}

/** Bake the current world-space pose so adjacent primitives share the same smoothing controls at seams. */
export function bakeSurface(ranges: SurfaceRange[], count: number): SurfaceData {
    const attributes: SurfaceData['attributes'] = {
        position: { array: new Float32Array(count * 3), itemSize: 3 },
        normal: { array: new Float32Array(count * 3), itemSize: 3 },
    };
    for (const [name, size] of [['uv', 2], ['uv1', 2], ['uv2', 2], ['uv3', 2], ['color', 4]] as const) {
        if (ranges.some(({ mesh }) => mesh.geometry.hasAttribute(name)))
            attributes[name] = { array: new Float32Array(count * size).fill(name === 'color' ? 1 : 0), itemSize: size };
    }

    const groups: SurfaceData['groups'] = [];
    const normalsByMesh = new Map<Mesh, BufferAttribute | undefined>();
    const { position: positions, normal: normals, ...surfaceAttributes } = attributes;
    const point = new Vector3(), edgeA = new Vector3(), edgeB = new Vector3();
    let output = 0;
    ranges.forEach(({ mesh, material, start, count }, materialIndex) => {
        const flat = 'flatShading' in material && material.flatShading;
        if (!flat && !normalsByMesh.has(mesh)) normalsByMesh.set(mesh, posedNormals(mesh));
        const posed = flat ? undefined : normalsByMesh.get(mesh);
        const geometry: BufferGeometry = mesh.geometry;
        const mirrored = mesh.matrixWorld.determinant() < 0;
        const channels = Object.entries(surfaceAttributes).flatMap(([name, output]) => {
            const source = geometry.getAttribute(name);
            return source ? [{ source, output }] : [];
        });
        groups.push({ start: output, count, materialIndex });
        for (let i = 0; i < count; i++) {
            // Reverse the triangle when the world transform flips its handedness.
            const corner = i % 3;
            const element = start + (mirrored ? i + 2 - 2 * corner : i);
            const index = geometry.index?.getX(element) ?? element;
            mesh.getVertexPosition(index, point).applyMatrix4(mesh.matrixWorld).toArray(positions.array, output * 3);
            if (posed) point.fromBufferAttribute(posed, index).toArray(normals.array, output * 3);
            else if (corner === 2) {
                point.fromArray(positions.array, (output - 2) * 3);
                edgeA.fromArray(positions.array, (output - 1) * 3).sub(point);
                edgeB.fromArray(positions.array, output * 3).sub(point);
                edgeA.cross(edgeB).normalize();
                for (let j = output - 2; j <= output; j++) edgeA.toArray(normals.array, j * 3);
            }
            for (const { source, output: { array, itemSize } } of channels)
                for (let c = 0; c < Math.min(source.itemSize, itemSize); c++)
                    array[output * itemSize + c] = source.getComponent(index, c);
            output++;
        }
    });
    return { attributes, groups };
}

export function surfaceGeometry(data: SurfaceData) {
    const geometry = new BufferGeometry();
    for (const [name, { array, itemSize }] of Object.entries(data.attributes))
        geometry.setAttribute(name, new BufferAttribute(array, itemSize));
    geometry.groups = data.groups;
    return geometry;
}

export function surfaceTransfers(data: SurfaceData) {
    return Object.values(data.attributes).map(attribute => attribute.array.buffer);
}
