import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelAsset } from '../../shared/posed-model';
import { createStudioEnvironment } from '../../shared/studio-environment';
import { physicalModelMatrix } from './geometry/plywood';
import type { SliceSetup } from './geometry/types';
import type { WorkbenchPlan } from './workbench-plan';

const DEFAULT_VIEW: [number, number, number, number] = [0, 0, 0, 1];

/** Store-independent source viewer. Assets remain owned by the caller. */
export function ModelViewport({ asset, setup, plan, viewQuaternion = DEFAULT_VIEW, showColors = true }: {
  asset: ModelAsset;
  setup: SliceSetup;
  plan?: WorkbenchPlan;
  viewQuaternion?: [number, number, number, number];
  showColors?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef({ asset, showColors, viewQuaternion, setup, plan });
  current.current = { asset, showColors, viewQuaternion, setup, plan };
  const engine = useRef<{ update: () => void; reset: () => void } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch { setError('The 3D preview needs WebGL. Enable hardware acceleration or try another browser.'); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0, 0);
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.minDistance = 0.2;
    controls.maxDistance = 20;
    const material = new THREE.MeshStandardMaterial({ color: 0xb9bec9, roughness: 0.65, side: THREE.DoubleSide });
    const placeholder = new THREE.BufferGeometry();
    const mesh: THREE.Mesh = new THREE.Mesh(placeholder, material);
    mesh.matrixAutoUpdate = false;
    const planes = new THREE.LineSegments(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x318e7c, transparent: true, opacity: .68, depthWrite: false }));
    scene.add(planes);
    scene.add(mesh);
    const ambient = new THREE.AmbientLight(0xffffff, 1.1);
    const key = new THREE.DirectionalLight(0xffffff, 2.3);
    key.position.set(2, 3, 4);
    camera.add(key, key.target);
    scene.add(camera, ambient);
    let studio: THREE.WebGLRenderTarget | undefined;
    let aspect = 1;
    const render = () => {
      scene.environmentRotation.copy(camera.rotation);
      renderer.render(scene, camera);
    };
    const update = () => {
      const { asset: model, showColors: colors, setup, plan } = current.current;
      mesh.geometry = model.geometry;
      mesh.matrix.copy(physicalModelMatrix(model.geometry, setup));
      mesh.matrix.premultiply(new THREE.Matrix4().makeScale(1 / setup.sizeMm, 1 / setup.sizeMm, 1 / setup.sizeMm));
      mesh.matrixWorldNeedsUpdate = true;
      const points: number[] = [];
      if (plan) {
        const [left, right, back, front] = plan.footprint;
        const padding = setup.sizeMm * .04;
        const x0 = left - padding, x1 = right + padding, z0 = back - padding, z1 = front + padding;
        const stride = Math.max(1, Math.ceil(plan.count / 120));
        for (let i = 0; i < plan.count; i += stride) {
          const y = plan.bottom + (i + .5) * setup.thicknessMm + setup.samplingOffsetMm;
          points.push(x0,y,z0,x1,y,z0, x1,y,z0,x1,y,z1, x1,y,z1,x0,y,z1, x0,y,z1,x0,y,z0);
        }
      }
      planes.geometry.dispose();
      planes.geometry = new THREE.BufferGeometry();
      planes.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.map(p => p / setup.sizeMm), 3));
      const useStudio = colors && !!model.studioMaterials;
      if (useStudio) studio ??= createStudioEnvironment(renderer);
      scene.environment = useStudio ? studio!.texture : null;
      mesh.material = (colors ? model.studioMaterials ?? model.materials : undefined) ?? material;
      ambient.visible = key.visible = !useStudio;
      render();
    };
    const reset = () => {
      const q = new THREE.Quaternion(...current.current.viewQuaternion).normalize();
      // Fit a unit bounding sphere even in a tall, narrow viewport.
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
      const limitingFov = Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect));
      camera.position.set(0, 0, .88 / Math.sin(limitingFov)).applyQuaternion(q);
      camera.up.set(0, 1, 0).applyQuaternion(q);
      controls.target.set(0, 0, 0);
      controls.update();
      update();
    };
    let firstSize = true;
    const resize = new ResizeObserver(() => {
      const width = Math.max(1, element.clientWidth);
      const height = Math.max(1, element.clientHeight);
      aspect = width / height;
      renderer.setSize(width, height, false);
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      if (firstSize) { firstSize = false; reset(); }
      else render();
    });
    resize.observe(element);
    controls.addEventListener('change', render);
    const onContextLost = (event: Event) => {
      event.preventDefault();
      setError('The 3D preview was interrupted. Reload the page to restore it.');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    engine.current = { update, reset };
    reset();
    return () => {
      engine.current = null;
      resize.disconnect();
      controls.dispose();
      studio?.dispose();
      placeholder.dispose();
      material.dispose();
      planes.geometry.dispose();
      planes.material.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => { engine.current?.update(); }, [asset, showColors, setup, plan]);
  useEffect(() => { engine.current?.reset(); }, [viewQuaternion]);

  return <div className="model-viewport-shell">
    <div className="model-viewport" ref={host} role="img" aria-label={t("Interactive 3D source model")} />
    {error ? <p className="model-viewport-error" role="alert">{t(error)}</p> :
      <button className="model-viewport-reset" onClick={() => engine.current?.reset()}>{t("Reset view")}</button>}
  </div>;
}
