import {alignTabToKerfs, newJoint} from './joinery';
import {Vector3} from 'three';
import {rect} from '../../cutcharm/src/geometry';
import {combineBends, foldedPoint, hingePatterns, type Bend} from './bends';
import {makeAssembly, makePart, type Part, type Piece, type Project, type Scene} from './model';
import {resizeFrame} from './assemblyResize';
import {stockKey} from './stockFits';
import {wallOutline} from './wallOutline';

export function createWalls(project: Project, floor: Piece, seam = 0, splits: number[] = [], inset = 0) {
  const stock = floor.part,
    t = stock.thickness;
  if (stock.bend) throw new Error('Choose a flat panel for the floor.');
  const {runs, closed, smoothSeams} = wallOutline(floor.designPaths, t, seam, splits, inset);
  if (project.parts.length + runs.length + 1 > 60) throw new Error('A scene can contain up to 60 parts.');
  const group = makeAssembly('Walls', stock.owner, stock.id);
  const trials = (project.bendTrials ?? []).filter(
    (v) => stockKey(v) === stockKey(stock) && v.result === 'pass'
  );
  const fingerAtEnd = runs.map((run, i) => {
    const endHeading = run.heading + run.spans.reduce((sum, s) => sum + s.turn, 0);
    return runs.length > 1 && Math.abs(Math.cos(endHeading - runs[(i + 1) % runs.length].heading)) <= 0.095;
  });
  const walls = runs.map((run, i) => {
    const width = run.spans.reduce((sum, s) => sum + s.length, 0);
    if (width < 1 || width > 600)
      throw new Error('The wall strip exceeds the supported blank size. Add a seam.');
    const wall = makePart('Wall ' + (i + 1), [rect(0, 0, 1, 1)], width, 35, group.id);
    wall.owner = group.id;
    wall.stock = stock.stock;
    wall.thickness = t;
    wall.u = run.start.x + (width / 2) * Math.cos(run.heading);
    wall.v = run.start.y + (width / 2) * Math.sin(run.heading);
    if (Math.max(Math.abs(wall.u), Math.abs(wall.v)) > 600)
      throw new Error('The wall strip exceeds the supported blank size. Add a seam.');
    wall.angle = ((run.heading * 180) / Math.PI) % 360;
    const bands: Bend[] = [],
      runsForTabs: {start: number; length: number}[] = [];
    let station = -width / 2;
    for (const span of run.spans) {
      if (span.length >= Math.max(3, 1.9 * t)) runsForTabs.push({start: station, length: span.length});
      if (Math.abs(span.turn) >= 1e-6) {
        const radius = span.length / Math.abs(span.turn) - t / 2;
        if (radius < 1)
          throw new Error(
            'A curve is too tight for this stock thickness. Enlarge the outline or soften the corner.'
          );
        if (radius > 600)
          throw new Error(
            'This outline needs a bend radius above 600 mm. Straighten the shallow curve or add a seam.'
          );
        const degrees = (-span.turn * 180) / Math.PI;
        const count = Math.ceil(Math.abs(degrees) / 175);
        const sameAngle = trials.filter((v) => Math.abs(v.angle - Math.abs(degrees / count)) < 0.1);
        const recipes = sameAngle.length ? sameAngle : trials;
        const recipe = recipes.reduce<(typeof trials)[number] | undefined>(
          (best, v) => (!best || Math.abs(v.radius - radius) < Math.abs(best.radius - radius) ? v : best),
          undefined
        );
        for (let k = 0; k < count; k++)
          bands.push({
            axis: 'X',
            reverse: false,
            start: station + (k * span.length) / count,
            radius,
            angle: degrees / count,
            pitch: recipe?.pitch ?? 1.5,
            slit: recipe?.slit ?? 12,
            bridge: recipe?.bridge ?? 2,
            testedRadius:
              recipe &&
              Math.min(
                ...recipes
                  .filter(
                    (v) => v.pitch === recipe.pitch && v.slit === recipe.slit && v.bridge === recipe.bridge
                  )
                  .map((v) => v.radius)
              ),
          });
      }
      station += span.length;
    }
    wall.bend = combineBends(bands);
    if (project.joinery === 'overlap') {
      // The starting blank reaches the underside and overlaps the next strip
      // at a square corner. A smooth seam still divides adjacent blanks.
      const extension = fingerAtEnd[i] ? t : 0;
      wall.height += t;
      wall.width += extension;
      wall.stockOffset = {x: extension / 2, y: -wall.height / 2};
      wall.pose = {z: 0, tiltX: 90, tiltY: 0};
      wall.u += Math.sin(run.heading) * t / 2;
      wall.v -= Math.cos(run.heading) * t / 2;
      if (wall.bend) wall.mountJoint = {mode: 'none', perimeter: true, flush: false, count: 1, margin: 0};
      return wall;
    }
    const atStart = smoothSeams[i],
      atEnd = smoothSeams[(i + 1) % runs.length];
    // A tab can span several short fitted arcs along a smooth strip.
    if (!runsForTabs.length && (atStart || atEnd)) runsForTabs.push({start: -width / 2, length: width});
    if (!runsForTabs.length)
      throw new Error(
        'There is too little room for a floor joint. Enlarge the outline or use thinner stock.'
      );
    wall.tabWidth = Math.max(1, Math.min(10, 2 * t, ...runsForTabs.map((s) => s.length * 0.65)));
    const patterns = wall.bend ? hingePatterns(wall.bend, t) : [];
    const half = wall.tabWidth / 2;
    const snapTab = (center: number, min: number, max: number, atSeam = false) =>
      alignTabToKerfs(patterns, wall.tabWidth, center, min, max, atSeam);
    // Leave room at the receiving end for the adjoining strip's fingers.
    const firstCenter = -width / 2 + half + (fingerAtEnd.at(i - 1) ? 1.25 * t + 0.1 : 0);
    const regular = runsForTabs.flatMap((s) => {
      const count = Math.max(1, Math.ceil(s.length / 35), s.length >= wall.tabWidth * 3.5 ? 2 : 1);
      const cell = s.length / count;
      return Array.from({length: count}, (_, j) => s.start + cell * j).flatMap((begin) => {
        const min = Math.max(firstCenter, begin + half),
          max = begin + cell - half;
        return min <= max ? [snapTab(Math.max(min, begin + cell / 2), min, max)] : [];
      });
    });
    // Both sides of a smooth butt seam seat in the floor. Set each notch
    // back half a stock thickness so they leave a web between them.
    const endTabs: number[] = [];
    const nearestEnd = width / 2 - t / 2 - half;
    if (atStart || atEnd) {
      const room = width - t - wall.tabWidth;
      if (room < 0 || (atStart && atEnd && room < wall.tabWidth + t))
        throw new Error('The wall strip is too short for its end tabs. Move the seams farther apart.');
      // Allow up to another half thickness of setback for kerf alignment.
      const adjustment =
        atStart && atEnd ? Math.min(t / 2, (room - wall.tabWidth - t) / 2) : Math.min(t / 2, room);
      if (atStart) endTabs.push(snapTab(-nearestEnd, -nearestEnd, -nearestEnd + adjustment, true));
      if (atEnd) endTabs.push(snapTab(nearestEnd, nearestEnd - adjustment, nearestEnd, true));
    }
    const centers = [
      ...endTabs,
      ...regular.filter((center) => endTabs.every((end) => Math.abs(center - end) >= wall.tabWidth + t)),
    ].sort((a, b) => a - b);
    if (!centers.length)
      throw new Error(
        'There is too little room for a floor joint. Enlarge the outline or use thinner stock.'
      );
    if (centers.length > 100) throw new Error('The wall strip exceeds the supported blank size. Add a seam.');
    // Stations are measured along the developed strip, including its bends.
    wall.mountJoint = {
      mode: 'tabs',
      flush: inset === 0,
      perimeter: true,
      count: centers.length,
      margin: Math.max(0, Math.min(2 * t, (runsForTabs[0].length - wall.tabWidth) / 4)),
      ...(endTabs.length || patterns.length || runsForTabs.length > 1 ? {centers} : {}),
    };
    return wall;
  });
  if (project.joinery === 'overlap')
    return {project: {...project, parts: [...project.parts, group, ...walls]}, group, closed};
  const joints = [...(project.joints ?? [])];
  if (walls.length > 1)
    walls.forEach((wall, i) => {
      const next = (i + 1) % walls.length;
      if (!fingerAtEnd[i]) return;
      joints.push({
        ...newJoint(wall.id, walls[next].id, 'finger'),
        wallEnd: true,
        flip: true,
        pitch: Math.max(4, 2 * t),
      });
    });
  return {project: {...project, parts: [...project.parts, group, ...walls], joints}, group, closed};
}

// Only members rising from a common mounting plane share this height control.
// Stock-driven outlines keep their mounting edge at y=0 as their height changes.
export function assemblyHeight(scene: Scene, id: string) {
  const group = scene.byId.get(id);
  if (group?.part.kind !== 'assembly' || group.part.stack) return;
  const groups = new Set([id]);
  for (const owner of groups) {
    for (const node of scene.byId.values())
      if (node.part.owner === owner && node.part.kind === 'assembly') {
        if (node.part.parent !== owner || node.part.stack || node.part.face !== 1) return;
        groups.add(node.part.id);
      }
  }
  const walls = scene.pieces.filter((p) => p.part.owner && groups.has(p.part.owner));
  if (
    !walls.length ||
    walls.some(
      (p) =>
        p.part.kind !== 'panel' ||
        p.part.parent !== p.part.owner ||
        p.part.flat ||
        p.part.face !== walls[0].part.face ||
        p.part.bend?.axis === 'Y' ||
        p.part.bendPlacement ||
        (p.part.pose
          ? p.part.pose.tiltX !== 90 || p.part.pose.tiltY !== 0 ||
            Math.abs((p.part.stockOffset?.y ?? 0) + p.part.height / 2) > 0.00001
          : !!p.part.stockOffset?.y) ||
        !resizeFrame(p)
    )
  )
    return;
  const high = walls.reduce((a, b) => (a.part.height > b.part.height ? a : b));
  const p = high.part;
  const local = (y: number) =>
    p.bend ? foldedPoint(0, y, -p.thickness / 2, p.bend, p.thickness) : new Vector3(0, y, -p.thickness / 2);
  const top = local(-p.height).applyMatrix4(high.world);
  const up = local(-p.height - 1)
    .applyMatrix4(high.world)
    .sub(top)
    .normalize();
  return {
    height: p.height - (p.pose ? p.thickness : 0),
    top,
    up,
    ids: new Set(walls.map((w) => w.part.id)),
    min: p.pose ? 1 : Math.ceil((p.height / Math.min(...walls.map((w) => w.part.height))) * 10) / 10,
  };
}
export function resizeAssemblyHeight(project: Project, ids: Set<string>, value: number) {
  const members = project.parts.filter((p) => ids.has(p.id));
  const foot = (part: Part) => part.pose ? part.thickness : 0;
  const tallest = Math.max(...members.map((p) => p.height - foot(p)));
  const resized = (p: Part) => Number((((p.height - foot(p)) * value) / tallest + foot(p)).toFixed(5));
  if (
    !Number.isFinite(value) ||
    !members.length ||
    value > 600 ||
    members.some((p) => resized(p) < 1 - 1e-8 || resized(p) > 600)
  )
    return project;
  return {
    ...project,
    parts: project.parts.map(p => {
      if (!ids.has(p.id)) return p;
      const height = resized(p);
      const stockOffset = p.pose ? {x: p.stockOffset?.x ?? 0, y: -height / 2} : p.stockOffset;
      return {...p, height, stockOffset};
    }),
  };
}
