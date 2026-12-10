import {rect} from '../../cutcharm/src/geometry';
import type {Part, Project} from './model';

// Panels mounted upright have their origin on the seating edge. Flat panels use the centre.
function profileCenterY(part: Part, height: number) {
  return part.pose || part.flat || !part.parent ? 0 : -height / 2;
}

/** Resolve authored geometry in this instance's coordinates, before generating any joint or fastener. */
export function resolveProfile(project: Project, part: Part): Part {
  if (!part.profileSource) return part;
  const source = project.parts.find((p) => p.id === part.profileSource)!;
  const {width, height, paths, orderedDesign, design, marks} = source;
  const dy = profileCenterY(part, height) - profileCenterY(source, height);
  return {
    ...part,
    width,
    stockOffset: source.stockOffset,
    height,
    paths,
    orderedDesign,
    design: dy ? design?.map((s) => ({...s, y: s.y + dy})) : design,
    marks: dy ? marks?.map((mark) => ({...mark, y: mark.y + dy})) : marks,
  };
}

export function detachProfile(project: Project, part: Part): Part {
  return {...resolveProfile(project, part), profileSource: undefined};
}

export function copyPart(project: Project, part: Part, name: string, linked = false): Part {
  const snapshot = detachProfile(project, part);
  return {
    ...snapshot,
    id: crypto.randomUUID(),
    name: name.slice(0, 100),
    u: Math.min(600, part.pose ? part.u + snapshot.width + 5 : (part.parent ? part.u : 0) + part.tabWidth + 4),
    v: part.pose || part.parent ? part.v : 0,
    parent: part.pose ? part.parent : part.parent ?? part.id,
    flat: part.pose || part.parent ? part.flat : true,
    layer: undefined,
    ...(linked && {
      profileSource: part.profileSource ?? part.id,
      paths: [rect(0, 0, 1, 1)],
      design: undefined,
      orderedDesign: undefined,
      marks: undefined,
    }),
  };
}
