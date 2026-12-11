import {AxisGrip, type AxisTool} from './AxisGrip';
import {faceDistanceStops, wallHeightStops} from './faceDistance';
import {assemblyHeight, createWalls, resizeAssemblyHeight} from './walls';
import {ProjectButton} from '../../shared/ProjectButton';
import {NumberField} from '../../shared/NumberField';
import {installBendHandles, type BendTools} from './bendHandles';
import {bendGrips, straightInterval, type BendGrip} from './bendControls';
import {panelBends, bendRange, type Bend} from './bends';
import {bendGeometry} from './bendGeometry';
import {geometryCache} from './geometryCache';
import {bendStations, divideEdge, facePaths, foldedPoint} from './bends';
import {useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import * as T from 'three';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';
import {canTransformFreely, relativePose} from './position';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {veneerGeometry, veneerImage} from './veneerPreview';
import {bounds as pathBounds, components} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {faceDesignOffset, panelFacePaths, type PanelSide} from './panelInlays';
import {faceNormal} from './veneerFaces';
import {installResizeHandles} from './resizeHandles';
import {resizeGrips, type AssemblyEdit} from './assemblyResize';
import {arrowDelta, limitPosition, mountingFrame, placementSnaps, rotationStops, translationSnaps} from './assemblyPlacement';
import {compile, descendants, finishes, isPlaceholder, memberAtScope, positionParent, type Part, type Project, type Scene} from './model';
import {t} from './i18n';
import {stockTexture} from '../../shared/stock-texture';

import {
  constructionViews, ViewportDivider, viewportLayouts, type ConstructionView, type ViewportLayout, type useViewportLayout,
} from './ViewportLayout';

type View = Exclude<ConstructionView, 'Design'> | 'Bend side view';
export type ViewportDesignPreview = {source: Scene; model: Scene; side: PanelSide; highlight: Paths};
const transformModes = ['translate', 'rotate', 'locked'] as const;
const transformLabels = {translate: 'Move', rotate: 'Rotate', locked: 'Locked'} as const;
type TransformMode = typeof transformModes[number];

type Placement = {parent: string; u: number; v: number; face: 1 | -1};
type Actions = {
  selected: string;
  inspectOnly?: boolean;
  editLocked?: boolean;
  joinTarget?: string;
  onSelectJoinTarget?: (id: string) => void;
  axisTool?: AxisTool;
  transformMode?: Exclude<TransformMode, 'locked'>;
  locked?: boolean;
  previewWalls?: boolean;
  previewSide?: PanelSide;
  bendTools: BendTools;
  scope: string | null;
  placing: boolean;
  pickingGlue?: boolean;
  snap: boolean;
  hidden: Set<string>;
  onSelect: (id: string) => void;
  onSelectPanel?: (id: string) => void;
  onOpenAssembly: (id: string) => void;
  onPlace: (p: Placement) => void;
  onTransform: (id: string, fields: AssemblyEdit, gesture: boolean) => void;
  onFinish: (commit: boolean) => void;
};
function surfaceSegments(paths: Paths, z: number, part: Scene['pieces'][number]['part']) {
  const {bend, thickness} = part;
  const stations = bend ? bendStations(bend, thickness) : [];
  const points: T.Vector3[] = [];
  for (const line of paths) {
    for (let i = 1; i < line.length; i++) {
      const edge = bend ? divideEdge(line[i - 1], line[i], bend.axis, stations) : [line[i - 1]];
      const vertices = [...edge, line[i]].map(p =>
        bend ? foldedPoint(p.X, p.Y, z, bend, thickness) : new T.Vector3(p.X, p.Y, z)
      );
      for (let j = 1; j < vertices.length; j++) points.push(vertices[j - 1], vertices[j]);
    }
  }
  return points;
}

const stockGeometry = geometryCache<T.BufferGeometry[]>();
const meshUsers = new WeakMap<T.BufferGeometry, number>();

function stockMeshes(paths: Paths, thickness: number, bend?: Bend) {
  return stockGeometry(paths, [thickness, bend], () => {
    const ring = (points: Paths[number]) => points.map(p => new T.Vector2(p.X, p.Y));
    return components(paths).map(([outer, ...holes]) => {
      const shape = new T.Shape(ring(outer));
      shape.holes = holes.map(hole => new T.Path(ring(hole)));
      const flat = new T.ExtrudeGeometry(shape, {depth: thickness, bevelEnabled: false});
      flat.translate(0, 0, -thickness);
      return bend ? bendGeometry(flat, bend, thickness) : flat;
    });
  });
}

function drawing(
  model: Scene,
  texture: T.Texture,
  scope: string | null,
  hidden: Set<string>,
  translucent: boolean,
  showInlays: boolean,
  showAllPieces = false
) {
  const repaints = new Set<() => void>();
  let disposed = false;
  const scene = new T.Scene();
  scene.add(new T.HemisphereLight(0xfff8e6, 0xb7bdad, 1.8));
  const key = new T.DirectionalLight(0xfff5dc, 2);
  key.position.set(-80, 170, 100);
  scene.add(key);
  const wood = new T.Group();
  scene.add(wood);
  const resources: {dispose: () => void}[] = [];
  const sharedMeshes = new Set<T.BufferGeometry>();
  const collisions = new Set(model.issues.flatMap((issue) => (issue.other ? [issue.id, issue.other] : [])));
  const focusBox = new T.Box3();
  const guideParts = new Map<string, {group: T.Group; face: T.MeshStandardMaterial; edge: T.MeshStandardMaterial; origin: T.Vector3; stock: string; bounds: T.Box3}>();
  const panelFaces = new Map<string, {group: T.Group; center: T.Vector3; normal: T.Vector3; size: number}>();

  for (const {part, paths, veneerPaths, world, scores, kerfs} of model.solids) {
    const concealed = hidden.has(part.id);
    if (concealed && !translucent) continue;
    const group = new T.Group();
    group.applyMatrix4(world);
    wood.add(group);
    const placeholder = isPlaceholder(part);
    const color = collisions.has(part.id) ? '#d86847' : placeholder ? '#688899' : finishes[part.stock];
    const face = new T.MeshStandardMaterial({map: placeholder ? null : texture, color, roughness: 0.88});
    const edge = new T.MeshStandardMaterial({
      color: new T.Color(color).multiplyScalar(0.5),
      roughness: 1,
    });
    const pickId = concealed ? undefined : showAllPieces || model.joinery
      ? part.id : memberAtScope(model.byId, part.id, scope);
    if (pickId === part.id && !placeholder && veneerPaths.length) {
      const b = pathBounds(veneerPaths);
      const center = new T.Vector3(b.x + b.w / 2, b.y + b.h / 2, -part.thickness / 2);
      panelFaces.set(part.id, {
        group,
        center,
        normal: faceNormal(model.byId.get(part.id)!, 'front'),
        size: Math.max(b.w, b.h),
      });
    }
    if (!pickId) {
      for (const material of [face, edge]) {
        material.transparent = true;
        material.opacity = 0.12;
        material.depthWrite = false;
      }
    }
    resources.push(face, edge);
    for (const geo of stockMeshes(paths, part.thickness, part.bend)) {
      sharedMeshes.add(geo);
      const mesh = new T.Mesh(geo, [face, edge]);
      mesh.userData.id = part.id;
      mesh.userData.pickId = pickId;
      group.add(mesh);
    }
    if (showInlays && part.inlays && !placeholder) {
      for (const side of ['front', 'back'] as const) {
        const design = part.inlays[side];
        const panel = model.byId.get(part.id)!;
        const surface = panelFacePaths(panel, side);
        if (!design || !surface.length) continue;
        const correction = model.byId.get(part.id)?.wrapCorrection?.[side];
        const developed = facePaths(surface, part.bend, part.thickness, side === 'front', correction);
        const geo = veneerGeometry(surface, side, part.thickness, part.bend, correction);
        const material = new T.MeshStandardMaterial({
          color: design.base.color,
          // Keep the finish in front of the panel and flush tab ends at oblique angles.
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -4,
          roughness: 0.88,
          transparent: !pickId,
          opacity: pickId ? 1 : 0.12,
          depthWrite: !!pickId,
        });
        const mesh = new T.Mesh(geo, material);
        mesh.userData = {id: part.id, pickId, veneer: true};
        group.add(mesh);
        resources.push(geo, material);
        void veneerImage(design, developed, side, faceDesignOffset(panel, side, developed))
          .then((image) => {
            if (disposed) return;
            const map = new T.CanvasTexture(image);
            map.colorSpace = T.SRGBColorSpace;
            material.color.set(collisions.has(part.id) ? '#edaa94' : 'white');
            material.map = map;
            material.needsUpdate = true;
            resources.push(map);
            for (const repaint of repaints) repaint();
          })
          .catch(() => {
            /* The base color remains visible if the browser cannot sample a texture. */
          });
      }
    }
    const seams = model.splits.get(part.id);
    for (const mark of scores) {
      if (!mark.filled || !mark.paths.length) continue;
      const side = mark.face === 1 ? 'front' : 'back';
      if (showInlays && part.inlays?.[side]) continue;
      const geo = veneerGeometry(mark.paths, side, part.thickness, part.bend);
      const ink = new T.MeshBasicMaterial({color: '#664328', transparent: !pickId,
        opacity: pickId ? 1 : 0.12, depthWrite: !!pickId});
      const mesh = new T.Mesh(geo, ink);
      mesh.raycast = () => {};
      group.add(mesh);
      resources.push(geo, ink);
    }
    const surfaceLines: {face: number; paths: typeof paths}[] = scores.filter(mark => !mark.filled);
    if (kerfs?.length) surfaceLines.push({face: 1, paths: kerfs}, {face: -1, paths: kerfs});
    if (seams)
      for (const line of seams.lines.values()) {
        surfaceLines.push({face: 1, paths: line}, {face: -1, paths: line});
      }
    if (surfaceLines.some((mark) => mark.paths.length)) {
      const points = surfaceLines.flatMap(mark => {
        if (showInlays && part.inlays?.[mark.face === 1 ? 'front' : 'back']) return [];
        const z = mark.face === 1 ? -part.thickness - 0.015 : 0.015;
        return surfaceSegments(mark.paths, z, part);
      });
      const ink = new T.LineSegments(
        new T.BufferGeometry().setFromPoints(points),
        new T.LineBasicMaterial({color: '#664328', transparent: !pickId, opacity: pickId ? 1 : 0.12})
      );
      ink.raycast = () => {};
      group.add(ink);
    }
    if (pickId) focusBox.expandByObject(group);
    if (showAllPieces) guideParts.set(part.id, {
      group, face, edge, origin: group.position.clone(), stock: finishes[part.stock],
      bounds: new T.Box3().setFromObject(group),
    });
  }
  const box = focusBox.isEmpty() ? new T.Box3().setFromObject(wood) : focusBox;
  if (box.isEmpty()) box.setFromCenterAndSize(new T.Vector3(), new T.Vector3(150, 0, 100));
  const grid = new T.GridHelper(1000, 100, 0x82988b, 0x94a99c);
  grid.material.transparent = true;
  grid.material.opacity = 0.19;
  grid.position.y = -0.14;
  scene.add(grid);
  return {
    scene,
    repaints,
    panelFaces,
    guideParts,
    grid,
    bounds: new T.Box3().setFromObject(wood).getBoundingSphere(new T.Sphere()),
    wood,
    box,
    retain: () => {
      for (const geometry of sharedMeshes) meshUsers.set(geometry, (meshUsers.get(geometry) ?? 0) + 1);
    },
    dispose: () => {
      disposed = true;
      for (const geometry of sharedMeshes) {
        meshUsers.set(geometry, (meshUsers.get(geometry) ?? 1) - 1);
        // A replacement drawing can retain the same buffers after this cleanup.
        queueMicrotask(() => {
          if (meshUsers.get(geometry) !== 0) return;
          meshUsers.delete(geometry);
          geometry.dispose();
        });
      }
      wood.traverse((n) => {
        if (n instanceof T.LineSegments) {
          n.geometry.dispose();
          n.material.dispose();
        }
      });
      resources.forEach((r) => r.dispose());
      grid.dispose();
    },
  };
}
type Drawing = ReturnType<typeof drawing>;
function useDrawingResources(art: Drawing) {
  useEffect(() => {
    art.retain();
    return art.dispose;
  }, [art]);
}
function ViewPane({
  view,
  model,
  art,
  actions,
  focus,
  framing,
  hasViewportHeader = false,
  preserveOrbitOnFit = false,
}: {
  view: View;
  model: Scene;
  art: Drawing;
  actions: Actions;
  focus: number;
  framing?: T.Box3;
  hasViewportHeader?: boolean;
  preserveOrbitOnFit?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const heightOverlay = useRef<HTMLDivElement>(null);
  const heightProjection = useRef<() => {point: T.Vector2; axis: T.Vector2} | undefined>(() => undefined);
  const resizeOverlay = useRef<HTMLDivElement>(null);
  const bendOverlay = useRef<HTMLDivElement>(null);
  const faceLabel = useRef<HTMLSpanElement>(null);
  const lever = useRef<HTMLDivElement>(null);
  const rotateButton = useRef<HTMLButtonElement>(null);
  const [feedback, setFeedback] = useState('');
  const current = useRef({model, art, actions, framing});
  const repaint = useRef<() => void>(() => {}),
    fit = useRef<() => void>(() => {});
  const [unavailable, setUnavailable] = useState(false);
  useLayoutEffect(() => {
    current.current = {model, art, actions, framing};
    const draw = () => repaint.current();
    draw();
    art.repaints.add(draw);
    return () => {
      art.repaints.delete(draw);
    };
  }, [model, art, actions, framing]);
  useEffect(() => {
    const el = host.current!;
    let renderer: T.WebGLRenderer;
    try {
      renderer = new T.WebGLRenderer({antialias: true, alpha: true});
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.append(renderer.domElement);
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    const knob = rotateButton.current!;
    const arm = lever.current!;
    const orbit = view === 'Orbit';
    const camera = orbit
      ? new T.PerspectiveCamera(36, 1, 0.1, 12000)
      : new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 12000);
    const controls = new OrbitControls(camera, canvas);
    // Pointer handling is shared with selection and orbit, so the control
    // uses a detached event surface and receives normalized pointers below.
    const gizmo = new TransformControls(camera, document.createElement('div'));
    const pivot = new T.Object3D();
    const helper = gizmo.getHelper();
    // Every pane has its own camera and hit targets. Draw its gizmo separately
    // from the construction scene, which all panes share.
    const gizmoScene = new T.Scene();
    const flushGuides = new T.LineSegments(new T.BufferGeometry(),
      new T.LineBasicMaterial({color: 0x087d70, depthTest: false}));
    flushGuides.visible = false;
    gizmoScene.add(pivot, helper, flushGuides);
    const pivotOffset = new T.Vector3();
    let gizmoGesture: {
      pointer: number;
      id: string;
      cameraEnabled: boolean;
      initial: T.Quaternion;
      snap?: ReturnType<typeof translationSnaps>;
    } | undefined;
    gizmo.setSize(0.82);
    gizmo.setSpace('world');

    function gizmoPointer(event: PointerEvent) {
      const box = canvas.getBoundingClientRect();
      // TransformControls' detached pointer interface takes normalized coordinates.
      return {
        x: ((event.clientX - box.left) / box.width) * 2 - 1,
        y: 1 - ((event.clientY - box.top) / box.height) * 2,
        button: event.button,
      } as unknown as PointerEvent;
    }
    function syncGizmo() {
      const {actions} = current.current;
      const mode = actions.transformMode;
      const piece = editableSelection(true);
      const visible = !!piece && canTransformFreely(piece.part) && !!mode &&
        !actions.bendTools.editing && !actions.bendTools.draft && !actions.bendTools.placing;
      if (!visible && !gizmoGesture) {
        gizmo.detach();
        delete canvas.dataset.transformAxis;
        return;
      }
      if (!piece) return;
      if (!gizmoGesture) {
        if (mode === 'translate' || mode === 'rotate') gizmo.setMode(mode);
        const box = pathBounds(piece.designPaths);
        pivotOffset.set(box.x + box.w / 2, box.y + box.h / 2, -piece.part.thickness / 2);
        if (piece.part.kind === 'assembly') pivotOffset.set(0, 0, 0);
        piece.world.decompose(pivot.position, pivot.quaternion, pivot.scale);
        pivot.position.copy(pivotOffset.clone().applyMatrix4(piece.world));
      }
      if (gizmo.object !== pivot) gizmo.attach(pivot);
    }
    function startGizmo(event: PointerEvent) {
      const piece = editableSelection(true);
      if (!piece || !gizmo.object || event.button !== 0 || event.shiftKey) return false;
      const pointer = gizmoPointer(event);
      gizmo.pointerHover(pointer);
      if (!gizmo.axis) return false;
      helper.updateMatrixWorld(true);
      gizmo.pointerDown(pointer);
      if (!gizmo.dragging) return false;
      const {actions, model} = current.current;
      gizmoGesture = {
        id: piece.part.id, pointer: event.pointerId, cameraEnabled: controls.enabled, initial: pivot.quaternion.clone(),
        snap: gizmo.getMode() === 'translate' && actions.snap
          ? translationSnaps(model, piece.part, actions.hidden, pivot.position.clone(),
            gizmo.axis === 'E' ? 'XYZ' : (gizmo.axis ?? ''), screen, camera.getWorldDirection(new T.Vector3()))
          : undefined,
      };
      controls.enabled = false;
      canvas.focus({preventScroll: true});
      canvas.setPointerCapture(event.pointerId);
      event.stopImmediatePropagation();
      event.preventDefault();
      return true;
    }
    function moveGizmo(event: PointerEvent) {
      if (!gizmo.object) return false;
      const pointer = gizmoPointer(event);
      if (!gizmoGesture) {
        gizmo.pointerHover(pointer);
        canvas.dataset.transformAxis = gizmo.axis ?? '';
        render();
        return false;
      }
      if (gizmoGesture.pointer !== event.pointerId) return false;
      const {actions, model} = current.current;
      const piece = model.byId.get(gizmoGesture.id)!;
      gizmo.pointerMove(pointer);
      const rotating = gizmo.getMode() === 'rotate';
      const snapped = !event.altKey && gizmoGesture.snap?.(pivot.position);
      if (snapped) pivot.position.copy(snapped.position);
      const hadGuides = flushGuides.visible;
      const flush = snapped ? snapped.flush : undefined;
      flushGuides.visible = !!flush;
      if (flush) {
        flushGuides.geometry.dispose();
        flushGuides.geometry = new T.BufferGeometry().setFromPoints([...flush.edges, ...flush.outline]);
      }
      if (!rotating) setFeedback(snapped ? t(
        flush?.endAligned ? 'Flush with {name}, end aligned' : flush ? 'Flush with {name}' : 'Snapped to {name}',
        {name: t(snapped.name)},
      ) : '');
      if (rotating && actions.snap && !event.altKey) {
        const initial = gizmoGesture.initial;
        const delta = pivot.quaternion.clone().multiply(initial.clone().invert());
        const angle = 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), delta.w);
        const step = Math.PI / 4;
        const snapped = Math.round(angle / step) * step;
        if (Math.abs(snapped - angle) < T.MathUtils.degToRad(3) && Math.abs(Math.sin(angle / 2)) > 1e-8) {
          const axis = new T.Vector3(delta.x, delta.y, delta.z).normalize();
          pivot.quaternion.setFromAxisAngle(axis, snapped).multiply(initial);
        }
      }
      pivot.updateMatrixWorld(true);
      const world = pivot.matrixWorld.clone().multiply(
        new T.Matrix4().makeTranslation(-pivotOffset.x, -pivotOffset.y, -pivotOffset.z)
      );
      const change = relativePose({...piece, world},
        model.byId.get(positionParent(piece.part) ?? ''));
      if (Math.max(Math.abs(change.u), Math.abs(change.v), Math.abs(change.pose!.z)) <= 600) {
        const fields = rotating || !piece.part.pose
          ? change
          : {u: change.u, v: change.v, pose: {...piece.part.pose, z: change.pose!.z}};
        actions.onTransform(piece.part.id, fields, true);
      }
      if (flush || hadGuides) render();
      return true;
    }
    function finishGizmo(commit: boolean) {
      if (!gizmoGesture) return false;
      controls.enabled = gizmoGesture.cameraEnabled;
      gizmoGesture = undefined;
      flushGuides.visible = false;
      gizmo.pointerUp(null);
      delete canvas.dataset.transformAxis;
      setFeedback('');
      current.current.actions.onFinish(commit);
      render();
      return true;
    }
    controls.enableRotate = orbit;
    controls.enableZoom = true;
    controls.minDistance = 2;
    controls.maxDistance = 5000;
    controls.minZoom = 0.1;
    controls.maxZoom = 100;
    if (!orbit) {
      controls.mouseButtons.LEFT = T.MOUSE.PAN;
      controls.touches.ONE = T.TOUCH.PAN;
    }
    const direction =
      view === 'Top'
        ? new T.Vector3(0, 1, 0)
        : view === 'Front'
          ? new T.Vector3(0, 0, 1)
          : view === 'Left'
            ? new T.Vector3(-1, 0, 0)
            : new T.Vector3(0.55, 0.65, 1).normalize();
    if (view === 'Bend side view') {
      const piece = current.current.model.byId.get(current.current.actions.selected)!;
      const b =
        current.current.actions.bendTools.draft ??
        current.current.actions.bendTools.placing ??
        piece.part.bend;
      direction.set(b?.axis === 'Y' ? 1 : 0, b?.axis === 'Y' ? 0 : -1, 0).transformDirection(piece.world);
      camera.up.set(0, 0, 1).transformDirection(piece.world);
    }
    if (view === 'Top') camera.up.set(0, 0, -1);
    let span = 100;
    const viewDirection = new T.Vector3();
    const toScene = new T.Vector3();
    function editableSelection(includeBase = false) {
      const {actions, model} = current.current;
      const piece = model.byId.get(actions.selected);
      if (
        !piece ||
        actions.inspectOnly ||
        actions.editLocked ||
        actions.locked ||
        actions.previewWalls ||
        actions.placing ||
        actions.hidden.has(actions.selected) ||
        piece.part.owner !== actions.scope ||
        piece.part.layer ||
        (!includeBase && !piece.part.parent && !piece.part.pose && piece.part.kind !== 'assembly')
      )
        return;
      return piece;
    }
    function screen(point: T.Vector3) {
      point.project(camera);
      return new T.Vector2(((point.x + 1) * el.clientWidth) / 2, ((1 - point.y) * el.clientHeight) / 2);
    }
    function screenFrame(piece: Scene['pieces'][number]) {
      const p = piece.part;
      const reference = mountingFrame(current.current.model, p);
      const local = new T.Vector3()
        .setFromMatrixPosition(piece.world)
        .applyMatrix4(reference.clone().invert());
      local.set(p.u, p.v, local.z);
      const at = (u: number, v: number) =>
        screen(new T.Vector3(local.x + u, local.y + v, local.z).applyMatrix4(reference));
      const center = at(0, 0),
        u = at(1, 0).sub(center),
        v = at(0, 1).sub(center);
      return {center, u, v};
    }
    function dialAxes(frame: ReturnType<typeof screenFrame>) {
      const {u, v} = frame;
      // Edge-on, the projected circle collapses to a line. Use a face-on dial
      // for input while applying exactly the same mounting-axis rotation.
      return Math.abs(u.cross(v)) < 0.12 * Math.max(u.lengthSq(), v.lengthSq())
        ? {u: new T.Vector2(1, 0), v: new T.Vector2(0, 1)}
        : frame;
    }
    const handles = installResizeHandles(
      resizeOverlay.current!,
      canvas,
      camera,
      () => {
        const p = editableSelection(true);
        return p?.part.bend ||
          current.current.actions.bendTools.draft ||
          current.current.actions.bendTools.editing ||
          current.current.actions.bendTools.placing
          ? undefined
          : p;
      },
      () => current.current,
      () => !!drag || !!rotation || !!gizmoGesture,
      setFeedback
    );
    const bendHandles = installBendHandles(
      bendOverlay.current!,
      canvas,
      screen,
      () => {
        const {actions: a, model, art} = current.current;
        return {
          piece: editableSelection(true),
          model,
          wood: art.wood,
          hidden: a.hidden,
          snap: a.snap,
          tools: a.bendTools,
          change: a.onTransform,
          finish: a.onFinish,
        };
      },
      setFeedback,
      view === 'Bend side view'
    );
    heightProjection.current = () => {
      const tool = current.current.actions.axisTool;
      if (!tool) return;
      const point = screen(tool.top.clone()),
        axis = screen(tool.top.clone().add(tool.up)).sub(point);
      if (tool.distance) {
        if (axis.length() < 0.1) return;
        point.addScaledVector(axis.clone().normalize(), 30);
      }
      if (axis.length() < 0.1) axis.set(0, -Math.max(0.5, el.clientHeight / span));
      return {point, axis};
    };
    function renderHandle() {
      const heightButton = heightOverlay.current?.firstElementChild as HTMLButtonElement | null;
      const projection = heightProjection.current();
      if (heightButton) {
        heightButton.hidden = !projection;
        if (projection) {
          if (current.current.actions.axisTool?.distance) {
            const angle = Math.atan2(projection.axis.y, projection.axis.x);
            heightButton.style.setProperty('--axis-angle', angle + Math.PI / 2 + 'rad');
            const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
            heightButton.style.cursor = cursors[(Math.round(angle / (Math.PI / 4)) + 4) % 4];
          } else heightButton.style.removeProperty('cursor');
          heightButton.style.left = projection.point.x + 'px';
          heightButton.style.top = projection.point.y + 'px';
        }
      }
      const grips = [...handles.paint(), ...bendHandles.paint()];
      const piece = editableSelection();
      arm.hidden =
        !piece ||
        (canTransformFreely(piece.part) && !!current.current.actions.transformMode) ||
        !!current.current.actions.bendTools.placing ||
        current.current.actions.bendTools.editing ||
        !!current.current.actions.bendTools.draft;
      if (!piece || arm.hidden) return;
      const frame = screenFrame(piece);
      const axes = dialAxes(frame);
      const radians = T.MathUtils.degToRad(piece.part.angle);
      const heading = axes.u
        .clone()
        .multiplyScalar(Math.cos(radians))
        .addScaledVector(axes.v, Math.sin(radians));
      const bearing = Math.atan2(heading.y, heading.x);
      const direction = new T.Vector2(Math.cos(bearing), Math.sin(bearing));
      let radius = 42;
      while (grips.some((p) => p.distanceTo(frame.center.clone().addScaledVector(direction, radius)) < 22))
        radius += 22;
      arm.style.width = radius + 'px';
      arm.style.left = frame.center.x + 'px';
      arm.style.top = frame.center.y + 'px';
      arm.style.transform = 'rotate(' + bearing + 'rad)';
      knob.style.transform = 'translate(-50%, -50%) rotate(' + -bearing + 'rad)';
    }
    const render = () => {
      const {scene, bounds} = current.current.art;
      if (camera instanceof T.PerspectiveCamera && !bounds.isEmpty()) {
        // At cabinet scale a fixed 0.1 mm near plane loses depth precision as we zoom out.
        const centerDepth = toScene
          .subVectors(bounds.center, camera.position)
          .dot(camera.getWorldDirection(viewDirection));
        const near = T.MathUtils.clamp((centerDepth - bounds.radius) / 2, 0.1, 20);
        if (near !== camera.near) {
          camera.near = near;
          camera.updateProjectionMatrix();
        }
      }
      const {art, actions} = current.current;
      const panel = art.panelFaces.get(actions.selected);
      let label = '';
      if (panel && !actions.placing) {
        const towardCamera =
          camera instanceof T.PerspectiveCamera
            ? toScene
                .copy(camera.position)
                .sub(panel.center.clone().applyMatrix4(panel.group.matrix))
                .normalize()
            : camera.getWorldDirection(toScene).negate();
        const facing = towardCamera.dot(panel.normal);
        if (Math.abs(facing) < 0.035) label = t('Panel edge-on');
        else if (actions.previewSide === 'front' && facing < 0) label = t('Front face points away');
        else if (actions.previewSide === 'back' && facing > 0) label = t('Back face points away');
        else label = t(facing > 0 ? 'Front face toward you' : 'Back face toward you');
      }
      if (faceLabel.current && faceLabel.current.textContent !== label) faceLabel.current.textContent = label;
      syncGizmo();
      renderer.render(scene, camera);
      if (gizmo.object) {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(gizmoScene, camera);
        renderer.autoClear = true;
      }
      renderHandle();
    };
    repaint.current = render;
    function resize() {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      if (camera instanceof T.PerspectiveCamera) camera.aspect = w / h;
      else {
        camera.left = (-span * w) / h / 2;
        camera.right = -camera.left;
        camera.top = span / 2;
        camera.bottom = -span / 2;
      }
      camera.updateProjectionMatrix();
      render();
    }
    let fitted = false;
    fit.current = () => {
      if (orbit && fitted && preserveOrbitOnFit) direction.copy(camera.position).sub(controls.target).normalize();
      fitted = true;
      const b = current.current.framing ?? current.current.art.box;
      const center = b.getCenter(new T.Vector3()),
        size = b.getSize(new T.Vector3());
      const aspect = Math.max(0.1, el.clientWidth / Math.max(1, el.clientHeight));
      span =
        1.28 * Math.max(12, (view === 'Left' ? size.z : size.x) / aspect, view === 'Top' ? size.z : size.y);
      camera.zoom = 1;
      let distance = 2200;
      if (view === 'Bend side view') {
        const right = new T.Vector3().crossVectors(camera.up, direction).normalize();
        const extent = (axis: T.Vector3) =>
          Math.abs(size.x * axis.x) + Math.abs(size.y * axis.y) + Math.abs(size.z * axis.z);
        span = 1.18 * Math.max(12, extent(right) / aspect, extent(camera.up));
      }
      if (orbit) {
        const right = new T.Vector3().crossVectors(camera.up, direction).normalize(),
          up = direction.clone().cross(right);
        const tangent = Math.tan(Math.PI / 10);
        distance = 10;
        for (const x of [-0.5, 0.5])
          for (const y of [-0.5, 0.5])
            for (const z of [-0.5, 0.5]) {
              const v = new T.Vector3(size.x * x, size.y * y, size.z * z);
              distance = Math.max(
                distance,
                v.dot(direction) +
                  1.16 * Math.max(Math.abs(v.dot(right)) / (aspect * tangent), Math.abs(v.dot(up)) / tangent)
              );
            }
      }
      camera.position.copy(center).addScaledVector(direction, distance);
      controls.target.copy(center);
      controls.update();
      resize();
    };
    fit.current();
    controls.addEventListener('change', render);
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const ray = new T.Raycaster();
    function pointerRay(e: PointerEvent) {
      const b = canvas.getBoundingClientRect();
      ray.setFromCamera(
        new T.Vector2((2 * (e.clientX - b.left)) / b.width - 1, 1 - (2 * (e.clientY - b.top)) / b.height),
        camera
      );
      return ray;
    }
    type Drag = {
      id: string;
      pointer: number;
      plane: T.Plane;
      start: T.Vector3;
      inverse: T.Matrix4;
      u: number;
      v: number;
      parallel: boolean;
      moved: boolean;
      snaps?: ReturnType<typeof placementSnaps>;
      reach: number;
      px: number;
      py: number;
    };
    let drag: Drag | undefined;
    let rotation:
      | {
          id: string;
          pointer: number;
          angle: number;
          start: number;
          frame: ReturnType<typeof screenFrame>;
          snapAngle: ReturnType<typeof rotationStops>;
        }
      | undefined;
    function dialAngle(e: PointerEvent, frame: ReturnType<typeof screenFrame>) {
      const rect = canvas.getBoundingClientRect();
      const direction = new T.Vector2(e.clientX - rect.left, e.clientY - rect.top).sub(frame.center);
      if (direction.length() < 5) return;
      const {u, v} = dialAxes(frame);
      const sign = Math.sign(u.cross(v));
      return T.MathUtils.radToDeg(Math.atan2(sign * u.cross(direction), sign * direction.cross(v)));
    }
    function startRotation(e: PointerEvent) {
      const piece = editableSelection();
      if (!piece || e.button !== 0 || drag || rotation || handles.busy()) return;
      const frame = screenFrame(piece),
        start = dialAngle(e, frame);
      if (start === undefined) return;
      e.preventDefault();
      canvas.focus({preventScroll: true});
      rotation = {
        id: piece.part.id,
        pointer: e.pointerId,
        angle: piece.part.angle,
        start,
        frame,
        snapAngle: rotationStops(current.current.model, piece.part, current.current.actions.hidden),
      };
      knob.setPointerCapture(e.pointerId);
    }
    function turn(e: PointerEvent) {
      if (!rotation || rotation.pointer !== e.pointerId) return;
      const direction = dialAngle(e, rotation.frame);
      if (direction === undefined) return;
      const angle = rotation.angle + T.MathUtils.euclideanModulo(direction - rotation.start + 180, 360) - 180;
      const degrees =
        current.current.actions.snap && !e.altKey ? rotation.snapAngle(angle) : Math.round(angle * 10) / 10;
      current.current.actions.onTransform(rotation.id, {angle: degrees % 360}, true);
      setFeedback(Number((degrees % 360).toFixed(2)) + '°');
    }
    function keyDown(e: KeyboardEvent) {
      if (current.current.actions.previewWalls || current.current.actions.locked) return;
      if (e.key === 'Escape' && (bendHandles.cancel() || handles.cancel())) return;
      if (handles.busy() || bendHandles.busy()) return;
      if (e.key === 'Escape' && finishGizmo(false)) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape' && (drag || rotation)) {
        const handle = rotation ? knob : canvas,
          pointer = (rotation ?? drag)!.pointer;
        drag = rotation = undefined;
        if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
        current.current.actions.onFinish(false);
        setFeedback('');
        return;
      }
      const piece = editableSelection();
      if (
        !piece ||
        drag ||
        rotation ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
      )
        return;
      e.preventDefault();
      const {u, v} = screenFrame(piece);
      const delta = arrowDelta(e.key, u, v, e.shiftKey ? 5 : 1);
      current.current.actions.onTransform(
        piece.part.id,
        {
          u: limitPosition(piece.part.u + delta.u),
          v: limitPosition(piece.part.v + delta.v),
        },
        false
      );
    }
    // A native double-click targets the canvas. Check both picks so two neighboring
    // assemblies, a placement click or the end of a drag cannot count as opening one.
    let previousAssembly: string | undefined;
    let pressedAssembly: string | undefined;
    let lockedPress: {pointer: number; x: number; y: number} | undefined;
    let pressX = 0,
      pressY = 0;
    function openPicked(e: MouseEvent) {
      if (current.current.actions.previewWalls || current.current.actions.locked) return;
      if (
        e.button === 0 &&
        pressedAssembly &&
        previousAssembly === pressedAssembly &&
        !current.current.actions.placing
      ) {
        current.current.actions.onOpenAssembly(pressedAssembly);
      }
      previousAssembly = pressedAssembly = undefined;
    }
    function projected(e: PointerEvent, d: Drag) {
      const r = pointerRay(e);
      if (!d.parallel) return r.ray.intersectPlane(d.plane, new T.Vector3());
      const ndc = d.start.clone().project(camera),
        b = canvas.getBoundingClientRect();
      ndc.x += (2 * (e.clientX - d.px)) / b.width;
      ndc.y -= (2 * (e.clientY - d.py)) / b.height;
      return d.plane.projectPoint(ndc.unproject(camera), new T.Vector3());
    }
    function insertionStation(e: PointerEvent) {
      const {actions, art} = current.current;
      const template = actions.bendTools.placing,
        p = editableSelection(true);
      if (!template || !p) return;
      const hit = pointerRay(e)
        .intersectObjects(art.wood.children, true)
        .find(
          (h) => h.object instanceof T.Mesh && h.object.userData.id === p.part.id && !h.object.userData.veneer
        );
      if (!hit?.face || !hit.barycoord || !(hit.object instanceof T.Mesh)) return;
      const flat = hit.object.geometry.getAttribute('blankPosition');
      const key = template.axis === 'X' ? 'getX' : 'getY';
      const station = flat
        ? flat[key](hit.face.a) * hit.barycoord.x +
          flat[key](hit.face.b) * hit.barycoord.y +
          flat[key](hit.face.c) * hit.barycoord.z
        : hit.point.clone().applyMatrix4(p.world.clone().invert())[template.axis === 'X' ? 'x' : 'y'];
      const range = straightInterval(p, {...template, start: station});
      if (range && station > range.low + 0.001 && station < range.high - 0.001) return station;
    }
    function leave() {
      if (gizmo.object && !gizmoGesture && gizmo.axis) {
        gizmo.axis = null;
        delete canvas.dataset.transformAxis;
        render();
      }
      if (current.current.actions.bendTools.placing) current.current.actions.bendTools.hover(undefined);
    }
    function placeOnFace(a: Actions, hit: T.Intersection, piece: Scene['pieces'][number]) {
      const tri = hit.face;
      if (!tri) return;
      const flat = hit.object instanceof T.Mesh && hit.object.geometry.getAttribute('blankPosition');
      if (flat && hit.barycoord) {
        const vertices = [tri.a, tri.b, tri.c].map((k) => new T.Vector3().fromBufferAttribute(flat, k));
        if (Math.max(...vertices.map((v) => v.z)) - Math.min(...vertices.map((v) => v.z)) > 0.001) return;
        const pt = new T.Vector3();
        vertices.forEach((v, i) => pt.addScaledVector(v, hit.barycoord!.getComponent(i)));
        a.onPlace({
          parent: piece.part.id,
          u: pt.x,
          v: pt.y,
          face: pt.z < -piece.part.thickness / 2 ? 1 : -1,
        });
      } else {
        if (Math.abs(tri.normal.z) < 0.99) return;
        const pt = hit.point.clone().applyMatrix4(piece.world.clone().invert());
        a.onPlace({parent: piece.part.id, u: pt.x, v: pt.y, face: tri.normal.z < 0 ? 1 : -1});
      }
    }
    function down(e: PointerEvent) {
      const {actions: a, model: m, art: d} = current.current;
      if (a.inspectOnly || a.previewWalls) return;
      if (a.locked) {
        // Leave the entire gesture to OrbitControls, even over opaque geometry.
        lockedPress = e.button === 0 && e.isPrimary && (!a.placing || a.pickingGlue) &&
          !a.bendTools.placing && !a.bendTools.draft && !a.bendTools.editing
          ? {pointer: e.pointerId, x: e.clientX, y: e.clientY} : undefined;
        return;
      }
      if (!a.pickingGlue && startGizmo(e)) return;
      previousAssembly = pressedAssembly;
      pressedAssembly = undefined;
      pressX = e.clientX;
      pressY = e.clientY;
      if (e.button !== 0 || drag || rotation || handles.busy() || e.shiftKey) return;
      canvas.focus({preventScroll: true});
      if (a.bendTools.placing) {
        e.stopImmediatePropagation();
        const at = insertionStation(e);
        if (at !== undefined) a.bendTools.place(at);
        return;
      }
      if (a.bendTools.draft) {
        e.stopImmediatePropagation();
        return;
      }
      const hit = pointerRay(e)
        .intersectObjects(d.wood.children, true)
        .find((h) => h.object.userData.pickId);
      if (!hit) return;
      if (a.onSelectJoinTarget && (e.ctrlKey || e.metaKey) && !a.placing && !a.bendTools.editing) {
        e.stopImmediatePropagation();
        a.onSelectJoinTarget(hit.object.userData.pickId);
        return;
      }
      const piece = m.byId.get(hit.object.userData.id)!;
      if (
        !a.placing &&
        piece.part.id === a.selected &&
        piece.part.bend &&
        hit.face &&
        hit.barycoord &&
        hit.object instanceof T.Mesh
      ) {
        const flat = hit.object.geometry.getAttribute('blankPosition');
        if (flat) {
          const key = piece.part.bend.axis === 'X' ? 'getX' : 'getY';
          const value =
            flat[key](hit.face.a) * hit.barycoord.x +
            flat[key](hit.face.b) * hit.barycoord.y +
            flat[key](hit.face.c) * hit.barycoord.z;
          const index = panelBends(piece.part.bend).findIndex((b) => {
            const [lo, hi] = bendRange(b, piece.part.thickness);
            return value >= lo && value <= hi;
          });
          if (index >= 0) {
            e.stopImmediatePropagation();
            a.bendTools.editCurve(index);
            return;
          }
        }
      }
      if (a.placing) {
        e.stopImmediatePropagation();
        placeOnFace(a, hit, piece);
        return;
      }
      const picked = m.byId.get(hit.object.userData.pickId)!;
      if (picked.part.kind === 'assembly' || isPlaceholder(picked.part)) pressedAssembly = picked.part.id;
      else if (m.joinery) pressedAssembly = picked.part.owner ?? undefined;
      if (a.onSelectPanel && (piece.part.kind === 'panel' || piece.part.kind === 'shelf')) {
        a.onSelectPanel(piece.part.id);
        if (picked.part.id !== piece.part.id) return;
      } else a.onSelect(picked.part.id);
      if (picked.part.layer) return;
      if (!positionParent(picked.part) && picked.part.kind !== 'assembly' && !picked.part.pose) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const reference = mountingFrame(m, picked.part);
      const axes = screenFrame(picked);
      const normal = new T.Vector3(0, 0, 1).transformDirection(reference);
      drag = {
        id: picked.part.id,
        pointer: e.pointerId,
        moved: false,
        snaps: a.snap ? placementSnaps(m, picked.part, a.hidden) : undefined,
        reach: Math.min(3, 7 / Math.max(axes.u.length(), axes.v.length(), 0.001)),
        plane: new T.Plane().setFromNormalAndCoplanarPoint(normal, hit.point),
        start: hit.point.clone(),
        inverse: reference.clone().invert(),
        u: picked.part.u,
        v: picked.part.v,
        px: e.clientX,
        py: e.clientY,
        parallel: Math.abs(normal.dot(ray.ray.direction)) < 0.055,
      };
      canvas.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (current.current.actions.locked) {
        if (lockedPress?.pointer === e.pointerId &&
          Math.hypot(e.clientX - lockedPress.x, e.clientY - lockedPress.y) > 3) lockedPress = undefined;
        return;
      }
      if (moveGizmo(e)) return;
      const tools = current.current.actions.bendTools;
      if (tools.placing) {
        tools.hover(insertionStation(e));
        return;
      }
      if (Math.hypot(e.clientX - pressX, e.clientY - pressY) > 3) pressedAssembly = undefined;
      if (!drag || drag.pointer !== e.pointerId) return;
      // Preserve a small click tolerance before committing a positional edit.
      if (!drag.moved && Math.hypot(e.clientX - drag.px, e.clientY - drag.py) < 3) return;
      drag.moved = true;
      const pt = projected(e, drag);
      if (!pt) return;
      const delta = pt.applyMatrix4(drag.inverse).sub(drag.start.clone().applyMatrix4(drag.inverse));
      const snapped = !e.altKey && drag.snaps ? drag.snaps(delta.x, delta.y, drag.reach) : undefined;
      const u = snapped?.u ?? Math.round((drag.u + delta.x) * 10) / 10;
      const v = snapped?.v ?? Math.round((drag.v + delta.y) * 10) / 10;
      current.current.actions.onTransform(drag.id, {u: limitPosition(u), v: limitPosition(v)}, true);
      setFeedback(snapped ? t('Snapped to {name}', {name: t(snapped.name)}) : '');
    }
    function finish(e: PointerEvent) {
      if (lockedPress?.pointer === e.pointerId) {
        const {actions: a, model: m, art} = current.current;
        const {x, y} = lockedPress;
        lockedPress = undefined;
        if (a.locked && e.type === 'pointerup' && Math.hypot(e.clientX - x, e.clientY - y) <= 3) {
          const hit = pointerRay(e).intersectObjects(art.wood.children, true).find(h => h.object.userData.pickId);
          if (hit) {
            const piece = m.byId.get(hit.object.userData.id);
            if (a.pickingGlue && piece) {
              placeOnFace(a, hit, piece);
              return;
            }
            const panel = piece?.part;
            if (a.onSelectPanel && (panel?.kind === 'panel' || panel?.kind === 'shelf')) a.onSelectPanel(panel.id);
            else a.onSelect(hit.object.userData.pickId);
          }
        }
        return;
      }
      if (gizmoGesture?.pointer === e.pointerId && finishGizmo(e.type === 'pointerup')) return;
      if ((rotation ?? drag)?.pointer !== e.pointerId) return;
      rotation = undefined;
      setFeedback('');
      if (e.type !== 'pointerup') pressedAssembly = undefined;
      drag = undefined;
      current.current.actions.onFinish(e.type === 'pointerup');
    }
    knob.addEventListener('pointerdown', startRotation);
    knob.addEventListener('pointermove', turn);
    knob.addEventListener('pointerup', finish);
    knob.addEventListener('pointercancel', finish);
    knob.addEventListener('lostpointercapture', finish);
    canvas.addEventListener('keydown', keyDown);
    canvas.addEventListener('dblclick', openPicked);
    canvas.addEventListener('pointerdown', down, true);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('lostpointercapture', finish);
    return () => {
      bendHandles.dispose();
      handles.dispose();
      if (drag || rotation) current.current.actions.onFinish(false);
      knob.removeEventListener('pointerdown', startRotation);
      knob.removeEventListener('pointermove', turn);
      knob.removeEventListener('pointerup', finish);
      knob.removeEventListener('pointercancel', finish);
      knob.removeEventListener('lostpointercapture', finish);
      canvas.removeEventListener('keydown', keyDown);
      observer.disconnect();
      if (gizmoGesture) current.current.actions.onFinish(false);
      helper.removeFromParent();
      pivot.removeFromParent();
      flushGuides.removeFromParent();
      flushGuides.geometry.dispose();
      flushGuides.material.dispose();
      gizmo.dispose();
      controls.dispose();
      canvas.removeEventListener('dblclick', openPicked);
      canvas.removeEventListener('pointerdown', down, true);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointerup', finish);
      canvas.removeEventListener('pointercancel', finish);
      canvas.removeEventListener('lostpointercapture', finish);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      repaint.current = () => {};
      fit.current = () => {};
    };
  }, [view, preserveOrbitOnFit]);
  useEffect(() => fit.current(), [focus, framing]);
  return (
    <section
      className="scene-pane"
      data-place-bend={actions.bendTools.placing ? true : undefined}
      aria-label={t(view)}
    >
      <div className="scene-canvas" ref={host} />
      <div ref={heightOverlay}>
        <AxisGrip feedback={setFeedback} tool={actions.axisTool} project={() => heightProjection.current()} />
      </div>
      <div className="assembly-resize" ref={resizeOverlay}>
        {resizeGrips.map((g) => (
          <button
            key={g.label}
            type="button"
            className="assembly-resize-grip"
            aria-label={t(g.label)}
            title={t(g.label)}
            tabIndex={-1}
            hidden
          />
        ))}
      </div>
      <div ref={bendOverlay} className="assembly-resize bend-overlay">
        <svg aria-hidden="true">
          <path className="bend-section" />
          <path className="bend-moving-side" fillRule="evenodd" />
          <path className="bend-band-preview" fillRule="evenodd" />
          {(['startLine', 'endLine'] as const).map((g) => (
            <g key={g}>
              <line data-boundary={g} />
              <line className="bend-station-hit" data-boundary={g} data-grip={g} />
            </g>
          ))}
          {Object.keys(bendGrips).map((g) => (
            <line key={g} data-leader={g} className="bend-leader" />
          ))}
        </svg>
        {(Object.entries(bendGrips) as [BendGrip, string][]).map(([g, label]) => (
          <button
            type="button"
            className={'bend-handle bend-' + g}
            key={g}
            data-grip={g}
            aria-label={t(label)}
            title={t(label)}
            hidden
          >
            {
              {
                first: '',
                last: '',
                curve: '⌒',
                startLine: '↔',
                endLine: '↔',
                radius: 'R',
                startAngle: '↻',
                endAngle: '↻',
              }[g]
            }
          </button>
        ))}
        <form className="bend-exact" hidden>
          <label>
            <span />
            <input type="number" step="any" required />
          </label>
          <button>{t('Apply')}</button>
        </form>
      </div>
      <div ref={lever} className="assembly-rotation" hidden>
        <button
          ref={rotateButton}
          type="button"
          className="assembly-rotation-knob"
          tabIndex={-1}
          title={t('Drag to rotate around the mounting surface normal')}
          aria-label={t('Rotate selected part')}
        >
          ↻
        </button>
      </div>
      {feedback && <span className="assembly-snap-feedback">{feedback}</span>}
      <div className="pane-label" data-viewport-header={hasViewportHeader || undefined}>
        {!hasViewportHeader && t(view)}
        <span className="pane-face-label" ref={faceLabel} />
      </div>
      {unavailable && <p className="view-error">{t('3D preview needs WebGL.')}</p>}
    </section>
  );
}
const inspectionActions: Actions = {
  inspectOnly: true, selected: '', scope: null, placing: false, snap: false, hidden: new Set(),
  bendTools: {
    editing: false, index: 0, place: () => {}, hover: () => {}, editCurve: () => {}, created: () => {}, flattened: () => {},
  },
  onSelect: () => {}, onOpenAssembly: () => {}, onPlace: () => {}, onTransform: () => {}, onFinish: () => {},
};

export function PlaceholderOrbit({part}: {part: Part}) {
  const model = useMemo(() => {
    const display = part.fastener === 'screw' ? {...part, pose: {z: 0, tiltX: 180, tiltY: 0}} : part;
    return compile({version: 1, parts: [display], stockFits: []});
  }, [part]);
  const texture = useMemo(() => stockTexture(100), []);
  const art = useMemo(() => {
    const preview = drawing(model, texture, null, inspectionActions.hidden, false, false);
    preview.grid.visible = false;
    return preview;
  }, [model, texture]);
  useEffect(() => () => texture.dispose(), [texture]);
  useDrawingResources(art);
  return <ViewPane view="Orbit" model={model} art={art} actions={inspectionActions} focus={0}
    framing={art.box} hasViewportHeader preserveOrbitOnFit />;
}

export function VerificationOrbit({model, pieces, colors, placed, moving, blockers, offset, progress, frameParts, fitRevision}: {
  model: Scene;
  pieces: Scene['pieces'];
  colors?: Map<string, string>;
  placed: string[];
  moving: string[];
  blockers: string[];
  offset: [number, number, number];
  progress: number;
  frameParts: string[];
  fitRevision: number;
}) {
  const texture = useMemo(() => stockTexture(100), []);
  useEffect(() => () => texture.dispose(), [texture]);
  const art = useMemo(() => {
    const byId = new Map(model.byId);
    for (const piece of pieces) byId.set(piece.part.id, piece);
    return drawing({...model, solids: pieces, byId, issues: []}, texture, null, new Set(), false, false, true);
  }, [model, pieces, texture]);
  useDrawingResources(art);
  const framing = useMemo(() => {
    const box = new T.Box3();
    for (const id of frameParts) {
      const part = art.guideParts.get(id);
      if (part) box.union(part.bounds);
    }
    return box.isEmpty() ? art.box : box;
  }, [art, frameParts]);
  useLayoutEffect(() => {
    const installed = new Set(placed), active = new Set(moving), blocked = new Set(blockers);
    const translation = new T.Vector3(...offset).multiplyScalar(1 - progress);
    for (const [id, entry] of art.guideParts) {
      entry.group.visible = installed.has(id) || active.has(id);
      entry.group.position.copy(entry.origin);
      if (active.has(id)) entry.group.position.add(translation);
      const map = colors ? null : texture;
      if (entry.face.map !== map) {
        entry.face.map = map;
        entry.face.needsUpdate = true;
      }
      const color = blocked.has(id) ? '#c54838' : colors?.get(id) ?? (active.has(id) ? '#53a8b7' : entry.stock);
      entry.face.color.set(color);
      entry.face.emissive.copy(entry.face.color);
      entry.face.emissiveIntensity = colors && active.has(id) ? 0.22 : 0;
      entry.edge.color.copy(entry.face.color).multiplyScalar(0.5);
    }
    for (const draw of art.repaints) draw();
  }, [art, colors, placed, moving, blockers, offset, progress, texture]);
  return <div className="assembly-viewports"><div className="pane-grid single">
    <ViewPane view="Orbit" model={model} art={art} actions={inspectionActions} focus={fitRevision} framing={framing} />
  </div></div>;
}

export function Views({
  viewports,
  constructionActions,
  renderDesign,
  onPickDesignPanel,
  focusDistance,
  focusWallHeight,
  wallHeight,
  curveIndex,
  onCurveIndex,
  project,
  onWalls,
  onHeight,
  model: sourceModel,
  actions,
  revision,
  hidden,
  translucent,
  onTranslucent,
  showInlays,
  onShowInlays,
  previewSide,
  previewOpening,
}: {
  viewports: ReturnType<typeof useViewportLayout>;
  constructionActions: HTMLElement | null;
  renderDesign: (preview: (value: ViewportDesignPreview | null) => void, fitRevision: number, snap: boolean) => ReactNode;
  onPickDesignPanel: (id: string) => void;
  focusDistance: () => void;
  focusWallHeight: () => void;
  wallHeight?: ReturnType<typeof assemblyHeight>;
  curveIndex: number;
  onCurveIndex: (i: number) => void;
  hidden: Set<string>;
  translucent: boolean;
  onTranslucent: (value: boolean) => void;
  showInlays: boolean;
  onShowInlays: (value: boolean) => void;
  previewSide?: PanelSide;
  previewOpening?: Paths;
  project: Project;
  onWalls: (project: Project, id: string) => void;
  onHeight: (ids: Set<string>, value: number, gesture: boolean) => void;
  model: Scene;
  actions: Omit<Actions, 'snap' | 'hidden' | 'bendTools' | 'transformMode'>;
  revision: number;
}) {
  const {layout, expanded, setExpanded, designRequest} = viewports;
  const [designPreview, setDesignPreview] = useState<ViewportDesignPreview | null>(null);
  const [transformMode, setTransformMode] = useState<TransformMode>('translate'),
    [snap, setSnap] = useState(true),
    [focus, setFocus] = useState(0);
  const [tool, setTool] = useState<{
    id: string;
    stage: 'line' | 'fold' | 'edit';
    draft?: Bend;
    profile: boolean;
    index?: number;
    hover?: number;
  } | null>(null);
  const selectedPiece = sourceModel.byId.get(actions.selected);
  const [wallDraft, setWallDraft] = useState<{
    floor: string;
    source: Project;
    height: number;
    seam: number;
    splits: number[];
    inset: number;
  } | null>(null);
  const draft =
    wallDraft?.floor === actions.selected &&
    wallDraft.source === project &&
    !actions.placing &&
    !hidden.has(actions.selected)
      ? wallDraft
      : null;
  const splits = draft?.splits;
  const seam = draft?.seam;
  const inset = draft?.inset;
  const generated = useMemo(() => {
    if (seam === undefined || !selectedPiece) return;
    try {
      return {value: createWalls(project, selectedPiece, seam, splits, inset)};
    } catch (error) {
      return {error: error instanceof Error ? error.message : String(error)};
    }
  }, [project, selectedPiece, seam, splits, inset]);
  const built = generated?.value;
  const preview = useMemo(
    () =>
      built && draft
        ? resizeAssemblyHeight(
            built.project,
            new Set(built.project.parts.filter((p) => p.owner === built.group.id).map((p) => p.id)),
            draft.height
          )
        : undefined,
    [built, draft?.height]
  );
  const panelPreview = designPreview?.source === sourceModel ? designPreview.model : sourceModel;
  const model = useMemo(() => preview ? compile(preview) : panelPreview, [preview, panelPreview]);
  const height = useMemo(
    () => built ? assemblyHeight(model, built.group.id) : wallHeight,
    [model, built, wallHeight]
  );
  const draftHeightField = useRef<HTMLDivElement>(null);
  const heightTool: AxisTool | undefined =
    height && !actions.placing && !hidden.has(actions.selected)
      ? {
          ...height,
          label: 'Drag wall height',
          stops: snap ? () => wallHeightStops(model, height, hidden) : undefined,
          change: (value, gesture) => {
            if (value < height.min || value > 600 || !Number.isFinite(value)) return;
            if (draft) setWallDraft({...draft, height: value});
            else onHeight(height.ids, value, gesture);
          },
          finish: (commit, original) => {
            if (draft) {
              if (!commit) setWallDraft({...draft, height: original});
            } else actions.onFinish(commit);
          },
          focusInput: draft ? () => {
            const input = draftHeightField.current?.querySelector('input');
            input?.focus();
            input?.select();
          } : focusWallHeight,
        }
      : undefined;
  useEffect(() => {
    setWallDraft(null);
  }, [actions.selected, actions.scope, actions.placing, project]);
  useEffect(() => {
    if (!draft) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setWallDraft(null);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [!!draft]);
  const missingJoint =
    built && model.pieces.some(p => p.part.owner === built.group.id && (project.joinery === 'overlap'
      ? !model.overlaps.some(j => [j.a.part.id, j.b.part.id].includes(p.part.id) &&
        [j.a.part.id, j.b.part.id].includes(built.group.parent!))
      : !p.tabs.some(tab => tab.some(v => v.Y > 0.01))));
  const [splitAt, setSplitAt] = useState(50);
  const eligible =
    selectedPiece &&
    !actions.editLocked &&
    !!selectedPiece.designPaths.length &&
    ['panel', 'shelf'].includes(selectedPiece.part.kind) &&
    !selectedPiece.part.layer &&
    selectedPiece.part.owner === actions.scope &&
    !hidden.has(actions.selected) &&
    !actions.placing;
  const mode = eligible && tool?.id === actions.selected ? tool : null;
  useEffect(() => setTool(null), [actions.selected, actions.scope, actions.placing, designRequest]);
  const bands = panelBends(selectedPiece?.part.bend);
  const index =
    mode?.stage === 'fold' || mode?.stage === 'line'
      ? mode.index!
      : Math.min(curveIndex, Math.max(0, bands.length - 1));
  const editCurve = (profile = false, i = index) => {
    onCurveIndex(i);
    setTool({id: actions.selected, stage: 'edit', profile});
  };
  function startBend() {
    if (!selectedPiece) return;
    const source = bands[index] ?? bands[0];
    const draft: Bend = source
      ? {...source, angle: 0}
      : {
          axis: 'X',
          reverse: false,
          angle: 0,
          start: 0,
          radius: Math.max(1, Math.min(25, selectedPiece.part.width / 4 - selectedPiece.part.thickness / 2)),
          pitch: 2.5,
          slit: 12,
          bridge: 2,
        };
    setTool({id: actions.selected, stage: 'line', index: bands.length, profile: !!mode?.profile, draft});
  }
  useEffect(() => {
    if (mode?.stage !== 'line' && mode?.stage !== 'fold') return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTool(null);
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [mode?.stage]);
  const bendTools: BendTools = {
    index,
    editing: mode?.stage === 'edit',
    placing: mode?.stage === 'line' ? mode.draft : undefined,
    station: mode?.hover,
    hover: (at) => setTool((old) => (old?.stage === 'line' && old.hover !== at ? {...old, hover: at} : old)),
    place: (at) =>
      setTool((old) =>
        old?.draft && old.stage === 'line' ? {...old, stage: 'fold', draft: {...old.draft, start: at}} : old
      ),
    draft: mode?.stage === 'fold' ? mode.draft : undefined,
    editCurve: (i) => editCurve(!!mode?.profile, i ?? index),
    created: () => editCurve(!!mode?.profile),
    flattened: () => setTool(null),
  };
  const texture = useMemo(() => stockTexture(100), []);
  useEffect(() => () => texture.dispose(), [texture]);
  const art = useMemo(
    () => drawing(model, texture, actions.scope, hidden, translucent, showInlays),
    [model, texture, actions.scope, hidden, translucent, showInlays]
  );
  useDrawingResources(art);
  const part = selectedPiece?.part;
  const freeTransform = part && canTransformFreely(part) && (project.joinery === 'overlap' || !!part.pose);
  const distanceTool: AxisTool | undefined =
    selectedPiece && part && part.owner === actions.scope && !part.layer &&
    (part.pose || (part.parent && (isPlaceholder(part) || (part.flat && !part.glue)))) &&
    !mode && !draft && !actions.placing && !hidden.has(part.id)
      ? {
          label: part.pose ? 'Move along reference Z' : part.protrusion === undefined ? 'Drag distance from face' : 'Drag to adjust protrusion',
          distance: true,
          height: part.pose?.z ?? part.protrusion ?? part.clearance,
          max: part.protrusion === undefined ? 600 : part.thickness,
          min: part.pose ? -600 : 0,
          top: new T.Vector3(0, 0, part.protrusion === undefined ? 0 : -part.thickness).applyMatrix4(selectedPiece.world),
          up: new T.Vector3(0, 0, part.pose ? 1 : -part.face).transformDirection(mountingFrame(model, part)),
          change: (value, gesture) => actions.onTransform(part.id, part.pose ? {pose: {...part.pose, z: value}} : part.protrusion === undefined ? {clearance: value} : {protrusion: value}, gesture),
          finish: actions.onFinish,
          focusInput: focusDistance,
          stops: snap ? () => faceDistanceStops(model, art.wood, part, hidden) : undefined,
        }
      : undefined;
  const activeArt = useMemo(() => {
    const selected = model.byId.get(actions.selected)?.part;
    const assemblyMembers = model.joinery && selected?.kind === 'assembly'
      ? descendants(model.pieces.map(piece => piece.part), selected.id) : undefined;
    art.wood.traverse((node) => {
      if (node instanceof T.Mesh && node.userData.id && !node.userData.veneer) {
        const highlighted = node.userData.pickId === actions.selected || assemblyMembers?.has(node.userData.pickId) ||
          (!!actions.joinTarget && node.userData.pickId === actions.joinTarget);
        for (const mat of node.material as T.MeshStandardMaterial[])
          mat.emissive.setHex(highlighted ? 0x302813 : 0);
        if (highlighted && !node.children.length) {
          const border = new T.LineSegments(
            new T.EdgesGeometry(node.geometry, 35),
            new T.LineBasicMaterial({color: 0x336d60})
          );
          border.raycast = () => {};
          node.add(border);
        }
        for (const child of node.children) child.visible = highlighted;
      }
    });
    return art;
  }, [art, model, actions.selected, actions.joinTarget]);
  useLayoutEffect(() => {
    if (!designPreview || designPreview.source !== sourceModel || !selectedPiece) return;
    const {side, highlight} = designPreview;
    const group = art.panelFaces.get(actions.selected)?.group;
    if (!group || !highlight.length) return;
    const p = selectedPiece.part;
    const depth = side === 'front' ? -p.thickness - 0.08 : 0.08;
    const line = new T.LineSegments(
      new T.BufferGeometry().setFromPoints(surfaceSegments(highlight, depth, p)),
      new T.LineBasicMaterial({color: 0x008a79})
    );
    group.add(line);
    for (const repaint of art.repaints) repaint();
    return () => {
      group.remove(line);
      line.geometry.dispose();
      line.material.dispose();
      for (const repaint of art.repaints) repaint();
    };
  }, [art, designPreview, sourceModel, selectedPiece, actions.selected]);
  useLayoutEffect(() => {
    if (!built || !selectedPiece) return;
    const points: T.Vector3[] = [];
    const edge = (start: T.Vector3, end: T.Vector3) => points.push(start, end);
    for (const wall of model.pieces.filter((p) => p.part.owner === built.group.id)) {
      const p = wall.part;
      const at = (x: number, y: number, z: number) =>
        (p.bend ? foldedPoint(x, y, z, p.bend, p.thickness) : new T.Vector3(x, y, z)).applyMatrix4(
          wall.world
        );
      // Show the closing edges and the actual tabs below the seating plane.
      edge(at(-p.width / 2, 0, 0), at(-p.width / 2, -p.height, 0));
      for (const path of wall.tabs)
        path.forEach((v, i) => {
          const next = path[(i + 1) % path.length];
          edge(at(v.X, v.Y, 0), at(next.X, next.Y, 0));
        });
    }
    const geometry = new T.BufferGeometry().setFromPoints(points);
    const material = new T.LineBasicMaterial({color: 0x147b73, depthTest: false, depthWrite: false});
    const lines = new T.LineSegments(geometry, material);
    lines.renderOrder = 5;
    art.scene.add(lines);
    for (const repaint of art.repaints) repaint();
    return () => {
      art.scene.remove(lines);
      geometry.dispose();
      material.dispose();
    };
  }, [art, model, built, selectedPiece]);
  useLayoutEffect(() => {
    const panel = art.panelFaces.get(actions.selected);
    if (!previewSide || !panel) return;
    const piece = model.byId.get(actions.selected)!;
    const {part} = piece;
    const overlay = new T.Group();
    overlay.applyMatrix4(panel.group.matrix);
    const depth = previewSide === 'front' ? -part.thickness - 0.08 : 0.08;
    const geometry = previewOpening
      ? new T.BufferGeometry().setFromPoints(surfaceSegments(
        previewOpening.map(ring => [...ring, ring[0]]), depth, part
      ))
      : veneerGeometry(panelFacePaths(piece, previewSide), previewSide, part.thickness, part.bend,
        piece.wrapCorrection?.[previewSide]);
    const material = previewOpening
      ? new T.LineBasicMaterial({color: 0x008a79, depthTest: false, depthWrite: false})
      : new T.MeshBasicMaterial({
        color: 0x00bca3,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -12,
      });
    const highlight = material instanceof T.LineBasicMaterial
      ? new T.LineSegments(geometry, material) : new T.Mesh(geometry, material);
    highlight.renderOrder = 3;
    overlay.add(highlight);
    const sign = previewSide === 'front' ? -1 : 1;
    const origin = panel.center.clone();
    origin.z = sign < 0 ? -part.thickness : 0;
    const length = T.MathUtils.clamp(panel.size * 0.22, 5, 45);
    const direction = new T.Vector3(0, 0, sign);
    if (part.bend) {
      const tip = foldedPoint(origin.x, origin.y, origin.z + sign, part.bend, part.thickness);
      origin.copy(foldedPoint(origin.x, origin.y, origin.z, part.bend, part.thickness));
      direction.subVectors(tip, origin).normalize();
    }
    const arrow = new T.ArrowHelper(direction, origin, length, 0x087d70, length * 0.25, length * 0.14);
    for (const lines of [arrow.line, arrow.cone]) {
      (lines.material as T.Material).depthTest = false;
      (lines.material as T.Material).depthWrite = false;
      lines.renderOrder = 4;
    }
    overlay.add(arrow);
    art.scene.add(overlay);
    for (const repaint of art.repaints) repaint();
    return () => {
      art.scene.remove(overlay);
      geometry.dispose();
      material.dispose();
      arrow.dispose();
      for (const repaint of art.repaints) repaint();
    };
  }, [art, model, actions.selected, previewSide, previewOpening]);
  const collisions = model.issues.filter(issue => issue.other);
  const selectedCollision = (issue: Scene['issues'][number]) =>
    issue.id === actions.selected || issue.other === actions.selected;
  const collision = collisions.find(issue => issue.veneerFace && selectedCollision(issue)) ??
    collisions.find(selectedCollision) ?? collisions[0];
  const placementIssue = selectedPiece?.part.protrusion !== undefined
    ? model.issues.find(i => i.id === actions.selected && !i.other && !i.clearance)
    : undefined;
  const paneViews = viewports.views[layout];
  const visiblePanes = expanded === null ? paneViews.map((_, i) => i) : [expanded];
  const hasDesign = visiblePanes.some(index => paneViews[index] === 'Design');
  const gridLayout = mode?.profile || expanded !== null || layout === 'One view' ? 'single' :
    layout === 'Two views' ? 'two' : 'four';
  const ratios = {'--viewport-width': viewports.split.width + '%', '--viewport-height': viewports.split.height + '%'} as CSSProperties;
  return (
    <div className="scene-views">
      {constructionActions && createPortal(<>
        {eligible && !mode && !draft && !selectedPiece.part.bend && (
          <button
            onClick={() =>
              setWallDraft({floor: actions.selected, source: project, height: 35, seam: 0, splits: [], inset: 0})
            }
          >
            {t('Extrude walls')}
          </button>
        )}
        {eligible && !draft && (!mode || mode.stage === 'edit') && (
          <button onClick={startBend}>{t('Add bend')}</button>
        )}
      </>, constructionActions)}
      <div className="scene-tools">
        <select aria-label={t('Viewport layout')} value={layout} onChange={event => {
          if (mode?.profile) setTool({...mode, profile: false});
          setExpanded(null);
          viewports.setLayout(event.target.value as ViewportLayout);
        }}>
          {viewportLayouts.map(value => <option key={value} value={value}>{t(value)}</option>)}
        </select>
        <button type="button" className="scene-transform-mode"
          title={t('Cycle viewport mode: Move, Rotate, Locked')}
          onClick={() => setTransformMode(mode => transformModes[(transformModes.indexOf(mode) + 1) % transformModes.length])}>
          {t(transformLabels[transformMode])}
        </button>
        <ProjectButton icon="snap" label={t('Snap')}
          tooltip={t('Align nearby edges and corners. Hold Alt to drag freely.')}
          pressed={snap} onClick={() => setSnap(!snap)} />
        <ProjectButton icon="translucent" label={t('Show hidden parts translucently')}
          tooltip={t('Show hidden parts as translucent guides.')}
          pressed={translucent} onClick={() => onTranslucent(!translucent)} />
        <ProjectButton icon="inlays" label={t('Show inlay designs')}
          tooltip={t('Preview InlayFit designs on panel faces.')}
          pressed={showInlays} onClick={() => onShowInlays(!showInlays)} />
        <ProjectButton icon="fitViews" label={t('Fit views')}
          tooltip={t('Center and zoom each view to fit the assembly.')}
          onClick={() => setFocus(n => n + 1)} />
        {mode?.stage === 'line' && !bands.length && mode.draft && (
          <label>
            {t('Bend along')}{' '}
            <select
              value={mode.draft.axis}
              onChange={(e) =>
                setTool({
                  ...mode,
                  hover: undefined,
                  draft: {...mode.draft!, axis: e.target.value as Bend['axis']},
                })
              }
            >
              <option value="X">{t('Width')}</option>
              <option value="Y">{t('Height')}</option>
            </select>
          </label>
        )}
        {mode?.stage === 'edit' && bands.length > 1 && (
          <select
            aria-label={t('Select bend')}
            value={index}
            onChange={(e) => editCurve(mode.profile, Number(e.target.value))}
          >
            {bands.map((_, i) => (
              <option value={i} key={i}>
                {t('Bend {n}', {n: String(i + 1)})}
              </option>
            ))}
          </select>
        )}
        {eligible && !mode?.profile && (selectedPiece.part.bend || mode?.draft) && (
          <button onClick={() => (mode ? setTool({...mode, profile: true}) : editCurve(true))}>
            {t('Bend side view')}
          </button>
        )}
        {mode && (
          <button onClick={() => setTool(null)}>
            {t(mode.stage === 'edit' ? 'Finish bend editing' : 'Cancel bend')}
          </button>
        )}
      </div>
      {draft && (
        <div className="scene-tools wall-tools">
          {heightTool && (
            <div ref={draftHeightField}>
              <NumberField
                label={t('Wall height (mm)')}
                min={heightTool.min}
                max={600}
                step={1}
                value={heightTool.height}
                onChange={(v) => heightTool.change(v, false)}
              />
            </div>
          )}
          <NumberField
            label={t('Wall inset (mm)')}
            min={0}
            max={600}
            step={0.5}
            value={draft.inset}
            onChange={(v) => setWallDraft({...draft, inset: Math.min(600, Math.max(0, v))})}
          />
          {(built?.closed || (generated?.error && draft.seam !== 0)) && (
            <NumberField
              label={t('Closing seam (%)')}
              value={draft.seam}
              min={0}
              max={99}
              onChange={(v) => setWallDraft({...draft, seam: Math.min(99, Math.max(0, v))})}
            />
          )}
          <NumberField
            label={t('Split at perimeter (%)')}
            min={0}
            max={99}
            value={splitAt}
            onChange={(v) => setSplitAt(Math.min(99, Math.max(0, v)))}
          />
          <button
            disabled={draft.splits.includes(splitAt)}
            onClick={() => setWallDraft({...draft, splits: [...draft.splits, splitAt]})}
          >
            {t('Add seam')}
          </button>
          {!!draft.splits.length && (
            <button onClick={() => setWallDraft({...draft, splits: draft.splits.slice(0, -1)})}>
              {t('Undo seam')}
            </button>
          )}
          <button
            disabled={!preview || !!missingJoint}
            onClick={() => {
              if (preview && built) {
                onWalls(preview, built.group.id);
                setWallDraft(null);
              }
            }}
          >
            {t('Apply')}
          </button>
          <button onClick={() => setWallDraft(null)}>{t('Cancel')}</button>
          {missingJoint && (
            <span role="alert">
              {t('A wall has no usable floor joint. Move the seam or adjust the floor outline.')}
            </span>
          )}
          {generated?.error && <span role="alert">{t(generated.error)}</span>}
          {built &&
            model.issues
              .filter((i) => height?.ids.has(i.id) && !i.other)
              .slice(0, 1)
              .map((i) => (
                <span key={i.id} role="status">
                  {t(i.message)}
                </span>
              ))}
        </div>
      )}
      <div className="assembly-viewports">
        <div className={'pane-grid construction-viewports ' + gridLayout} style={ratios}>
          {mode?.profile ? (
            <div className="viewport-cell">
              <div className="viewport-header">
                <span>{t('Bend side view')}</span>
                <button type="button" onClick={() => setTool({...mode, profile: false})}>{t('Restore views')}</button>
              </div>
              <ViewPane key={mode.draft?.axis ?? selectedPiece?.part.bend?.axis} view="Bend side view"
                model={model} art={activeArt} actions={{...actions, snap, hidden, bendTools, locked: transformMode === 'locked'}}
                focus={focus + revision} hasViewportHeader />
            </div>
          ) : visiblePanes.map(index => {
            const view = paneViews[index];
            const expandLabel = t(expanded === null ? 'Expand view' : 'Restore views') + ' · ' + t(view);
            return <div key={index} className="viewport-cell">
              <div className="viewport-header">
                <select aria-label={t('Viewport {n}', {n: index + 1})} value={view}
                  onChange={event => viewports.setView(index, event.target.value as ConstructionView)}>
                  {constructionViews.map(option => <option key={option} value={option}>{t(option)}</option>)}
                </select>
                {paneViews.length > 1 && <button type="button" title={expandLabel} aria-label={expandLabel}
                  onClick={() => setExpanded(expanded === null ? index : null)}>
                  {expanded === null ? '⛶' : '⊞'}
                </button>}
              </div>
              {view === 'Design' ? renderDesign(setDesignPreview, focus, snap) : (
                <ViewPane view={view} model={model} art={activeArt} actions={{
                    ...actions, snap, hidden, previewSide, bendTools,
                    locked: transformMode === 'locked',
                    axisTool: transformMode === 'locked' ? undefined : heightTool ?? (freeTransform ? undefined : distanceTool),
                    transformMode: freeTransform && !draft && transformMode !== 'locked' ? transformMode : undefined,
                    previewWalls: !!draft,
                    onSelectPanel: hasDesign ? onPickDesignPanel : undefined,
                  }}
                  focus={focus + revision + Number(!!draft)} hasViewportHeader />
              )}
            </div>;
          })}
          {gridLayout !== 'single' && <>
            <ViewportDivider axis="width" value={viewports.split.width} change={value => viewports.setSplit('width', value)} />
            <ViewportDivider axis="height" value={viewports.split.height} change={value => viewports.setSplit('height', value)} />
          </>}
        </div>
        {(collision || placementIssue) && (
          <p className="scene-hint collision-hint" role="status">
            {collision
              ? <>{t('Collision')} · {collision.veneerFace
                ? t(collision.message, {other: t(model.byId.get(collision.other!)!.part.name)})
                : <>{t(model.byId.get(collision.id)!.part.name)} / {t(model.byId.get(collision.other!)!.part.name)}</>}</>
              : placementIssue && t(placementIssue.message)}
          </p>
        )}
      </div>
      <p className="scene-hint">
        {t(
          actions.pickingGlue
            ? 'Click a touching face in a Construction view.'
            : transformMode === 'locked'
            ? 'Drag anywhere in a 3D viewport to control the camera.'
            : draft
            ? 'Drag the rim handle to set the inside height. Apply to add the walls and floor joints.'
            : mode?.stage === 'line'
              ? 'Click a straight portion of the panel to place a bend.'
              : mode?.stage === 'fold'
                ? 'Drag the handle on the side you want to fold. Hold Alt to bypass snapping.'
                : actions.placing
                  ? 'Click a broad face of the receiving part.'
                  : mode?.stage === 'edit'
                    ? 'Slide either line along its flat. Drag ↻ or R horizontally. Angles snap near 45° increments and radii near 5 mm increments. Alt bypasses snapping.'
                    : selectedPiece?.part.bend
                      ? 'Drag an end square to change its flat length. Click the curve to edit the bend.'
                      : freeTransform
                        ? 'Drag an axis arrow to move or a ring to rotate. Use Orbit to see all three axes. Alt bypasses snapping.'
                        : 'Drag to move, a square to resize, or ↻ to rotate. Arrow keys move 1 mm, Shift moves 5 mm. Alt bypasses snapping.'
        )}
      </p>
    </div>
  );
}
