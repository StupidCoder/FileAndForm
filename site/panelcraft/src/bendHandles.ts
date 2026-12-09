import {Group, Mesh, Raycaster, Vector2, Vector3} from 'three';
import {type Piece, type Scene} from './model';
import {panelBends, bendStations, divideEdge, type Bend} from './bends';
import {rect, boolean} from '../../cutcharm/src/geometry';
import {
  scrubValue,
  bendGrips,
  bendPoint,
  canExtend,
  changePanelBend,
  straightInterval,
  flatPreview,
  gripStation,
  gripValue,
  isAngleGrip,
  profileDimensions,
  type BendGrip,
} from './bendControls';
import type {AssemblyEdit} from './assemblyResize';
import {t} from './i18n';

export interface BendTools {
  editing: boolean;
  draft?: Bend;
  index: number;
  placing?: Bend;
  station?: number;
  hover: (station?: number) => void;
  place: (station: number) => void;
  editCurve: (index?: number) => void;
  created: () => void;
  flattened: () => void;
}
type Session = {
  piece?: Piece;
  model: Scene;
  wood: Group;
  hidden: Set<string>;
  snap: boolean;
  tools: BendTools;
  change: (id: string, fields: AssemblyEdit, gesture: boolean) => void;
  finish: (commit: boolean) => void;
};

function endStops(s: Session, p: Piece, b: Bend, grip: 'first' | 'last') {
  const {mid, across, dir} = profileDimensions(p, b);
  const station = gripStation(p, b, grip);
  const meshes: Mesh[] = [];
  s.wood.traverse((node) => {
    if (
      node instanceof Mesh &&
      node.userData.id &&
      node.userData.id !== p.part.id &&
      s.model.byId.get(node.userData.id)?.part.profileSource !== p.part.id &&
      !s.hidden.has(node.userData.id) &&
      !node.userData.veneer
    )
      meshes.push(node);
  });
  const result: {delta: number; name: string}[] = [];
  const ray = new Raycaster();
  for (const lateral of [
    mid,
    mid - across / 2 - 0.01,
    mid + across / 2 + 0.01,
    mid - across / 2 + 0.01,
    mid + across / 2 - 0.01,
  ]) {
    const origin = bendPoint(p, b, station, lateral);
    const outward = bendPoint(p, b, station + (grip === 'first' ? -dir : dir), lateral)
      .sub(origin)
      .normalize();
    for (const sign of [-1, 1]) {
      ray.set(origin.clone().addScaledVector(outward, sign * 650), outward.clone().multiplyScalar(-sign));
      for (const hit of ray.intersectObjects(meshes, false)) {
        const name = s.model.byId.get(hit.object.userData.id)?.part.name;
        if (name) result.push({delta: hit.point.sub(origin).dot(outward), name});
      }
    }
  }
  return result;
}

function drawLine(line: SVGLineElement, a: Vector2, b: Vector2) {
  line.setAttribute('x1', String(a.x));
  line.setAttribute('y1', String(a.y));
  line.setAttribute('x2', String(b.x));
  line.setAttribute('y2', String(b.y));
  line.style.display = '';
}

export function installBendHandles(
  overlay: HTMLElement,
  canvas: HTMLCanvasElement,
  screen: (p: Vector3) => Vector2,
  session: () => Session,
  feedback: (s: string) => void,
  sideView: boolean
) {
  const buttons = Array.from(overlay.querySelectorAll<HTMLButtonElement>('button[data-grip]'));
  const lines = overlay.querySelectorAll<SVGLineElement>('line[data-boundary]');
  const leaders = overlay.querySelectorAll<SVGLineElement>('line[data-leader]');
  const section = overlay.querySelector('path')!;
  const entry = overlay.querySelector('form')!;
  const input = entry.querySelector('input')!;
  let moving: BendGrip | undefined;
  let numeric: {id: string; grip: BendGrip; piece: Piece; b: Bend} | undefined;
  let active:
    | {
        pointer: number;
        button: Element;
        flat?: Bend;
        angleGesture: boolean;
        update: (e: PointerEvent) => void;
        create: boolean;
        changed: boolean;
      }
    | undefined;
  function location(p: Piece, b: Bend, g: BendGrip) {
    return screen(bendPoint(p, b, gripStation(p, b, g), profileDimensions(p, b).mid));
  }
  function paint() {
    const {piece: p, tools} = session(),
      live = panelBends(p?.part.bend)[tools.index],
      b = tools.placing
        ? tools.station === undefined
          ? undefined
          : {...tools.placing, start: tools.station}
        : (active?.flat ?? live ?? tools.draft);
    const points: Vector2[] = [];
    if (!p || numeric?.id !== p.part.id) {
      numeric = undefined;
      entry.hidden = true;
    }
    for (const line of [...lines, ...leaders]) line.style.display = 'none';
    if (p && b && (tools.editing || tools.draft || tools.placing)) {
      const {mid, across, after} = profileDimensions(p, b);
      for (const line of lines) {
        const atStart = line.dataset.boundary === 'startLine';
        if ((tools.draft || tools.placing) && (line.dataset.grip || (!atStart && !b.angle))) continue;
        const at = atStart ? b.start : after;
        const left = screen(bendPoint(p, b, at, mid - across / 2)),
          right = screen(bendPoint(p, b, at, mid + across / 2));
        if (left.distanceTo(right) < 4) {
          const normal = screen(bendPoint(p, b, at + 1, mid))
            .sub(screen(bendPoint(p, b, at, mid)))
            .normalize();
          const tick = new Vector2(-normal.y, normal.x).multiplyScalar(8);
          left.sub(tick);
          right.add(tick);
        }
        drawLine(line, left, right);
      }
    }
    const shade = (selector: string, a?: number, z?: number) => {
      const path = overlay.querySelector<SVGPathElement>(selector)!;
      if (!p || !b || a === undefined || z === undefined || a === z) {
        path.removeAttribute('d');
        return;
      }
      const {mid, across} = profileDimensions(p, b);
      const lo = Math.min(a, z),
        span = Math.abs(z - a);
      const window =
        b.axis === 'X' ? rect(lo, mid - across / 2, span, across) : rect(mid - across / 2, lo, across, span);
      const stations = p.part.bend ? bendStations(p.part.bend, p.part.thickness) : [];
      const data = boolean(p.designPaths, [window], 'intersection')
        .map(
          (r) =>
            r
              .flatMap((v, i) => divideEdge(v, r[(i + 1) % r.length], b.axis, stations))
              .map((v, i) => {
                const u = screen(bendPoint(p, b, v[b.axis], v[b.axis === 'X' ? 'Y' : 'X']));
                return (i ? 'L' : 'M') + u.x + ' ' + u.y;
              })
              .join(' ') + 'Z'
        )
        .join(' ');
      path.setAttribute('d', data);
    };
    const d = p && b ? profileDimensions(p, b) : undefined;
    const showSide = tools.draft && moving && d && b;
    shade(
      '.bend-moving-side',
      showSide ? (moving === 'startAngle' ? d.first : d.last) : undefined,
      showSide ? (moving === 'startAngle' ? b.start : d.after) : undefined
    );
    shade('.bend-band-preview', tools.draft ? b?.start : undefined, d?.after);
    section.style.display = 'none';
    const sectionBend = p?.part.bend ?? b ?? tools.placing;
    if (p && sectionBend && sideView) {
      const {first, last, mid, dir} = profileDimensions(p, sectionBend);
      const stations = [
        first,
        ...(p.part.bend ? bendStations(sectionBend, p.part.thickness).sort((a, c) => (a - c) * dir) : []),
        last,
      ];
      section.setAttribute(
        'd',
        stations
          .map((at, i) => {
            const v = screen(bendPoint(p, sectionBend, at, mid));
            return (i ? 'L' : 'M') + v.x + ' ' + v.y;
          })
          .join(' ')
      );
      section.style.display = '';
    }
    for (const button of buttons) {
      const g = button.dataset.grip as BendGrip;
      const end = g === 'first' || g === 'last';
      button.hidden =
        !p ||
        !b ||
        !!tools.placing ||
        (tools.draft
          ? !isAngleGrip(g)
          : end
            ? !canExtend(p, b, g)
            : g === 'curve'
              ? tools.editing
              : !tools.editing);
      if (button.hidden || !p || !b) continue;
      const anchor = location(p, b, g);
      const pos = anchor.clone();
      if (isAngleGrip(g)) {
        const {dir, mid} = profileDimensions(p, b);
        const outward = g === 'startAngle' ? -dir : dir;
        const flat = screen(bendPoint(p, b, gripStation(p, b, g) + outward, mid)).sub(anchor);
        if (flat.lengthSq() < 0.01) flat.set(g === 'startAngle' ? -1 : 1, 0);
        pos.addScaledVector(flat.normalize(), 32);
      }
      // Edge-on projections and small radii can place several grips on one pixel.
      // Keep every control reachable and connect displaced grips to their stations.
      if (points.some((other) => other.distanceTo(pos) < 25)) {
        const step = g === 'startAngle' || g === 'startLine' ? -27 : 27;
        do {
          pos.y += step;
        } while (points.some((other) => other.distanceTo(pos) < 25));
      }
      const leader = overlay.querySelector<SVGLineElement>('line[data-leader="' + g + '"]');
      if (leader && pos.distanceTo(anchor) > 1) drawLine(leader, anchor, pos);
      points.push(pos);
      button.style.left = pos.x + 'px';
      button.style.top = pos.y + 'px';
    }
    return points;
  }
  function stop(commit: boolean) {
    if (!active) return false;
    const a = active;
    active = undefined;
    if (a.button.hasPointerCapture(a.pointer)) a.button.releasePointerCapture(a.pointer);
    session().finish(commit && !(a.create && a.flat));
    if (commit && a.changed && a.angleGesture) {
      if (a.create && !a.flat) session().tools.created();
      if (!a.create && a.flat) session().tools.flattened();
    }
    feedback('');
    return true;
  }
  function down(e: PointerEvent) {
    const button = e.target as HTMLButtonElement,
      g = button.dataset.grip as BendGrip;
    const s = session(),
      p = s.piece;
    const initial = s.tools.draft ?? panelBends(p?.part.bend)[s.tools.index];
    if (!p || !initial || !g || active || e.button !== 0) return;
    if (g === 'curve') {
      s.tools.editCurve();
      return;
    }
    const creation = !!s.tools.draft;
    const b = {...initial};
    const {mid, dir} = profileDimensions(p, b);
    if (creation) {
      const span = straightInterval(p, b);
      if (!span) return;
      const towardsHigh = (g === 'endAngle') !== b.reverse;
      const room = towardsHigh ? span.high - b.start : b.start - span.low;
      if (!p.part.bend)
        b.radius = Math.max(1, Math.min(b.radius, (room * 2) / Math.PI - p.part.thickness / 2));
      moving = g;
    }
    const kind = g;
    const angular = isAngleGrip(kind);
    const horizontal = angular || kind === 'radius';
    const start = new Vector2(e.clientX, e.clientY);
    const scalar = gripValue(p, b, kind);
    const at = gripStation(p, b, g);
    const stepAt = (station: number) => screen(bendPoint(p, b, station, mid));
    let axis = new Vector2();
    if (g === 'startLine') axis = stepAt(at).sub(stepAt(at - dir));
    if (g === 'endLine') axis = stepAt(at).sub(stepAt(at + dir));
    if (g === 'first' || g === 'last') axis = stepAt(at + (g === 'first' ? -dir : dir)).sub(stepAt(at));
    const stops = !creation && (g === 'first' || g === 'last') ? endStops(s, p, b, g) : [];
    active = {
      button,
      pointer: e.pointerId,
      create: creation,
      changed: false,
      angleGesture: angular,
      update(event) {
        const offset = new Vector2(event.clientX, event.clientY).sub(start);
        if (!active || (!active.changed && (horizontal ? Math.abs(offset.x) : offset.length()) < 2)) return;
        let value = scalar,
          note = '';
        if (horizontal) {
          // Scrub from the pointer-down value. Camera, zoom and the changing
          // surface cannot feed back into the measurement during the gesture.
          value = scrubValue(kind, scalar, offset.x, event.altKey);
        } else {
          if (axis.lengthSq() < 0.015) {
            feedback(t('Use bend side view for this handle.'));
            return;
          }
          let delta = offset.dot(axis) / axis.lengthSq();
          if (s.snap && !event.altKey && stops.length) {
            const reach = Math.min(5, 8 / axis.length());
            const hit = stops.reduce((a, c) =>
              Math.abs(c.delta - delta) < Math.abs(a.delta - delta) ? c : a
            );
            if (Math.abs(hit.delta - delta) <= reach) {
              delta = hit.delta;
              note = ' · ' + t('Snapped to {name}', {name: t(hit.name)});
            }
          }
          value += delta;
        }
        const fields = changePanelBend(p, b, s.tools.index, kind, value, creation);
        const appliedBand =
          panelBends(fields.bend).length < panelBends(p.part.bend).length
            ? undefined
            : panelBends(fields.bend)[s.tools.index];
        if (active.angleGesture) active.flat = appliedBand ? undefined : flatPreview(p, b, kind);
        s.change(p.part.id, fields, true);
        active.changed = true;
        const applied = appliedBand
          ? gripValue(p, appliedBand, kind)
          : active.flat
            ? gripValue(p, active.flat, kind)
            : scalar +
              ((fields.width ?? fields.height ?? 0) - (b.axis === 'X' ? p.part.width : p.part.height));
        feedback(t(bendGrips[kind]) + ' · ' + Number(applied.toFixed(2)) + (angular ? '°' : ' mm') + note);
      },
    };
    numeric = undefined;
    entry.hidden = true;
    e.preventDefault();
    canvas.focus({preventScroll: true});
    button.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (active?.pointer === e.pointerId) active.update(e);
  }
  function finish(e: PointerEvent) {
    if (active?.pointer === e.pointerId) stop(e.type === 'pointerup');
  }
  function exact(e: Event) {
    const button = e.target as HTMLButtonElement,
      g = button.dataset.grip as BendGrip;
    const {piece: p, tools} = session();
    const b = panelBends(p?.part.bend)[tools.index];
    if (!p || !b || !g || g === 'curve' || tools.draft) return;
    numeric = {id: p.part.id, grip: g, piece: p, b};
    entry.hidden = false;
    entry.querySelector('span')!.textContent = t(bendGrips[g]) + (isAngleGrip(g) ? ' (°)' : ' (mm)');
    input.value = String(Number(gripValue(p, b, g).toFixed(3)));
    input.focus();
    input.select();
  }
  function submit(e: Event) {
    e.preventDefault();
    if (!numeric || !Number.isFinite(input.valueAsNumber)) return;
    const {id, grip, piece, b} = numeric;
    const fields = changePanelBend(piece, b, session().tools.index, grip, input.valueAsNumber);
    session().change(id, fields, false);
    if ('bend' in fields && panelBends(fields.bend).length < panelBends(piece.part.bend).length)
      session().tools.flattened();
    numeric = undefined;
    entry.hidden = true;
    canvas.focus();
  }
  function escape(e: KeyboardEvent) {
    if (e.key === 'Escape' && numeric) {
      e.stopPropagation();
      numeric = undefined;
      entry.hidden = true;
      canvas.focus();
    }
  }
  function key(e: KeyboardEvent) {
    const grip = (e.target as HTMLElement).dataset.grip;
    if (!grip || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    if (grip === 'curve') session().tools.editCurve();
    else exact(e);
  }
  function highlight(e: PointerEvent) {
    if (!session().tools.draft || active) return;
    const grip = (e.target as HTMLElement).dataset.grip as BendGrip;
    moving = e.type === 'pointerover' && isAngleGrip(grip) ? grip : undefined;
    paint();
  }
  overlay.addEventListener('pointerover', highlight);
  overlay.addEventListener('pointerout', highlight);
  overlay.addEventListener('keydown', key);
  overlay.addEventListener('pointerdown', down);
  overlay.addEventListener('pointermove', move);
  overlay.addEventListener('pointerup', finish);
  overlay.addEventListener('pointercancel', finish);
  overlay.addEventListener('lostpointercapture', finish);
  overlay.addEventListener('dblclick', exact);
  entry.addEventListener('submit', submit);
  entry.addEventListener('keydown', escape);
  return {
    paint,
    cancel: () => stop(false),
    busy: () => !!active,
    dispose() {
      stop(false);
      overlay.removeEventListener('pointerover', highlight);
      overlay.removeEventListener('pointerout', highlight);
      overlay.removeEventListener('keydown', key);
      overlay.removeEventListener('pointerdown', down);
      overlay.removeEventListener('pointermove', move);
      overlay.removeEventListener('pointerup', finish);
      overlay.removeEventListener('pointercancel', finish);
      overlay.removeEventListener('lostpointercapture', finish);
      overlay.removeEventListener('dblclick', exact);
      entry.removeEventListener('submit', submit);
      entry.removeEventListener('keydown', escape);
    },
  };
}
