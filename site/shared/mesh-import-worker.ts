import { Box3, BufferGeometry, Mesh } from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

export type MeshData = {
    positions: Float32Array;
    normals?: Float32Array;
    colors?: Float32Array;
    bounds: [number, number, number, number, number, number];
};
export type MeshResponse = { meshes: MeshData[] } | { error: string };

function readSTL(buffer: ArrayBuffer) {
    const header = new DataView(buffer);
    if (header.byteLength < 84) throw Error();
    const count = header.getUint32(80, true);
    const binary = 84 + count * 50 === header.byteLength;
    if (!binary && !new TextDecoder().decode(new Uint8Array(buffer, 0, 84)).startsWith('solid')) throw Error();
    return new STLLoader().parse(buffer);
}

function meshData(geometry: BufferGeometry, useNormals: boolean): MeshData | undefined {
    const positions = geometry.getAttribute('position')?.array;
    if (!(positions instanceof Float32Array) || positions.length === 0) return;
    if (positions.length % 9 !== 0 || !positions.every(Number.isFinite)) throw Error();
    const normals = useNormals ? geometry.getAttribute('normal')?.array : undefined;
    const colors = geometry.getAttribute('color')?.array;
    const { min, max } = new Box3().setFromArray(positions);
    return {
        positions,
        normals: normals instanceof Float32Array && normals.length === positions.length && normals.every(Number.isFinite) ? normals : undefined,
        colors: colors instanceof Float32Array && colors.length === positions.length && colors.every(Number.isFinite) ? colors : undefined,
        bounds: [min.x, min.y, min.z, max.x, max.y, max.z],
    };
}

self.onmessage = async (event: MessageEvent<{ file: File; format: 'obj' | 'stl' }>) => {
    const { file, format } = event.data;
    try {
        const meshes: MeshData[] = [];
        if (format === 'stl') {
            const mesh = meshData(readSTL(await file.arrayBuffer()), false);
            if (mesh) meshes.push(mesh);
        } else {
            const model = new OBJLoader().parse(await file.text());
            model.traverse(node => {
                if (!(node instanceof Mesh)) return;
                const mesh = meshData(node.geometry, true);
                if (mesh) meshes.push(mesh);
            });
        }
        const transfer = meshes.flatMap(({ positions, normals, colors }) => [
            positions.buffer, ...(normals ? [normals.buffer] : []), ...(colors ? [colors.buffer] : []),
        ]);
        self.postMessage({ meshes } satisfies MeshResponse, { transfer });
    } catch {
        self.postMessage({
            error: format === 'obj' ? 'Choose a valid OBJ mesh.' : 'Choose a valid STL mesh.',
        } satisfies MeshResponse);
    }
};
