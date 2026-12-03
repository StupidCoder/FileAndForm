import * as T from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { BitmapPixels } from './bitmap-pixels';
import type { MeshResponse } from './mesh-import-worker';
import { readOBJMaterials } from './obj-materials';
import { bakeSurface, surfaceGeometry, surfaceRanges, surfaceTransfers } from './posed-surface';
import { smoothingSegments } from './smooth-geometry';
import type { SmoothingRequest, SmoothingResult } from './smoothing-worker';

export type PreviewModel = Pick<GLTF, 'scene' | 'scenes' | 'animations'> & { cachedBounds?: boolean; missingFiles?: string[] };
export type GeometrySmoothing = { enabled: boolean; segments: number; strength: number };

export function cameraQuaternion(direction: T.Vector3, roll = 0): [number, number, number, number] {
    const basis = new T.Matrix4().lookAt(direction, new T.Vector3(), new T.Vector3(0, 1, 0));
    const view = new T.Quaternion().setFromRotationMatrix(basis);
    view.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), T.MathUtils.degToRad(roll)));
    return [view.x, view.y, view.z, view.w];
}

async function readGLB(file: File): Promise<GLTF> {
    if (file.size > 512 * 1024 * 1024) throw Error('Choose a GLB up to 512 MB.');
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

export function disposeModel(model: { scenes: T.Object3D[] }) {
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

export function projectModel(model: PreviewModel, host: HTMLElement, onPixels: ((pixels: BitmapPixels) => void) | undefined,
    onPending: (() => void) | undefined, onError: (message: string) => void, viewDirection?: T.Vector3, onSmoothingFailure?: () => void) {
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
    const context = onPixels && raster.getContext('2d', { willReadFrequently: true });
    if (onPixels && !context) throw Error('This browser could not capture the model.');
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
    let smoothTimer: ReturnType<typeof setTimeout> | undefined;
    let smoothWorker: Worker | undefined;
    let smoothPending = false;
    let smoothed: T.Mesh | undefined;
    const originalLayers = new Map<T.Mesh, number>();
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
        if (!context || !onPixels) return;
        onPending?.();
        if (smoothPending || capture !== undefined) return;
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
        cancelSmoothing();
        onError('The model preview lost WebGL. Reopen the file to try again.');
    };
    controls.addEventListener('change', update);
    canvas.addEventListener('keydown', keys);
    canvas.addEventListener('webglcontextlost', lost);

    function frame(box: T.Box3) {
        const bounds = box.getBoundingSphere(new T.Sphere());
        if (!Number.isFinite(bounds.radius) || bounds.radius <= 0) throw Error('This pose has no measurable mesh.');
        box.getSize(halfSize).multiplyScalar(.5);
        const direction = camera.position.clone().sub(controls.target).normalize();
        camera.near = bounds.radius * .01;
        camera.far = bounds.radius * 6;
        controls.target.copy(bounds.center);
        camera.position.copy(bounds.center).addScaledVector(direction, bounds.radius * 3);
        if (!controls.update()) update();
    }

    function cancelSmoothing() {
        clearTimeout(smoothTimer);
        smoothWorker?.terminate();
        smoothWorker = undefined;
        smoothPending = false;
        if (smoothed) {
            smoothed.removeFromParent();
            smoothed.geometry.dispose();
            smoothed = undefined;
        }
        for (const [mesh, mask] of originalLayers) mesh.layers.mask = mask;
        originalLayers.clear();
    }

    function smoothPose(ranges: ReturnType<typeof surfaceRanges>, count: number, segments: number, strength: number, box: T.Box3) {
        smoothPending = true;
        // Wait for a brief pause in dragging before baking the pose and starting the worker.
        smoothTimer = setTimeout(() => {
            const finish = (result: SmoothingResult) => {
                smoothWorker?.terminate();
                smoothWorker = undefined;
                smoothPending = false;
                if ('surface' in result) {
                    const geometry = surfaceGeometry(result.surface);
                    geometry.computeBoundingBox();
                    if (geometry.boundingBox) box.union(geometry.boundingBox);
                    smoothed = new T.Mesh(geometry, ranges.map(range => range.material));
                    smoothed.frustumCulled = false;
                    scene.add(smoothed);
                    for (const { mesh } of ranges) {
                        if (!originalLayers.has(mesh)) originalLayers.set(mesh, mesh.layers.mask);
                        mesh.layers.disableAll();
                    }
                } else onSmoothingFailure?.();
                frame(box);
            };
            try {
                const surface = bakeSurface(ranges, count);
                const worker = new Worker(new URL('./smoothing-worker.ts', import.meta.url), { type: 'module' });
                smoothWorker = worker;
                worker.onmessage = ({ data }: MessageEvent<SmoothingResult>) => {
                    if (worker === smoothWorker) finish(data);
                };
                worker.onerror = worker.onmessageerror = () => {
                    if (worker === smoothWorker) finish({ failed: true });
                };
                worker.postMessage({ surface, segments, strength } satisfies SmoothingRequest, surfaceTransfers(surface));
            } catch { finish({ failed: true }); }
        }, 70);
    }

    return {
        canvas,
        viewDirection: () => camera.position.clone().sub(controls.target).normalize(),
        pose(index: number, seconds: number, smoothing: GeometrySmoothing) {
            cancelSmoothing();
            clearTimeout(capture);
            capture = undefined;
            if (contextLost) return 1;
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
            let segments = 1;
            if (smoothing.enabled && smoothing.strength > 0) {
                const ranges = surfaceRanges(model.scene, camera.layers);
                const count = ranges.reduce((total, range) => total + range.count, 0);
                segments = count ? smoothingSegments(count / 3, smoothing.segments) : 1;
                if (segments > 1) smoothPose(ranges, count, segments, smoothing.strength, box);
            }
            frame(box);
            return segments;
        },
        dispose() {
            clearTimeout(capture);
            cancelSmoothing();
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
