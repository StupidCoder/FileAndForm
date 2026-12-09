import {Camera, Plane, Raycaster, Vector2, Vector3} from 'three';
import {
  gripPoint,
  resizedPanel,
  resizeFrame,
  resizeGrips,
  resizeTargets,
  type AssemblyEdit,
} from './assemblyResize';
import type {Scene} from './model';
import {t} from './i18n';

type Piece = Scene['pieces'][number];
export function installResizeHandles(
  overlay: HTMLDivElement,
  canvas: HTMLCanvasElement,
  camera: Camera,
  selection: () => Piece | undefined,
  context: () => {
    model: Scene;
    actions: {
      snap: boolean;
      hidden: Set<string>;
      onTransform: (id: string, fields: AssemblyEdit, gesture: boolean) => void;
      onFinish: (commit: boolean) => void;
    };
  },
  busy: () => boolean,
  feedback: (value: string) => void
) {
  const buttons = Array.from(overlay.querySelectorAll('button'));
  const ray = new Raycaster();
  let active: ReturnType<typeof begin>;
  function project(p: Vector3) {
    p.project(camera);
    return new Vector2(((p.x + 1) * canvas.clientWidth) / 2, ((1 - p.y) * canvas.clientHeight) / 2);
  }
  function paint() {
    const piece = selection(),
      f = piece && resizeFrame(piece);
    const visible: Vector2[] = [];
    if (!piece || !f) {
      buttons.forEach((button) => {
        button.hidden = true;
      });
      return visible;
    }
    const shown = new Set<number>();
    const z = -piece.part.thickness / 2;
    const at = (x: number, y: number) => project(new Vector3(x, y, z).applyMatrix4(piece.world));
    const center = at(f.cx, f.cy);
    const u = at(f.cx + 1, f.cy).sub(center),
      v = at(f.cx, f.cy + 1).sub(center);
    const edgeOn = Math.abs(u.cross(v)) < 0.08 * Math.max(u.lengthSq(), v.lengthSq());
    // Give the single-axis handles priority when perspective or zoom crowds the corners.
    for (const index of [1, 3, 4, 6, 0, 2, 5, 7]) {
      const g = resizeGrips[index];
      if ((f.seated && g.y === 1) || (f.span && g.y)) continue;
      if (edgeOn && (u.lengthSq() >= v.lengthSq() ? g.y !== 0 : g.x !== 0)) continue;
      const pos = project(gripPoint(f, g, z).applyMatrix4(piece.world));
      if (visible.some((p) => p.distanceTo(pos) < 14)) continue;
      const button = buttons[index];
      shown.add(index);
      button.style.left = pos.x + 'px';
      button.style.top = pos.y + 'px';
      const bearing = Math.atan2(pos.y - center.y, pos.x - center.x);
      button.style.cursor = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][
        (Math.round(bearing / (Math.PI / 4)) + 8) % 4
      ];
      visible.push(pos);
    }
    buttons.forEach((button, index) => {
      button.hidden = !shown.has(index);
    });
    return visible;
  }
  function begin(e: PointerEvent, index: number, piece: Piece) {
    const f = resizeFrame(piece);
    if (!f) return;
    const g = resizeGrips[index],
      z = -piece.part.thickness / 2;
    const start = gripPoint(f, g, z).applyMatrix4(piece.world);
    const inverse = piece.world.clone().invert();
    const plane = new Plane().setFromNormalAndCoplanarPoint(
      new Vector3(0, 0, 1).transformDirection(piece.world),
      start
    );
    const axis = new Vector3(g.x ? 1 : 0, g.x ? 0 : 1, 0).transformDirection(piece.world);
    const a = start.clone().addScaledVector(axis, -2000),
      b = start.clone().addScaledVector(axis, 2000);
    function pointer(ev: PointerEvent) {
      const r = canvas.getBoundingClientRect();
      ray.setFromCamera(
        new Vector2((2 * (ev.clientX - r.left)) / r.width - 1, 1 - (2 * (ev.clientY - r.top)) / r.height),
        camera
      );
      const pt = new Vector3();
      if (g.x && g.y) {
        if (!ray.ray.intersectPlane(plane, pt)) return;
      } else ray.ray.distanceSqToSegment(a, b, undefined, pt);
      return pt.applyMatrix4(inverse);
    }
    const first = pointer(e);
    if (!first) return;
    const local = gripPoint(f, g, z);
    const screen = project(start.clone());
    const reach = (x: number, y: number) =>
      Math.min(
        3,
        7 /
          Math.max(
            0.001,
            project(
              local
                .clone()
                .add(new Vector3(x, y, 0))
                .applyMatrix4(piece.world)
            ).distanceTo(screen)
          )
      );
    const rx = reach(1, 0),
      ry = reach(0, 1);
    const {actions, model} = context();
    const targets = actions.snap ? resizeTargets(model, piece, actions.hidden) : [];
    return {
      pointer: e.pointerId,
      button: buttons[index],
      update(ev: PointerEvent) {
        const pt = pointer(ev);
        if (!pt) return;
        const delta = pt.sub(first);
        const result = resizedPanel(piece.part, f, g, delta.x, delta.y, ev.altKey ? [] : targets, rx, ry);
        if (!result) return;
        const {fields, snapName} = result;
        context().actions.onTransform(piece.part.id, fields, true);
        feedback(
          [Number(fields.width.toFixed(2)), Number((f.span ? f.height : fields.height).toFixed(2))].join(
            ' × '
          ) +
            ' mm' +
            (snapName ? ' · ' + t('Snapped to {name}', {name: t(snapName)}) : '')
        );
      },
    };
  }
  function down(e: PointerEvent) {
    const index = buttons.indexOf(e.target as HTMLButtonElement),
      piece = selection();
    if (index < 0 || !piece || active || busy() || e.button !== 0) return;
    active = begin(e, index, piece);
    if (!active) return;
    e.preventDefault();
    canvas.focus({preventScroll: true});
    active.button.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (active?.pointer === e.pointerId) active.update(e);
  }
  function stop(commit: boolean) {
    if (!active) return false;
    const {button, pointer} = active;
    active = undefined;
    if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
    context().actions.onFinish(commit);
    feedback('');
    return true;
  }
  function finish(e: PointerEvent) {
    if (active?.pointer === e.pointerId) stop(e.type === 'pointerup');
  }
  overlay.addEventListener('pointerdown', down);
  overlay.addEventListener('pointermove', move);
  overlay.addEventListener('pointerup', finish);
  overlay.addEventListener('pointercancel', finish);
  overlay.addEventListener('lostpointercapture', finish);
  return {
    paint,
    busy: () => !!active,
    cancel: () => stop(false),
    dispose() {
      stop(false);
      overlay.removeEventListener('pointerdown', down);
      overlay.removeEventListener('pointermove', move);
      overlay.removeEventListener('pointerup', finish);
      overlay.removeEventListener('pointercancel', finish);
      overlay.removeEventListener('lostpointercapture', finish);
    },
  };
}
