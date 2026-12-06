import { useEffect, useRef } from 'react';
import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { components, type compile } from './geometry';
import type { Paths, Point } from './model';
type Result = ReturnType<typeof compile>;

function previewShape(part: Paths, pivot: Point) {
    const ring = (path: Point[]) => path.map(v => new T.Vector2(v.X - pivot.X, pivot.Y - v.Y));
    const shape = new T.Shape(ring(part[0]));
    for (const hole of part.slice(1)) shape.holes.push(new T.Path(ring(hole)));
    return shape;
}

export function Preview({ result, sway, onUnavailable }: {
    result: Result;
    sway: boolean;
    onUnavailable: () => void;
}) {
    const host = useRef<HTMLDivElement>(null);
    const motionEnabled = useRef(sway);
    const syncMotion = useRef<() => void>(undefined);
    useEffect(() => {
        const el = host.current!;
        let renderer: T.WebGLRenderer;
        try {
            renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
        }
        catch {
            onUnavailable();
            return;
        }
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = T.PCFSoftShadowMap;
        renderer.setClearColor(0, 0);
        el.appendChild(renderer.domElement);
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(36, 1, 1, 3000), controls = new OrbitControls(camera, renderer.domElement);
        const group = new T.Group();
        scene.add(group);
        const b = result.bounds;
        const pivot = result.hanging?.pivot ?? { X: b.x + b.w / 2, Y: b.y + b.h / 2 };
        const restingAngle = result.hanging?.angle ?? 0;
        const displayBounds = new T.Box2(), origin = new T.Vector2(), point = new T.Vector2();
        for (const ring of result.material) {
            for (const vertex of ring) {
                point.set(vertex.X - pivot.X, pivot.Y - vertex.Y).rotateAround(origin, restingAngle);
                displayBounds.expandByPoint(point);
            }
        }
        const stand = result.stand;
        const plateReach = stand ? Math.max(...stand.outline.flat().map(v => Math.abs(v.Y - stand.slotCenter.Y))) : 0;
        if (stand) {
            for (const v of stand.outline.flat()) displayBounds.expandByPoint(new T.Vector2(
                stand.tabX - stand.slotCenter.X + v.X - pivot.X, pivot.Y - stand.seat - stand.thickness));
        }
        const center = displayBounds.getCenter(new T.Vector2()), size = displayBounds.getSize(new T.Vector2());
        group.position.set(-center.x, -center.y, -result.depth / 2);
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 512;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 250; i++) {
            ctx.strokeStyle = `rgba(90,48,18,${.025 + (i % 7) * .006})`;
            ctx.beginPath();
            for (let x = 0; x <= 512; x += 8) {
                const y = i * 2.1 + Math.sin(x / 100 + i * .13) * 2 + Math.sin(x / 37 + i) * .5;
                x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
            }
            ctx.stroke();
        }
        const texture = new T.CanvasTexture(canvas);
        texture.wrapS = texture.wrapT = T.RepeatWrapping;
        const grainScale = 1 / Math.max(b.w, b.h);
        texture.repeat.set(grainScale, grainScale);
        texture.colorSpace = T.SRGBColorSpace;
        const geometries: T.BufferGeometry[] = [];
        const materials: T.Material[] = [];
        for (const wood of result.woods) {
            const color = new T.Color(wood.color);
            const face = new T.MeshStandardMaterial({ map: texture, color, roughness: .82 });
            const edge = new T.MeshStandardMaterial({ color: color.clone().multiplyScalar(.36), roughness: 1 });
            const scoreMat = new T.LineBasicMaterial({ color: color.clone().multiplyScalar(.14) });
            const fillMat = new T.MeshBasicMaterial({ color: color.clone().multiplyScalar(.24), transparent: true, opacity: .65, depthWrite: false });
            materials.push(face, edge, scoreMat, fillMat);
            const surface = wood.elevation + wood.thickness;
            for (const part of wood.parts) {
                const geometry = new T.ExtrudeGeometry(previewShape(part, pivot), { depth: wood.thickness, bevelEnabled: false, curveSegments: 8 });
                geometries.push(geometry);
                const mesh = new T.Mesh(geometry, [face, edge]);
                mesh.position.z = wood.elevation;
                mesh.castShadow = true;
                mesh.receiveShadow = true;
                group.add(mesh);
            }
            for (const part of wood.scoreFills) {
                const geometry = new T.ShapeGeometry(previewShape(part, pivot));
                geometries.push(geometry);
                const mesh = new T.Mesh(geometry, fillMat);
                mesh.position.z = surface + .04;
                group.add(mesh);
            }
            for (const line of wood.scores) {
                const geometry = new T.BufferGeometry().setFromPoints(line.map(v => new T.Vector3(v.X - pivot.X, pivot.Y - v.Y, surface + .06)));
                geometries.push(geometry);
                group.add(new T.Line(geometry, scoreMat));
            }
        }
        if (stand) {
            const color = new T.Color(stand.color);
            const face = new T.MeshStandardMaterial({ color, map: texture, roughness: .82 });
            const edge = new T.MeshStandardMaterial({ color: color.clone().multiplyScalar(.36), roughness: 1 });
            materials.push(face, edge);
            for (const part of components(stand.plate)) {
                const geometry = new T.ExtrudeGeometry(previewShape(part, { X: 0, Y: 0 }), { depth: stand.thickness, bevelEnabled: false });
                geometries.push(geometry);
                const mesh = new T.Mesh(geometry, [face, edge]);
                mesh.rotation.x = -Math.PI / 2;
                mesh.position.set(stand.tabX - stand.slotCenter.X - pivot.X, pivot.Y - stand.seat - stand.thickness,
                    stand.zCenter - stand.slotCenter.Y);
                mesh.castShadow = mesh.receiveShadow = true;
                group.add(mesh);
            }
        }
        scene.add(new T.HemisphereLight('#ffffff', '#788a7b', 2.5));
        const key = new T.DirectionalLight('#fff4df', 3.5);
        key.position.set(-150, 180, 250);
        key.castShadow = true;
        key.shadow.intensity = .5;
        // PCFSoft filters over neighboring texels, so a smaller map softens the edges.
        key.shadow.mapSize.set(512, 512);
        Object.assign(key.shadow.camera, { left: -300, right: 300, top: 300, bottom: -300, near: 1, far: 1000 });
        key.shadow.bias = -.001;
        scene.add(key);
        const backGeo = new T.PlaneGeometry(2000, 2000);
        const backMat = new T.ShadowMaterial({ opacity: .7 });
        const back = new T.Mesh(backGeo, backMat);
        if (stand) {
            back.rotation.x = -Math.PI / 2;
            back.position.y = group.position.y + pivot.Y - stand.seat - stand.thickness - .05;
        } else back.position.z = -result.depth / 2 - 20;
        back.receiveShadow = true;
        scene.add(back);
        let frame = 0;
        const media = matchMedia('(prefers-reduced-motion: reduce)');
        const render = () => renderer.render(scene, camera);
        const resize = () => {
            const w = el.clientWidth, h = el.clientHeight;
            if (!w || !h) return;
            renderer.setSize(w, h);
            camera.aspect = w / h;
            const distance = Math.max(size.y, size.x / camera.aspect, result.depth, plateReach * 2) * 1.9 + result.depth / 2;
            const layered = result.woods.length > 1;
            camera.position.set(layered || stand ? distance * .14 : 0, stand ? distance * .36 : layered ? distance * .1 : 0, distance);
            camera.updateProjectionMatrix();
            controls.update();
            render();
        };
        const observer = new ResizeObserver(resize);
        observer.observe(el);
        controls.addEventListener('change', render);
        const animate = (time: number) => { group.rotation.y = Math.sin(time * .00065) * .12; group.rotation.z = restingAngle + Math.sin(time * .0008) * .035; render(); frame = requestAnimationFrame(animate); };
        const motion = () => { cancelAnimationFrame(frame); group.rotation.set(0, 0, restingAngle); if (motionEnabled.current && result.hanging && !media.matches)
            frame = requestAnimationFrame(animate);
        else
            render(); };
        media.addEventListener('change', motion);
        syncMotion.current = motion;
        motion();
        resize();
        return () => { syncMotion.current = undefined; cancelAnimationFrame(frame); observer.disconnect(); media.removeEventListener('change', motion); controls.dispose(); geometries.forEach(g => g.dispose()); materials.forEach(material => material.dispose()); backGeo.dispose(); backMat.dispose(); texture.dispose(); key.shadow.dispose(); renderer.dispose(); renderer.domElement.remove(); };
    }, [result, onUnavailable]);
    useEffect(() => {
        motionEnabled.current = sway;
        syncMotion.current?.();
    }, [sway]);
    return <div className="three-preview" ref={host}/>;
}
