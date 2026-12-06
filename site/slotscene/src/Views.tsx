import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import * as T from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {components} from '../../cutcharm/src/geometry';
import {finishes, type Scene} from './model';
import {t} from './i18n';
import {stockTexture} from '../../shared/stock-texture';

const views = ['Orbit', 'Top', 'Front', 'Side'] as const;
type View = (typeof views)[number];
type Placement = {parent: string; u: number; v: number; face: 1 | -1};
type Actions = {
  selected: string;
  placing: boolean;
  navigate: boolean;
  onSelect: (id: string) => void;
  onPlace: (p: Placement) => void;
  onMove: (id: string, u: number, v: number) => void;
  onFinish: (commit: boolean) => void;
};
function drawing(model: Scene, texture: T.Texture, exploded: boolean) {
  const scene = new T.Scene();
  scene.add(new T.HemisphereLight(0xfff8e6, 0xb7bdad, 1.8));
  const key = new T.DirectionalLight(0xfff5dc, 2);
  key.position.set(-80, 170, 100);
  scene.add(key);
  const wood = new T.Group();
  scene.add(wood);
  const resources: {dispose: () => void}[] = [];
  for (const {part, paths, world} of model.pieces) {
    const group = new T.Group();
    group.applyMatrix4(world);
    if (exploded && part.parent) {
      // Lift each part along its insertion axis and carry it with any lifted ancestors.
      let ancestor = model.byId.get(part.parent);
      while (ancestor?.part.parent) {
        group.position.addScaledVector(new T.Vector3(0, -1, 0).transformDirection(ancestor.world), 18);
        ancestor = model.byId.get(ancestor.part.parent);
      }
      const start = group.position.clone();
      group.position.addScaledVector(new T.Vector3(0, -1, 0).transformDirection(world), 18);
      const points = new T.BufferGeometry().setFromPoints([start, group.position]);
      const ink = new T.LineDashedMaterial({color: 0x658778, dashSize: 1.5, gapSize: 1});
      const line = new T.Line(points, ink);
      line.computeLineDistances();
      scene.add(line);
      resources.push(points, ink);
    }
    wood.add(group);
    const face = new T.MeshStandardMaterial({map: texture, color: finishes[part.stock], roughness: 0.88});
    const edge = new T.MeshStandardMaterial({
      color: new T.Color(finishes[part.stock]).multiplyScalar(0.5),
      roughness: 1,
    });
    resources.push(face, edge);
    const ring = (r: (typeof paths)[number]) => r.map((v) => new T.Vector2(v.X, v.Y));
    for (const [outer, ...holes] of components(paths)) {
      const shape = new T.Shape(ring(outer));
      shape.holes = holes.map((h) => new T.Path(ring(h)));
      const geo = new T.ExtrudeGeometry(shape, {depth: part.thickness, bevelEnabled: false});
      geo.translate(0, 0, -part.thickness);
      resources.push(geo);
      const mesh = new T.Mesh(geo, [face, edge]);
      mesh.userData.id = part.id;
      group.add(mesh);
    }
  }
  const box = new T.Box3().setFromObject(wood);
  const grid = new T.GridHelper(1000, 100, 0x82988b, 0x94a99c);
  grid.material.transparent = true;
  grid.material.opacity = 0.19;
  grid.position.y = -0.14;
  scene.add(grid);
  return {
    scene,
    exploded,
    wood,
    box,
    dispose: () => {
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
function ViewPane({
  view,
  model,
  art,
  actions,
  focus,
  expand,
  expanded,
}: {
  view: View;
  model: Scene;
  art: Drawing;
  actions: Actions;
  focus: number;
  expand: () => void;
  expanded: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef({model, art, actions});
  const repaint = useRef<() => void>(() => {}),
    fit = useRef<() => void>(() => {});
  const [unavailable, setUnavailable] = useState(false);
  useLayoutEffect(() => {
    current.current = {model, art, actions};
    repaint.current();
  }, [model, art, actions]);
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
    const orbit = view === 'Orbit';
    const camera = orbit
      ? new T.PerspectiveCamera(36, 1, 0.1, 12000)
      : new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 12000);
    const controls = new OrbitControls(camera, canvas);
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
          : view === 'Side'
            ? new T.Vector3(1, 0, 0)
            : new T.Vector3(0.55, 0.65, 1).normalize();
    if (view === 'Top') camera.up.set(0, 0, -1);
    let span = 100;
    const render = () => renderer.render(current.current.art.scene, camera);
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
    fit.current = () => {
      const b = current.current.art.box,
        center = b.getCenter(new T.Vector3()),
        size = b.getSize(new T.Vector3());
      const aspect = Math.max(0.1, el.clientWidth / Math.max(1, el.clientHeight));
      span = 1.28 * Math.max(12, (view === 'Side' ? size.z : size.x) / aspect, view === 'Top' ? size.z : size.y);
      camera.zoom = 1;
      let distance = 2200;
      if (orbit) {
        const right = new T.Vector3().crossVectors(camera.up, direction).normalize(),
          up = direction.clone().cross(right);
        const tangent = Math.tan(Math.PI / 10);
        distance = 0;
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
      depth: number;
      parallel: boolean;
      px: number;
      py: number;
    };
    let drag: Drag | undefined;
    function projected(e: PointerEvent, d: Drag) {
      const r = pointerRay(e);
      if (!d.parallel) return r.ray.intersectPlane(d.plane, new T.Vector3());
      const ndc = d.start.clone().project(camera),
        b = canvas.getBoundingClientRect();
      ndc.x += (2 * (e.clientX - d.px)) / b.width;
      ndc.y -= (2 * (e.clientY - d.py)) / b.height;
      ndc.z = d.depth;
      return d.plane.projectPoint(ndc.unproject(camera), new T.Vector3());
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 || drag || e.shiftKey) return;
      const {actions: a, model: m, art: d} = current.current;
      if (a.navigate && !a.placing) return;
      const hit = pointerRay(e).intersectObjects(d.wood.children, true)[0];
      if (!hit) return;
      const piece = m.byId.get(hit.object.userData.id)!;
      if (a.placing) {
        e.stopImmediatePropagation();
        if (Math.abs(hit.face?.normal.z ?? 0) < 0.99) return;
        const pt = hit.point.clone().applyMatrix4(piece.world.clone().invert());
        a.onPlace({parent: piece.part.id, u: pt.x, v: pt.y, face: hit.face!.normal.z < 0 ? 1 : -1});
        return;
      }
      a.onSelect(piece.part.id);
      if (!piece.part.parent || d.exploded) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const parent = m.byId.get(piece.part.parent)!;
      const normal = new T.Vector3(0, 0, 1).transformDirection(parent.world);
      drag = {
        id: piece.part.id,
        pointer: e.pointerId,
        plane: new T.Plane().setFromNormalAndCoplanarPoint(normal, hit.point),
        start: hit.point.clone(),
        inverse: parent.world.clone().invert(),
        u: piece.part.u,
        v: piece.part.v,
        px: e.clientX,
        py: e.clientY,
        depth: hit.point.clone().project(camera).z,
        parallel: Math.abs(normal.dot(ray.ray.direction)) < 0.055,
      };
      canvas.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (!drag || drag.pointer !== e.pointerId) return;
      const pt = projected(e, drag);
      if (!pt) return;
      const delta = pt.applyMatrix4(drag.inverse).sub(drag.start.clone().applyMatrix4(drag.inverse));
      const coord = (v: number) => Math.max(-600, Math.min(600, Math.round(v * 10) / 10));
      current.current.actions.onMove(drag.id, coord(drag.u + delta.x), coord(drag.v + delta.y));
    }
    function finish(e: PointerEvent) {
      if (!drag || drag.pointer !== e.pointerId) return;
      drag = undefined;
      current.current.actions.onFinish(e.type === 'pointerup');
    }
    canvas.addEventListener('pointerdown', down, true);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('lostpointercapture', finish);
    return () => {
      if (drag) current.current.actions.onFinish(false);
      observer.disconnect();
      controls.dispose();
      canvas.removeEventListener('pointerdown', down, true);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', finish);
      canvas.removeEventListener('pointercancel', finish);
      canvas.removeEventListener('lostpointercapture', finish);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      repaint.current = () => {};
      fit.current = () => {};
    };
  }, [view]);
  useEffect(() => fit.current(), [focus]);
  return (
    <section className="scene-pane" aria-label={t(view)}>
      <div className="scene-canvas" ref={host} />
      <div className="pane-label">{t(view)}</div>
      <button
        className="pane-expand"
        title={t(expanded ? 'Show four views' : 'Expand view')}
        aria-label={t(expanded ? 'Show four views' : 'Expand view') + ' · ' + t(view)}
        onClick={expand}
      >
        {expanded ? '⊞' : '⛶'}
      </button>
      {unavailable && <p className="view-error">{t('3D preview needs WebGL.')}</p>}
    </section>
  );
}
type Layout = 'Four views' | View;
function initialView(): Layout {
  try {
    const saved = localStorage.getItem('slotscene.view');
    if (saved === 'Four views' || views.includes(saved as View)) return saved as Layout;
  } catch {
    /* optional */
  }
  return matchMedia('(max-width: 760px)').matches ? 'Orbit' : 'Four views';
}
export function Views({
  model,
  actions,
  revision,
}: {
  model: Scene;
  actions: Omit<Actions, 'navigate'>;
  revision: number;
}) {
  const [layout, setLayout] = useState<Layout>(initialView),
    [navigate, setNavigate] = useState(false),
    [focus, setFocus] = useState(0),
    [exploded, setExploded] = useState(false);
  useEffect(() => {
    if (actions.placing) setExploded(false);
  }, [actions.placing]);
  const texture = useMemo(() => stockTexture(100), []);
  useEffect(() => () => texture.dispose(), [texture]);
  const art = useMemo(() => drawing(model, texture, exploded), [model, texture, exploded]);
  useEffect(() => () => art.dispose(), [art]);
  const activeArt = useMemo(() => {
    art.wood.traverse((node) => {
      if (node instanceof T.Mesh) {
        for (const mat of node.material as T.MeshStandardMaterial[])
          mat.emissive.setHex(node.userData.id === actions.selected ? 0x302813 : 0);
        if (node.userData.id === actions.selected && !node.children.length) {
          const border = new T.LineSegments(
            new T.EdgesGeometry(node.geometry, 35),
            new T.LineBasicMaterial({color: 0x336d60})
          );
          border.raycast = () => {};
          node.add(border);
        }
        for (const child of node.children) child.visible = node.userData.id === actions.selected;
      }
    });
    return art;
  }, [art, actions.selected]);
  function choose(l: Layout) {
    setLayout(l);
    try {
      localStorage.setItem('slotscene.view', l);
    } catch {
      /* optional */
    }
  }
  return (
    <div className="scene-views">
      <div className="scene-tools">
        <select
          aria-label={t('Viewport layout')}
          value={layout}
          onChange={(e) => choose(e.target.value as Layout)}
        >
          {(['Four views', ...views] as const).map((v) => (
            <option key={v} value={v}>
              {t(v)}
            </option>
          ))}
        </select>
        <button aria-pressed={exploded} disabled={actions.placing} onClick={() => setExploded(!exploded)}>
          {t('Explode joints')}
        </button>
        <button aria-pressed={navigate} onClick={() => setNavigate(!navigate)}>
          {t('Navigate')}
        </button>
        <button onClick={() => setFocus((n) => n + 1)}>{t('Fit views')}</button>
      </div>
      <div className={'pane-grid ' + (layout === 'Four views' ? 'quad' : 'single')}>
        {(layout === 'Four views' ? views : [layout]).map((v) => (
          <ViewPane
            key={v}
            view={v}
            model={model}
            art={activeArt}
            actions={{...actions, navigate}}
            focus={focus + revision + Number(exploded)}
            expanded={layout !== 'Four views'}
            expand={() => choose(layout === 'Four views' ? v : 'Four views')}
          />
        ))}
      </div>
      <p className="scene-hint">
        {t(
          actions.placing
            ? 'Click a broad face of the receiving part.'
            : navigate || exploded
              ? 'Drag to navigate. Scroll or pinch to zoom.'
              : 'Drag a part along its support. Drag the background to navigate.'
        )}
      </p>
    </div>
  );
}
