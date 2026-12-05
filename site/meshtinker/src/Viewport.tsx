import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { cutFrame, toGeometry, type CutSettings, type MeshData } from './mesh';
import type { ModelPose } from './pose';
import type { MeshIssue } from './mesh-inspection';
import { issueColors } from './IssueInspector';
import type { SolidPart } from './operations';
import type { CutMesh } from './storage';
import { animatedSurfaceGeometry, fabricationMaterial, materialGeometry } from './surface-geometry';
import { brickObjects } from './brick-geometry';
import type { BrickLayout } from './brickify';

type SceneState = ReturnType<typeof makeScene>;

function makeScene(host: HTMLDivElement, selectJoint: (index: number) => void, changeJoint: () => void,
    selectSolid: (index: number) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, .01, 100000);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  const transform = new TransformControls(camera, renderer.domElement);
  transform.setMode('rotate');
  transform.setSpace('local');
  transform.setSize(.75);
  const materials = [0x73a99f, 0xab784b].map(color => new THREE.MeshStandardMaterial({ color, roughness: .8 }));
  const fabricated = fabricationMaterial();
  const wireMaterial = new THREE.MeshBasicMaterial({ color: 0x32776b, wireframe: true });
  const fadedMaterial = new THREE.MeshBasicMaterial({ color: 0x7d928a, opacity: .20, transparent: true, depthWrite: false });
  const pieceMaterials = new Map<THREE.Mesh, { material: THREE.Material | THREE.Material[]; solid?: number }>();
  let wireframe = false;
  let inspecting = false;
  let activeIssues: MeshIssue[] | undefined;
  let focusedIssue = -1;
  let liveSurface: ReturnType<typeof animatedSurfaceGeometry> | undefined;
  let brickModel: ReturnType<typeof brickObjects> | undefined;
  let selectedSolid = -1;
  const jointMaterials = [0xf6d16c, 0xee8054].map(color => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }));
  const jointGeometry = new THREE.SphereGeometry(1, 12, 8);
  const markers = new THREE.Group();
  const planeGroup = new THREE.Group();
  const issueGroup = new THREE.Group();
  const pieces = new THREE.Group();
  const grid = new THREE.GridHelper(1, 20, 0x788b80, 0x788b80);
  const light = new THREE.DirectionalLight(0xffefd9, 2.4);
  light.position.set(1, 4, 3);
  const fill = new THREE.DirectionalLight(0xa6c8f3, .7);
  fill.position.set(-4, 2, -3);
  scene.add(new THREE.HemisphereLight(0xf4fafc, 0x576458, 1.8), light, fill, grid,
    transform.getHelper(), markers, planeGroup, pieces, issueGroup);
  const orientation = new THREE.Vector3(1, .7, 1.6).normalize();
  let reference: THREE.Object3D | undefined;
  let visiblePose: ModelPose | undefined;
  let center = new THREE.Vector3();
  let span = 100;
  let radius = 70;
  let selected = -1;
  let cutNormal: THREE.Vector3 | undefined;
  let rotateDrag = false;
  let clickStart: THREE.Vector2 | undefined;
  const position = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();

  function fit() {
    const aspect = Math.min(1, camera.aspect);
    const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect);
    camera.position.copy(center).addScaledVector(orientation, radius * 1.12 / Math.sin(halfFov));
    camera.near = Math.max(.001, span / 2000);
    camera.far = Math.max(100, span * 90 / aspect);
    camera.updateProjectionMatrix();
    orbit.target.copy(center);
    orbit.minDistance = span * .025;
    orbit.maxDistance = span * 30 / aspect;
    orbit.update();
  }

  function resize() {
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
    const previousAspect = camera.aspect;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    if (previousAspect !== camera.aspect) {
      const issue = activeIssues?.[focusedIssue];
      if (issue) focusIssue(issue);
      else fit();
    }
  }

  function theme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    scene.background = new THREE.Color(dark ? 0x182b25 : 0xe2ebe4);
    grid.material.transparent = true;
    grid.material.opacity = dark ? .26 : .38;
  }

  function moveJoint() {
    orbit.enabled = !transform.dragging;
    if (transform.dragging) rotateDrag = true;
  }
  transform.addEventListener('dragging-changed', moveJoint);
  transform.addEventListener('mouseUp', changeJoint);
  function pointerDown(event: PointerEvent) {
    rotateDrag = transform.dragging;
    clickStart = event.isPrimary && event.button === 0 ? new THREE.Vector2(event.clientX, event.clientY) : undefined;
  }
  function pointerMove(event: PointerEvent) {
    if (clickStart && clickStart.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > 5) clickStart = undefined;
  }
  function pointerUp(event: PointerEvent) {
    const start = clickStart;
    clickStart = undefined;
    if (!start || rotateDrag || start.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > 5) return;
    const rect = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2), camera);
    if (inspecting) {
      const hit = raycaster.intersectObjects(pieces.children, false)[0];
      selectSolid(hit ? pieceMaterials.get(hit.object as THREE.Mesh)?.solid ?? -1 : -1);
    } else if (visiblePose) {
      const hit = raycaster.intersectObjects(markers.children, false)[0];
      selectJoint(hit ? markers.children.indexOf(hit.object) : -1);
    }
  }
  function cancelPointer() {
    clickStart = undefined;
    if (transform.dragging) {
      transform.reset();
      transform.axis = null;
      transform.pointerUp(null);
    }
  }
  function deselectOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || !visiblePose || selected < 0 ||
        document.querySelector('dialog[open]')) return;
    cancelPointer();
    selectJoint(-1);
  }
  renderer.domElement.addEventListener('pointerdown', pointerDown);
  renderer.domElement.addEventListener('pointermove', pointerMove);
  renderer.domElement.addEventListener('pointerup', pointerUp);
  renderer.domElement.addEventListener('pointercancel', cancelPointer);
  document.addEventListener('keydown', deselectOnEscape);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  document.addEventListener('fileandform:preferences', theme);
  theme();
  resize();
  fit();

  let animation = 0;
  function render() {
    animation = requestAnimationFrame(render);
    if (visiblePose) {
      visiblePose.frame.updateMatrixWorld(true);
      markers.children.forEach((marker, index) => {
        visiblePose!.joints[index].bone.getWorldPosition(position);
        marker.position.copy(position);
        marker.scale.setScalar(Math.max(span / 250, camera.position.distanceTo(position) * .0075));
      });
    }
    orbit.update();
    renderer.render(scene, camera);
  }
  render();

  function addPiece(mesh: MeshData, source: THREE.Material[], index: number, solid?: number) {
    let surface;
    if (mesh.appearance) surface = materialGeometry(mesh, source, fabricated);
    else {
      const indexed = toGeometry(mesh);
      // Keep fabricated faces sharp without splitting very large remesh buffers.
      const geometry = mesh.indices.length <= 240_000 ? toCreasedNormals(indexed, THREE.MathUtils.degToRad(50)) : indexed;
      if (geometry !== indexed) indexed.dispose();
      surface = { geometry, materials: materials[index] };
    }
    const piece = new THREE.Mesh(surface.geometry, surface.materials);
    pieceMaterials.set(piece, { material: surface.materials, solid });
    pieces.add(piece);
  }

  function updatePieceMaterials() {
    fadedMaterial.wireframe = wireframe;
    brickModel?.setWireframe(wireframe, wireMaterial);
    pieceMaterials.forEach(({ material, solid }, piece) => {
      const faded = inspecting && selectedSolid >= 0 && solid !== selectedSolid;
      piece.material = faded ? fadedMaterial : wireframe ? wireMaterial : material;
    });
  }

  function clearBricks() {
    if (!brickModel) return;
    scene.remove(brickModel.group);
    brickModel.dispose();
    brickModel = undefined;
  }

  function clearMeshes(group: THREE.Group, disposeMaterial = false) {
    for (const child of [...group.children] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
      child.geometry.dispose();
      if (disposeMaterial) child.material.dispose();
      group.remove(child);
    }
  }

  function clearIssueLines() {
    for (const line of [...issueGroup.children] as LineSegments2[]) {
      line.geometry.dispose();
      line.material.dispose();
      issueGroup.remove(line);
    }
  }

  function focusIssue(issue: MeshIssue) {
    const box = new THREE.Box3().setFromArray(issue.segments);
    if (box.isEmpty()) return;
    const target = box.getCenter(new THREE.Vector3());
    const margin = issue.kind === 'intersection' ? .12 : .035;
    const extent = Math.max(box.getSize(new THREE.Vector3()).length(), span * margin);
    const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect));
    const direction = camera.position.clone().sub(orbit.target).normalize();
    camera.position.copy(target).addScaledVector(direction, extent * .85 / Math.sin(halfFov));
    orbit.target.copy(target);
    orbit.update();
  }

  return {
    fit,
    setJoint(index: number) {
      selected = index;
      transform.detach();
      const joint = visiblePose?.joints[index];
      if (joint) transform.attach(joint.bone);
      markers.children.forEach((marker, i) => { (marker as THREE.Mesh).material = jointMaterials[i === selected ? 1 : 0]; });
    },
    setObjects(pose: ModelPose | undefined, source: THREE.Material[], mesh: MeshData | undefined,
        cut: CutMesh | undefined, solids: SolidPart[] | undefined, bricks: BrickLayout | undefined, refit: boolean, animated: boolean, groundY?: number) {
      transform.detach();
      if (reference) scene.remove(reference);
      reference = pose?.frame;
      if (reference) scene.add(reference);
      visiblePose = pose;
      markers.clear();
      for (const _joint of pose?.joints ?? []) {
        const marker = new THREE.Mesh(jointGeometry, jointMaterials[0]);
        marker.renderOrder = 10;
        markers.add(marker);
      }
      liveSurface?.dispose();
      liveSurface = undefined;
      clearMeshes(pieces);
      clearBricks();
      pieceMaterials.clear();
      cutNormal = cut && new THREE.Vector3().fromArray(cut.normal);
      inspecting = !!solids;
      if (bricks) {
        brickModel = brickObjects(bricks, true);
        scene.add(brickModel.group);
      } else if (solids) {
        solids.forEach(({ surfaces }, index) => surfaces.forEach(surface => addPiece(surface, source, 0, index)));
      } else if (cut) {
        cut.parts.forEach((part, index) => addPiece(part, source, index));
      } else if (mesh && animated) {
        liveSurface = animatedSurfaceGeometry(mesh, source, mesh.appearance ? fabricated : materials[0]);
        const piece = new THREE.Mesh(liveSurface.geometry, liveSurface.materials);
        piece.frustumCulled = false;
        pieceMaterials.set(piece, { material: liveSurface.materials });
        pieces.add(piece);
      } else if (mesh) addPiece(mesh, source, 0);
      updatePieceMaterials();
      const box = new THREE.Box3().setFromObject(reference ?? brickModel?.group ?? pieces, true);
      if (!box.isEmpty()) {
        const size = box.getSize(new THREE.Vector3());
        span = Math.max(size.x, size.y, size.z, .1);
        radius = Math.max(size.length() / 2, .05);
        center = box.getCenter(new THREE.Vector3());
        const gridSpan = Math.pow(10, Math.floor(Math.log10(span))) * (span < 3 * Math.pow(10, Math.floor(Math.log10(span))) ? 4 : 20);
        grid.scale.setScalar(gridSpan);
        grid.position.set(center.x, groundY ?? box.min.y - span * .012, center.z);
        grid.visible = true;
      } else grid.visible = false;
      if (refit) fit();
      this.setJoint(selected);
    },
    updatePositions(positions: Float32Array) {
      liveSurface?.update(positions);
    },
    setAssemblyStep(step?: number) {
      brickModel?.setAssemblyStep(step);
    },
    separateParts(distance: number) {
      if (!cutNormal) return;
      pieces.children.forEach((piece, i) => piece.position.copy(cutNormal!).multiplyScalar(distance * (i ? -.5 : .5)));
    },
    setWireframe(enabled: boolean) {
      wireframe = enabled;
      updatePieceMaterials();
    },
    setSolid(index: number) {
      selectedSolid = index;
      updatePieceMaterials();
    },
    showIssues(issues: MeshIssue[] | undefined, selected: number) {
      if (issues !== activeIssues) {
        clearIssueLines();
        for (const issue of issues ?? []) {
          const geometry = new LineSegmentsGeometry().setPositions(issue.segments);
          const edge = new LineSegments2(geometry, new LineMaterial({
            color: issueColors[issue.kind], linewidth: 2.5, transparent: true, depthTest: false, depthWrite: false,
          }));
          edge.renderOrder = 20;
          issueGroup.add(edge);
        }
      }
      issueGroup.children.forEach((element, index) => {
        const { material } = element as LineSegments2;
        material.linewidth = index === selected ? 4 : 2.5;
        material.opacity = selected < 0 || selected === index ? 1 : .22;
      });
      const issue = issues?.[selected];
      grid.visible = issue?.kind !== 'intersection';
      if (issue) focusIssue(issue);
      else if ((issues && !activeIssues) || focusedIssue >= 0) fit();
      focusedIssue = selected;
      activeIssues = issues;
    },
    showPlane(settings?: CutSettings) {
      clearMeshes(planeGroup, true);
      if (!settings) return;
      const { normal, across, up } = cutFrame(settings);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.45, span * 1.45), new THREE.MeshBasicMaterial({
        color: 0xe3aa54, transparent: true, opacity: .27, depthWrite: false, side: THREE.DoubleSide,
      }));
      plane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      plane.position.copy(normal).multiplyScalar(settings.offset);
      planeGroup.add(plane);
      if (settings.pin) {
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(settings.diameter / 2, settings.diameter / 2, settings.depth, 32),
          new THREE.MeshStandardMaterial({ color: 0xf1ba58 }));
        pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
        pin.position.copy(plane.position).addScaledVector(across, settings.across).addScaledVector(up, settings.up)
          .addScaledVector(normal, settings.depth / 2);
        planeGroup.add(pin);
      }
    },
    dispose() {
      cancelAnimationFrame(animation);
      document.removeEventListener('fileandform:preferences', theme);
      document.removeEventListener('keydown', deselectOnEscape);
      observer.disconnect();
      transform.dispose();
      orbit.dispose();
      materials.forEach(material => material.dispose());
      fabricated.dispose();
      wireMaterial.dispose();
      fadedMaterial.dispose();
      jointMaterials.forEach(material => material.dispose());
      jointGeometry.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      liveSurface?.dispose();
      clearMeshes(pieces);
      clearBricks();
      clearMeshes(planeGroup, true);
      clearIssueLines();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

export default function Viewport({ groundY, pose, source, materials, mesh, previewPositions, cut, solids, bricks, assemblyStep, issues, selectedIssue, settings, separation, size, selected, selectedSolid, title,
  resetLabel, wireLabel, failedLabel, onJoint, onPose, onSolid }: {
  groundY?: number; pose?: ModelPose; source?: boolean; materials?: THREE.Material[]; mesh?: MeshData; previewPositions?: Float32Array; cut?: CutMesh; solids?: SolidPart[]; settings?: CutSettings;
  bricks?: BrickLayout; assemblyStep?: number;
  issues?: MeshIssue[]; selectedIssue: number;
  separation: number; size: number; selected: number; selectedSolid: number;
  title: string; resetLabel: string; wireLabel: string; failedLabel: string;
  onJoint: (index: number) => void; onPose: () => void; onSolid: (index: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef<SceneState>(undefined);
  const callbacks = useRef({ onJoint, onPose, onSolid });
  callbacks.current = { onJoint, onPose, onSolid };
  const last = useRef<{ pose?: ModelPose; size: number; bricks?: BrickLayout }>(undefined);
  const [failed, setFailed] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  useEffect(() => {
    try {
      const current = makeScene(host.current!, index => callbacks.current.onJoint(index),
        () => callbacks.current.onPose(), index => callbacks.current.onSolid(index));
      state.current = current;
      return () => { current.dispose(); state.current = undefined; };
    } catch { setFailed(true); }
  }, []);
  const animated = previewPositions !== undefined;
  useEffect(() => {
    state.current?.setObjects(source ? pose : undefined, materials ?? [], mesh, cut, solids, bricks,
      last.current?.pose !== pose || last.current?.size !== size || last.current?.bricks?.bricks !== bricks?.bricks, animated, groundY);
    last.current = { pose, size, bricks };
  }, [source, pose, materials, mesh, cut, solids, bricks, size, animated, groundY]);
  useEffect(() => state.current?.setAssemblyStep(assemblyStep), [bricks, assemblyStep]);
  useEffect(() => {
    if (previewPositions) state.current?.updatePositions(previewPositions);
  }, [previewPositions]);
  useEffect(() => state.current?.separateParts(separation), [cut, separation]);
  useEffect(() => state.current?.setJoint(selected), [selected]);
  useEffect(() => state.current?.setSolid(selectedSolid), [selectedSolid]);
  useEffect(() => state.current?.showPlane(settings), [settings, size]);
  useEffect(() => state.current?.showIssues(issues, selectedIssue), [issues, selectedIssue]);
  useEffect(() => state.current?.setWireframe(wireframe), [wireframe]);
  return <section className={solids ? "mesh-viewport mesh-pick-solids" : "mesh-viewport"} aria-label={title}>
    <div className="mesh-canvas" ref={host}/>
    {failed && <p className="mesh-view-error">{failedLabel}</p>}
    {pose && <div className="mesh-view-tools">
      {!source && <button className="suite-button" aria-label={wireLabel} title={wireLabel} aria-pressed={wireframe}
        onClick={() => setWireframe(!wireframe)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M12 3 3 8v8l9 5 9-5V8ZM3 8l9 5 9-5m-9 5v8M3 16l9-13 9 13"/></svg>
      </button>}
      <button className="suite-button" title={resetLabel} aria-label={resetLabel} onClick={() => state.current?.fit()}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5m-3-12v8m-4-4h8"/></svg>
      </button>
    </div>}
  </section>;
}
