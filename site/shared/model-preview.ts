import * as T from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { BitmapPixels } from './bitmap-pixels';
import type { MeshResponse } from './mesh-import-worker';
import { readOBJMaterials } from './obj-materials';

type PreviewModel = Pick<GLTF, 'scene' | 'scenes' | 'animations'> & { cachedBounds?: boolean; missingFiles?: string[] };

async function readGLB(file: File): Promise<GLTF> {
    if (file.size > 32 * 1024 * 1024) throw Error('Choose a GLB smaller than 32 MB.');
    const buffer = await file.arrayBuffer();
    const header = new DataView(buffer);
    if (header.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 ||
        header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== header.byteLength)
        throw Error('Choose a valid GLB 2.0 model.');
    const length = header.getUint32(12, true);
    if (header.getUint32(16, true) !== 0x4e4f534a || length > buffer.byteLength - 20)
        throw Error('This GLB has an invalid scene description.');
    const description = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length))) as {
        buffers?: { uri?: string }[]; images?: { uri?: string }[];
    };
    const resources = [...(description.buffers ?? []), ...(description.images ?? [])];
    if (resources.some(resource => resource.uri !== undefined && !/^data:/i.test(resource.uri)))
        throw Error('Embed all textures and buffers in the GLB.');
    const manager = new T.LoadingManager();
    manager.setURLModifier(url => {
        if (/^(blob:|data:)/i.test(url)) return url;
        throw Error('Embed all textures and buffers in the GLB.');
    });
    return new GLTFLoader(manager).parseAsync(buffer, '');
}

export async function readModel(file: File, files: File[], signal: AbortSignal): Promise<PreviewModel> {
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (extension === 'glb') return readGLB(file);
    if (extension !== 'obj' && extension !== 'stl') throw Error('Choose a GLB, STL or OBJ model.');
    if (file.size > 160 * 1024 * 1024) throw Error('Choose an STL or OBJ smaller than 160 MB.');

    signal.throwIfAborted();
    const worker = new Worker(new URL('./mesh-import-worker.ts', import.meta.url), { type: 'module' });
    let abort: (() => void) | undefined;
    const { meshes, libraries } = await new Promise<Exclude<MeshResponse, { error: string }>>((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({ data }: MessageEvent<MeshResponse>) => {
            if ('error' in data) reject(Error(data.error));
            else resolve(data);
        };
        worker.onerror = worker.onmessageerror = () => reject(Error('This model could not be opened.'));
        worker.postMessage({ file, format: extension, withMaterials: files.some(file => /\.mtl$/i.test(file.name)) });
    }).finally(() => {
        worker.terminate();
        if (abort) signal.removeEventListener('abort', abort);
    });

    const obj = extension === 'obj' ? await readOBJMaterials(libraries, files, signal) : undefined;
    const scene = new T.Group();
    const model: PreviewModel = { scene, scenes: [scene], animations: [], cachedBounds: true };
    try {
        for (const { positions, normals, colors, bounds, uv, surfaces } of meshes) {
            const geometry = new T.BufferGeometry();
            geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
            if (normals) geometry.setAttribute('normal', new T.BufferAttribute(normals, 3));
            if (colors) geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
            if (uv) geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
            geometry.boundingBox = new T.Box3(
                new T.Vector3(bounds[0], bounds[1], bounds[2]),
                new T.Vector3(bounds[3], bounds[4], bounds[5]),
            );
            const fallback = new T.MeshStandardMaterial({
                side: T.DoubleSide, flatShading: !normals, vertexColors: !!colors,
            });
            const materials = surfaces?.map(({ start, count, material, flatShading }, index) => {
                geometry.addGroup(start, count, index);
                return obj?.create(material, !!colors, flatShading || !normals, !!uv) ?? fallback;
            });
            scene.add(new T.Mesh(geometry, materials?.length ? materials : fallback));
        }
        model.missingFiles = await obj?.ready();
        return model;
    } catch (error) {
        disposeModel(model);
        throw error;
    }
}

export function disposeModel(model: PreviewModel) {
    const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>();
    const skeletons = new Set<T.Skeleton>(), textures = new Set<T.Texture>(), images = new Set<ImageBitmap>();
    for (const scene of model.scenes) scene.traverse(node => {
        if (node instanceof T.Mesh || node instanceof T.Line || node instanceof T.Points) {
            geometries.add(node.geometry);
            for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
        }
        if (node instanceof T.SkinnedMesh) skeletons.add(node.skeleton);
        if (node instanceof T.InstancedMesh) node.dispose();
    });
    geometries.forEach(geometry => geometry.dispose());
    skeletons.forEach(skeleton => skeleton.dispose());
    for (const material of materials) {
        for (const value of Object.values(material)) if (value instanceof T.Texture) textures.add(value);
        material.dispose();
    }
    for (const texture of textures) {
        if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) images.add(texture.image);
        texture.dispose();
    }
    images.forEach(image => image.close());
}

export function projectModel(model: PreviewModel, host: HTMLElement, onPixels: (pixels: BitmapPixels) => void,
    onPending: () => void, onError: (message: string) => void, viewDirection?: T.Vector3) {
    let hasMesh = false;
    model.scene.traverseVisible(node => {
        if (node instanceof T.Mesh && node.geometry.getAttribute('position')?.count) {
            hasMesh = true;
            // The bounds Three.js caches for skinning and morph targets can describe a previous pose.
            node.frustumCulled = false;
        }
    });
    if (!hasMesh) throw Error('This model has no visible mesh to trace.');

    const size = 512;
    const raster = document.createElement('canvas');
    raster.width = raster.height = size;
    const context = raster.getContext('2d', { willReadFrequently: true });
    if (!context) throw Error('This browser could not capture the model.');
    let renderer: T.WebGLRenderer;
    try { renderer = new T.WebGLRenderer({ alpha: true, antialias: true }); }
    catch { throw Error('Model import needs WebGL. You can still import a bitmap.'); }
    renderer.setSize(size, size, false);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = T.NeutralToneMapping;
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    host.append(canvas);

    const scene = new T.Scene(), camera = new T.OrthographicCamera();
    if (viewDirection) camera.position.copy(viewDirection);
    else camera.position.z = 1;
    const key = new T.DirectionalLight(0xffffff, 2.4);
    key.position.set(-1, 2, 1);
    key.target.position.z = -2;
    camera.add(key, key.target);
    scene.add(model.scene, camera, new T.HemisphereLight(0xffffff, 0x9eaabd, 1.65));
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = controls.enableZoom = false;
    controls.rotateSpeed = .7;
    const mixer = new T.AnimationMixer(model.scene);
    const halfSize = new T.Vector3();

    let capture: ReturnType<typeof setTimeout> | undefined;
    let contextLost = false;
    const render = () => {
        camera.updateMatrixWorld();
        const m = camera.matrixWorld.elements;
        const projectedExtent = (i: number) => Math.abs(m[i]) * halfSize.x + Math.abs(m[i + 1]) * halfSize.y + Math.abs(m[i + 2]) * halfSize.z;
        const span = Math.max(projectedExtent(0), projectedExtent(4), halfSize.length() / 4) * 1.07;
        camera.left = camera.bottom = -span;
        camera.right = camera.top = span;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
    };
    const update = () => {
        if (contextLost) return;
        render();
        onPending();
        if (capture !== undefined) return;
        // Leave the source interactive while sampling fewer frames for the trace worker.
        capture = setTimeout(() => {
            capture = undefined;
            render();
            context.clearRect(0, 0, size, size);
            context.drawImage(canvas, 0, 0);
            const { width, height, data } = context.getImageData(0, 0, size, size);
            onPixels({ width, height, data });
        }, 110);
    };
    const keys = (event: KeyboardEvent) => {
        const step = Math.PI / 24;
        const motion: Record<string, [number, number]> = {
            ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
        };
        const delta = motion[event.key];
        if (!delta) return;
        event.preventDefault();
        const orbit = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        orbit.theta += delta[0];
        orbit.phi += delta[1];
        camera.position.setFromSpherical(orbit.makeSafe()).add(controls.target);
        controls.update();
    };
    const lost = () => {
        contextLost = true;
        clearTimeout(capture);
        onError('The model preview lost WebGL. Reopen the file to try again.');
    };
    controls.addEventListener('change', update);
    canvas.addEventListener('keydown', keys);
    canvas.addEventListener('webglcontextlost', lost);

    return {
        canvas,
        viewDirection: () => camera.position.clone().sub(controls.target).normalize(),
        pose(index: number, seconds: number) {
            mixer.stopAllAction();
            const clip = model.animations[index];
            if (clip) {
                const action = mixer.clipAction(clip).reset().setLoop(T.LoopOnce, 1);
                action.clampWhenFinished = true;
                action.play();
                mixer.setTime(seconds);
            }
            model.scene.updateMatrixWorld(true);
            // Static imports have exact per-mesh bounds calculated by the worker.
            const box = new T.Box3().setFromObject(model.scene, !model.cachedBounds);
            const bounds = box.getBoundingSphere(new T.Sphere());
            if (!Number.isFinite(bounds.radius) || bounds.radius <= 0) throw Error('This pose has no measurable mesh.');
            box.getSize(halfSize).multiplyScalar(.5);
            const direction = camera.position.clone().sub(controls.target).normalize();
            camera.near = bounds.radius * .01;
            camera.far = bounds.radius * 6;
            controls.target.copy(bounds.center);
            camera.position.copy(bounds.center).addScaledVector(direction, bounds.radius * 3);
            if (!controls.update()) update();
        },
        dispose() {
            clearTimeout(capture);
            controls.dispose();
            canvas.removeEventListener('keydown', keys);
            canvas.removeEventListener('webglcontextlost', lost);
            mixer.stopAllAction();
            mixer.uncacheRoot(model.scene);
            renderer.dispose();
            renderer.forceContextLoss();
            canvas.remove();
        },
    };
}
