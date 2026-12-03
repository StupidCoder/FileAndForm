import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ModelAsset } from '../../shared/posed-model';
import { createStudioEnvironment } from '../../shared/studio-environment';
import { physicalModelMatrix } from './geometry/plywood';
import type { SliceLayer, SliceResult, SliceSetup } from './geometry/types';
import { t } from './i18n';

export type StackCamera = { position: THREE.Vector3; up: THREE.Vector3; target: THREE.Vector3 };

type Inspection = {
  source: boolean; gap: number; through: number; layer?: number; piece?: string; step?: number;
  onLayer: (index: number) => void; onPiece: (id: string, layer: number) => void;
};

type PreviewMesh = {
  result: SliceResult; geometry?: THREE.BufferGeometry; error?: string;
};

function layerBox(layer: SliceLayer, result: SliceResult, size: number) {
  const box = new THREE.Box3();
  for (const segment of layer.invalidSegments ?? []) for (const [x, z] of segment)
    box.expandByPoint(new THREE.Vector3(x / size, 0, -z / size));
  if (box.isEmpty()) {
    const { min, max } = result.bounds;
    box.min.set(min[0] / size, 0, -max[1] / size);
    box.max.set(max[0] / size, 0, -min[1] / size);
  }
  box.min.y = layer.bottomMm / size;
  box.max.y = layer.topMm / size;
  return box;
}

export function StackViewport({ asset, setup, result, sourceView, cameraState, inspection }: {
  asset: ModelAsset; setup: SliceSetup; result: SliceResult;
  sourceView: [number, number, number, number]; cameraState: RefObject<StackCamera | undefined>; inspection: Inspection;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef(inspection);
  current.current = inspection;
  const refresh = useRef<() => void>(undefined);
  const reset = useRef<() => void>(undefined);
  const [built, setBuilt] = useState<PreviewMesh>();
  const [renderError, setRenderError] = useState('');
  useEffect(() => {
    const worker = new Worker(new URL('./plywoodWorker.ts', import.meta.url), { type: 'module' });
    let geometry: THREE.BufferGeometry | undefined;
    worker.onmessage = ({ data }) => {
      if (data.error) setBuilt({ result, error: data.error });
      else {
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
        geometry.setAttribute('slicePiece', new THREE.BufferAttribute(data.pieceIds, 1));
        geometry.setAttribute('sliceLayer', new THREE.BufferAttribute(data.layerIds, 1));
        geometry.setAttribute('assemblyStep', new THREE.BufferAttribute(data.stepIds, 1));
        geometry.computeBoundingBox();
        setBuilt({ result, geometry });
      }
      worker.terminate();
    };
    worker.onerror = () => { setBuilt({ result, error: 'Could not build the plywood preview.' }); worker.terminate(); };
    worker.postMessage(result);
    return () => { worker.terminate(); geometry?.dispose(); };
  }, [result]);
  const geometry = built?.result === result ? built.geometry : undefined;

  useEffect(() => {
    if (!host.current || !geometry) return;
    const element = host.current;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch { setRenderError('The 3D preview needs WebGL. Use the layer preview to inspect the cross-sections.'); return; }
    setRenderError('');
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0, 0);
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, .001, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.minDistance = .03;
    controls.maxDistance = 25;
    const ambient = new THREE.AmbientLight(0xffffff, 1.15);
    const light = new THREE.DirectionalLight(0xffffff, 2.45);
    light.position.set(-3, 4, 5);
    camera.add(light, light.target);
    scene.add(camera, ambient);

    const neutral = new THREE.MeshStandardMaterial({ color: 0xb9bec9, roughness: .8, side: THREE.DoubleSide });
    const wood = new THREE.MeshStandardMaterial({ color: 0xd1ae7c, roughness: .85 });
    const uniforms = { gap: { value: 0 }, through: { value: result.layers.length }, selected: { value: -1 },
      shownStep: { value: -1 } };
    wood.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = 'attribute float sliceLayer; attribute float slicePiece; attribute float assemblyStep; uniform float gap; varying float layerId; varying float pieceId; varying float stepId;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nlayerId = sliceLayer; pieceId = slicePiece; stepId = assemblyStep; transformed.y += layerId * gap;');
      shader.fragmentShader = 'uniform float through; uniform float selected; uniform float shownStep; varying float layerId; varying float pieceId; varying float stepId;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\nif (layerId >= through || (shownStep >= 0.0 && stepId > shownStep + .25)) discard; if (abs(pieceId - selected) < .25) diffuseColor.rgb = vec3(.14,.55,.72);');
    };
    const source: THREE.Mesh = new THREE.Mesh(asset.geometry, neutral);
    source.matrixAutoUpdate = false;
    const scale = 1 / setup.sizeMm;
    source.matrix.copy(physicalModelMatrix(asset.geometry, setup)).premultiply(new THREE.Matrix4().makeScale(scale, scale, scale));
    const plywood = new THREE.Mesh(geometry, wood);
    plywood.scale.setScalar(scale);
    plywood.frustumCulled = false;
    scene.add(source, plywood);
    const baseBounds = new THREE.Box3().setFromObject(source);
    if (geometry.getAttribute('position').count) baseBounds.union(new THREE.Box3().setFromObject(plywood));
    const layers = result.layers;
    baseBounds.min.y = Math.min(baseBounds.min.y, layers[0].bottomMm * scale);
    baseBounds.max.y = Math.max(baseBounds.max.y, layers[layers.length - 1].topMm * scale);

    const markerShape = new THREE.BoxGeometry(1, 1, 1);
    const markerEdges = new THREE.EdgesGeometry(markerShape);
    const markerFill = new THREE.MeshBasicMaterial({ color: 0xcd810e, transparent: true, opacity: .14, depthWrite: false });
    const markerInk = new THREE.LineBasicMaterial({ color: 0xcd810e });
    const activeInk = new THREE.LineBasicMaterial({ color: 0x2d98ac });
    const markers = layers.filter(layer => !layer.valid).map(layer => {
      const mesh = new THREE.Mesh(markerShape, markerFill);
      mesh.add(new THREE.LineSegments(markerEdges, markerInk));
      scene.add(mesh);
      return { mesh, layer, box: layerBox(layer, result, setup.sizeMm) };
    });
    const highlight = new THREE.LineSegments(markerEdges, activeInk);
    scene.add(highlight);
    const pieces = layers.flatMap(layer => layer.pieces);
    const pieceIndices = new Map(pieces.map(({ id }, index) => [id, index]));
    const layerIds = geometry.getAttribute('sliceLayer');
    const pieceIds = geometry.getAttribute('slicePiece');
    const stepIds = geometry.getAttribute('assemblyStep');
    const ranges: { layer: number; start: number; end: number }[] = [];
    for (let i = 0; i < layerIds.count; i += 3) {
      const layer = layerIds.getX(i), last = ranges[ranges.length - 1];
      if (!last || last.layer !== layer) ranges.push({ layer, start: i, end: i + 3 });
      else last.end = i + 3;
    }
    const boxes = new Map(layers.map(layer => [layer.index, layerBox(layer, result, setup.sizeMm)]));
    let studio: THREE.WebGLRenderTarget | undefined;
    const positionMarker = (object: THREE.Object3D, box: THREE.Box3, offset: number, heightFraction: number) => {
      box.getCenter(object.position);
      object.position.y += offset;
      box.getSize(object.scale);
      object.scale.x = Math.max(.02, object.scale.x);
      object.scale.z = Math.max(.02, object.scale.z);
      object.scale.y *= heightFraction;
    };
    const render = () => {
      const { source: showSource, gap, through, layer, piece, step } = current.current;
      source.visible = showSource;
      plywood.visible = !showSource;
      uniforms.gap.value = gap;
      uniforms.through.value = through;
      uniforms.shownStep.value = step ?? -1;
      uniforms.selected.value = piece ? pieceIndices.get(piece) ?? -1 : -1;
      const useStudio = showSource && !!asset.studioMaterials;
      if (useStudio) studio ??= createStudioEnvironment(renderer);
      scene.environment = useStudio ? studio!.texture : null;
      scene.environmentRotation.copy(camera.rotation);
      ambient.visible = light.visible = !useStudio;
      source.material = asset.studioMaterials ?? asset.materials ?? neutral;
      for (const marker of markers) {
        marker.mesh.visible = showSource ? marker.layer.index === layer : marker.layer.index < through;
        positionMarker(marker.mesh, marker.box, showSource ? 0 : marker.layer.index * gap * scale, showSource ? 1 : .12);
      }
      const selectedLayer = layer === undefined ? undefined : layers[layer];
      highlight.visible = step === undefined && !!selectedLayer?.valid && (showSource || selectedLayer.index < through);
      if (highlight.visible && selectedLayer) positionMarker(highlight, boxes.get(selectedLayer.index)!,
        showSource ? 0 : selectedLayer.index * gap * scale, showSource ? 1 : .06);
      renderer.render(scene, camera);
    };
    const resetView = () => {
      const bounds = baseBounds.clone();
      bounds.max.y += current.current.gap * Math.max(0, layers.length - 1) * scale;
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      const angle = THREE.MathUtils.degToRad(camera.fov / 2);
      const limitingAngle = Math.min(angle, Math.atan(Math.tan(angle) * camera.aspect));
      const q = new THREE.Quaternion(...sourceView).normalize();
      camera.position.set(0, 0, 1.12 * sphere.radius / Math.sin(limitingAngle)).applyQuaternion(q).add(sphere.center);
      camera.up.set(0, 1, 0).applyQuaternion(q);
      controls.target.copy(sphere.center);
      controls.update();
      render();
    };
    const raycaster = new THREE.Raycaster();
    let down: [number, number] | undefined;
    const pointerDown = (event: PointerEvent) => { if (event.isPrimary && event.button === 0) down = [event.clientX, event.clientY]; };
    const pointerUp = (event: PointerEvent) => {
      const start = down;
      down = undefined;
      if (!start || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5 || current.current.source) return;
      const rect = element.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.x) * 2 / rect.width - 1,
        1 - (event.clientY - rect.y) * 2 / rect.height), camera);
      const { through, gap, step, onLayer, onPiece } = current.current;
      let layerHit: number | undefined, pieceHit: { index: number; layer: number } | undefined, closest = Infinity;
      for (const marker of markers) {
        if (!marker.mesh.visible) continue;
        const hit = raycaster.intersectObject(marker.mesh, false)[0];
        if (hit && hit.distance < closest) { layerHit = marker.layer.index; closest = hit.distance; }
      }
      const originY = raycaster.ray.origin.y;
      const { start: drawStart, count: drawCount } = geometry.drawRange;
      try {
        for (const range of ranges) {
          if (range.layer >= through) break;
          raycaster.ray.origin.y = originY - range.layer * gap * scale;
          if (!raycaster.ray.intersectsBox(boxes.get(range.layer)!)) continue;
          geometry.setDrawRange(range.start, range.end - range.start);
          const hit = raycaster.intersectObject(plywood, false).find(intersection =>
            intersection.face && (step === undefined || stepIds.getX(intersection.face.a) <= step));
          if (hit?.face && hit.distance < closest) {
            closest = hit.distance;
            pieceHit = { index: pieceIds.getX(hit.face.a), layer: range.layer };
          }
        }
      } finally { geometry.setDrawRange(drawStart, drawCount); raycaster.ray.origin.y = originY; }
      if (pieceHit) onPiece(pieces[pieceHit.index].id, pieceHit.layer);
      else if (layerHit !== undefined) onLayer(layerHit);
    };
    const lost = () => setRenderError('The 3D preview was interrupted. Reload to restore it.');
    controls.addEventListener('change', render);
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.domElement.addEventListener('webglcontextlost', lost);
    refresh.current = render;
    reset.current = resetView;
    let unframed = true;
    const resize = new ResizeObserver(() => {
      const w = Math.max(1, element.clientWidth), h = Math.max(1, element.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (unframed) {
        unframed = false;
        const saved = cameraState.current;
        if (saved) {
          camera.position.copy(saved.position);
          camera.up.copy(saved.up);
          controls.target.copy(saved.target);
          controls.update();
        } else resetView();
      }
      render();
    });
    resize.observe(element);
    return () => {
      if (!unframed) cameraState.current = { position: camera.position.clone(), up: camera.up.clone(), target: controls.target.clone() };
      refresh.current = reset.current = undefined;
      resize.disconnect();
      controls.dispose();
      neutral.dispose(); wood.dispose(); studio?.dispose();
      markerShape.dispose(); markerEdges.dispose(); markerFill.dispose(); markerInk.dispose(); activeInk.dispose();
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [geometry, asset, setup, result, sourceView, cameraState]);
  useEffect(() => { refresh.current?.(); }, [inspection]);

  return <div className="stack-viewport">
    <div className="stack-canvas" ref={host} role="img"
      aria-label={t(inspection.source ? 'Source preview' : 'Plywood stack preview')}/>
    <button className="model-viewport-reset" type="button" onClick={() => reset.current?.()}>{t('Reset view')}</button>
    {(renderError || (built?.result === result && built.error) || !geometry) &&
      <div className="stack-loading" role="status">{t(renderError || (built?.result === result && built.error) || 'Building plywood preview…')}</div>}
  </div>;
}
