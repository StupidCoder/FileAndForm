import {detachProfile} from './profiles';
import {arrangeLayers, orderedLayers} from './layers';
import {cabinetBase, descendants, positionParent, type Part, type Project} from './model';

// Ownership defines tree membership. A panel mounted on a wall can belong to a different assembly.
export function includeMembers(parts: Part[], ids: Iterable<string>): Set<string> {
  const members = new Set(ids);
  for (const id of members) {
    for (const part of parts) if (part.owner === id) members.add(part.id);
  }
  return members;
}

export function deletionBlock(project: Project, part: Part) {
  if (part.kind === 'panel' && !part.parent && project.parts.length > 1 &&
    (project.joinery !== 'overlap' || project.parts.filter(p => p.kind === 'panel').length === 1))
    return 'The scene needs its base panel.';
  const branch = includeMembers(project.parts, [part.id]);
  const layers = part.layer ? orderedLayers(project, part.owner!) : [];
  if (layers.length > 1 && layers[0] === part) return 'Remove the other layers before the backing plate.';
  const used = project.parts.some(
    (p) =>
      !branch.has(p.id) &&
      ((p.parent && branch.has(p.parent) && !layers.includes(p)) ||
        (p.freePlane && branch.has(p.freePlane)) ||
        (p.opposite && branch.has(p.opposite)))
  );
  return used ? 'Move attached parts to another support first.' : undefined;
}

export function deletePart(project: Project, part: Part): Project {
  if (deletionBlock(project, part)) return project;
  const branch = includeMembers(project.parts, [part.id]);
  const parts = project.parts
    .filter((p) => !branch.has(p.id))
    .map((p) => (p.profileSource && branch.has(p.profileSource) ? detachProfile(project, p) : p));
  const next = {
    ...project,
    parts,
    veneerCovers: project.veneerCovers?.filter(cover => !branch.has(cover.source) && !branch.has(cover.panel)),
    faceGlues: project.faceGlues?.filter(glue => !branch.has(glue.source) && !branch.has(glue.target)),
    edgeJoints: project.edgeJoints?.filter(j => !branch.has(j.wall) && !branch.has(j.receiver)),
    joints: project.joints?.filter((j) => !branch.has(j.a) && !branch.has(j.b)),
  };
  if (!part.layer) return next;
  const stack = project.parts.find((p) => p.id === part.owner)!;
  const layers = orderedLayers(project, stack.id).filter((p) => p.id !== part.id);
  if (layers.length) return arrangeLayers(next, stack, layers);
  return {...next, parts: next.parts.map((p) => (p === stack ? {...p, stack: undefined} : p))};
}

export interface TreeDestination {
  parent?: string | null;
  owner: string | null;
  before: string | null;
}

// Express a point and its in-plane axes in the coordinates of the underlying panel.
function panelCoordinates(parts: Part[], parent: string | null, part: Part) {
  let {u, v, angle, face} = part;
  let plane = parts.find((p) => p.id === parent);
  while (plane?.kind === 'assembly' && plane.parent) {
    const radians = (plane.angle * Math.PI) / 180;
    const c = Math.cos(radians),
      s = Math.sin(radians);
    [u, v] = [plane.u + c * u - s * plane.face * v, plane.v + s * u + c * plane.face * v];
    angle = plane.angle + plane.face * angle;
    face = (plane.face * face) as Part['face'];
    const next = plane.parent;
    plane = parts.find((p) => p.id === next);
  }
  return {support: plane, u, v, angle: angle % 360, face};
}

function changeOwner(project: Project, source: Part, owner: string | null): Part[] | undefined {
  const {parts} = project;
  const group = parts.find((p) => p.id === owner);
  if ((owner !== null && group?.kind !== 'assembly') || source.layer || source === cabinetBase(parts)) return;
  if (owner && (includeMembers(parts, [source.id]).has(owner) || descendants(parts, source.id).has(owner)))
    return;

  // A pristine group inherits the first member's mounting plane. The group can
  // then move the member and its joints together, starting at their original pose.
  const adopt =
    group &&
    group.owner === source.owner &&
    group.freePlane === undefined &&
    !group.parent &&
    !group.u &&
    !group.v &&
    !group.angle &&
    group.face === 1 &&
    !parts.some((p) => p.owner === group.id || positionParent(p) === group.id);
  const target = adopt ? {...group, parent: source.parent} : group;
  const from = panelCoordinates(parts, positionParent(source), source);
  const preserve = {...source, owner};
  if (source.kind === 'assembly' && !source.parent) {
    const reference = positionParent(source);
    preserve.freePlane = reference === owner ? undefined : reference;
  }
  let moved = preserve;
  if (target) {
    const to = panelCoordinates(parts, positionParent(target), target);
    if (from.support === to.support && (!from.support || (source.parent && target.parent))) {
      const radians = (to.angle * Math.PI) / 180;
      const c = Math.cos(radians),
        s = Math.sin(radians);
      const x = from.u - to.u,
        y = from.v - to.v;
      moved = {
        ...moved,
        freePlane: undefined,
        parent: source.parent ? target.id : null,
        u: c * x + s * y,
        v: to.face * (-s * x + c * y),
        angle: (to.face * (from.angle - to.angle)) % 360,
        face: (to.face * from.face) as Part['face'],
      };
    }
  } else if (source.kind === 'assembly' && !source.parent && !from.support) {
    moved = {...moved, freePlane: undefined, u: from.u, v: from.v, angle: from.angle, face: from.face};
  }
  // An explicit mount on a shelf, wall or other workplane survives tree edits.
  // Unwrap the former owner's plane when taking a member out of a mounted assembly.
  if (
    source.parent &&
    moved.parent === source.parent &&
    source.parent === source.owner &&
    from.support &&
    from.support.id !== source.parent
  ) {
    moved = {...moved, parent: from.support.id, u: from.u, v: from.v, angle: from.angle, face: from.face};
  }
  if (Math.abs(moved.u) > 600 || Math.abs(moved.v) > 600) {
    moved = preserve;
  }
  const next = parts.map((p) => (p === source ? moved : p === group && target ? target : p));
  if (next.some((p) => p.opposite && (p.opposite === p.parent || descendants(next, p.id).has(p.opposite))))
    return;
  return next;
}

export function moveScenePart(project: Project, id: string, {owner, before}: TreeDestination): Project {
  const source = project.parts.find((p) => p.id === id);
  if (
    !source ||
    id === before ||
    (before !== null && !project.parts.some((p) => p.id === before && p.owner === owner))
  )
    return project;
  if (source.owner === owner) {
    const siblings = project.parts.filter((p) => p.owner === owner);
    if ((siblings[siblings.indexOf(source) + 1]?.id ?? null) === before) return project;
  }
  let parts: Part[] | undefined = project.parts;
  if (source.owner !== owner) {
    if (project.joinery === 'overlap' && source.pose) {
      if (source.layer || (owner !== null && (
        project.parts.find(p => p.id === owner)?.kind !== 'assembly' ||
        includeMembers(project.parts, [id]).has(owner)
      ))) return project;
      const moved = {...source, owner};
      if (source.kind === 'assembly' && !source.parent) moved.freePlane = positionParent(source);
      parts = project.parts.map(p => p === source ? moved : p);
    } else parts = changeOwner(project, source, owner);
  }
  if (!parts) return project;
  const moved = parts.find((p) => p.id === id)!;
  const ordered = parts.filter((p) => p.id !== id);
  ordered.splice(before === null ? ordered.length : ordered.findIndex((p) => p.id === before), 0, moved);
  return {...project, parts: ordered};
}
