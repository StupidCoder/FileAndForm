import {detachProfile} from './profiles';
import {arrangeLayers, orderedLayers} from './layers';
import {cabinetBase, descendants, positionParent, type Part, type Project} from './model';
import {pairKey} from './joinery';

// Ownership defines tree membership. A panel mounted on a wall can belong to a different assembly.
export function includeMembers(parts: Part[], ids: Iterable<string>): Set<string> {
  const members = new Set(ids);
  for (const id of members) {
    for (const part of parts) if (part.owner === id) members.add(part.id);
  }
  return members;
}

function assemblyIds(parts: Part[], retained = new Map<string, string>()) {
  // Overlap joints use ID order to select the first side of a joint.
  const missing = parts.map(part => part.id).filter(id => !retained.has(id)).sort((a, b) => a.localeCompare(b));
  const ids = missing.map(() => crypto.randomUUID()).sort((a, b) => a.localeCompare(b));
  return new Map([...retained, ...missing.map((id, i) => [id, ids[i]] as const)]);
}

function remapMember(part: Part, ids: Map<string, string>): Part {
  const remap = (id: string | null) => id === null ? null : ids.get(id) ?? id;
  return {
    ...part,
    id: ids.get(part.id)!,
    owner: remap(part.owner),
    parent: remap(part.parent),
    freePlane: part.freePlane === undefined ? undefined : remap(part.freePlane),
    opposite: remap(part.opposite),
    profileSource: part.profileSource ? ids.get(part.profileSource) ?? part.profileSource : undefined,
    assemblyLink: undefined,
  };
}

function copyAssemblyConnections(project: Project, ids: Map<string, string>, oldMembers = new Set<string>()): Project {
  const isInternal = (a: string, b: string) => oldMembers.has(a) && oldMembers.has(b);
  const existing = new Set(project.parts.map(part => part.id));
  const keep = (a: string, b: string) => existing.has(a) && existing.has(b) && !isInternal(a, b);
  const copyPairs = <K extends string, T extends Record<K, string>>(records: T[] | undefined, first: K, second: K) =>
    records?.filter(record => keep(record[first], record[second])).concat(records.flatMap(record => {
      const a = ids.get(record[first]);
      const b = ids.get(record[second]);
      return a && b ? [{...record, [first]: a, [second]: b}] : [];
    }));
  const overlapOverrides: Project['overlapOverrides'] = project.overlapOverrides && {};
  if (overlapOverrides && project.overlapOverrides) {
    for (const [key, settings] of Object.entries(project.overlapOverrides)) {
      const [a, b]: string[] = JSON.parse(key);
      if (keep(a, b)) overlapOverrides[key] = settings;
      const first = ids.get(a), second = ids.get(b);
      if (first && second) overlapOverrides[pairKey(first, second)] = settings;
    }
  }
  return {
    ...project,
    overlapOverrides,
    faceGlues: copyPairs(project.faceGlues, 'source', 'target'),
    edgeJoints: copyPairs(project.edgeJoints, 'wall', 'receiver'),
    joints: copyPairs(project.joints, 'a', 'b'),
    veneerCovers: copyPairs(project.veneerCovers, 'source', 'panel'),
  };
}

export function copyAssembly(
  project: Project, assembly: Part, members: Set<string>, name: string, linked: boolean,
  position: Pick<Part, 'u' | 'v' | 'pose'>
) {
  const branch = project.parts.filter(part => members.has(part.id));
  const ids = assemblyIds(branch);
  const root = ids.get(assembly.id)!;
  const source = assembly.assemblyLink?.source ?? assembly.id;
  const sourceMembers = assembly.assemblyLink
    ? Object.entries(assembly.assemblyLink.members).map(([original, instance]) => [original, ids.get(instance)!] as const)
    : [...ids].filter(([id]) => id !== assembly.id);
  const copies = branch.map(part => {
    const snapshot = !linked && part.profileSource && !ids.has(part.profileSource) ? detachProfile(project, part) : part;
    const copy = remapMember(snapshot, ids);
    if (part.id !== assembly.id) return copy;
    return {
      ...copy,
      ...position,
      name: name.slice(0, 100),
      assemblyLink: linked ? {source, members: Object.fromEntries(sourceMembers)} : undefined,
    };
  });
  return {project: copyAssemblyConnections({...project, parts: [...project.parts, ...copies]}, ids), root};
}

export function linkedAssemblyMembers(project: Project) {
  const sources = new Map<string, string>();
  for (const part of project.parts) {
    if (!part.assemblyLink) continue;
    for (const [source, id] of Object.entries(part.assemblyLink.members)) sources.set(id, source);
  }
  return sources;
}

export function validAssemblyLinks(project: Project) {
  const byId = new Map(project.parts.map(part => [part.id, part]));
  const instances = new Set<string>();
  for (const part of project.parts) {
    const link = part.assemblyLink;
    if (link === undefined) continue;
    if (part.kind !== 'assembly' || !link || typeof link.source !== 'string' ||
      byId.get(link.source)?.kind !== 'assembly' || part.id === link.source ||
      !link.members || typeof link.members !== 'object' || Array.isArray(link.members)) return false;
    const sourceBranch = includeMembers(project.parts, [link.source]);
    const instanceBranch = includeMembers(project.parts, [part.id]);
    if (sourceBranch.has(part.id) || instanceBranch.has(link.source)) return false;
    for (const [source, instance] of Object.entries(link.members)) {
      if (source === link.source || instance === part.id || !sourceBranch.has(source) || !instanceBranch.has(instance) ||
        byId.get(source)?.kind !== byId.get(instance)?.kind || byId.get(instance)?.assemblyLink || instances.has(instance))
        return false;
      instances.add(instance);
    }
  }
  return project.parts.every(part => !part.assemblyLink || !instances.has(part.assemblyLink.source));
}

export function syncLinkedAssemblies(project: Project): Project | undefined {
  let next = project;
  const pending = new Set(project.parts.filter(part => part.assemblyLink).map(part => part.id));
  while (pending.size) {
    // Update linked subassemblies before copying a source branch that contains them.
    const ready = next.parts.find(part => {
      if (!pending.has(part.id)) return false;
      const branch = includeMembers(next.parts, [part.assemblyLink!.source]);
      return ![...branch].some(id => pending.has(id));
    });
    if (!ready) return;
    pending.delete(ready.id);
    const link = ready.assemblyLink!;
    const source = next.parts.find(part => part.id === link.source);
    if (!source) {
      next = {...next, parts: next.parts.map(part => part === ready ? {...part, assemblyLink: undefined} : part)};
      continue;
    }
    const branch = includeMembers(next.parts, [source.id]);
    const oldMembers = new Set(Object.values(link.members));
    const retained = new Map(Object.entries(link.members).filter(([id]) => branch.has(id)));
    const definition = next.parts.filter(part => part.id !== source.id && branch.has(part.id));
    const ids = assemblyIds(definition, retained);
    const kept = new Set(retained.values());
    const removed = new Set([...oldMembers].filter(id => !kept.has(id)));
    // A part outside the instance may still be mounted on a member that was removed.
    if (next.parts.some(part => !oldMembers.has(part.id) &&
      [part.parent, part.freePlane, part.opposite].some(id => id && removed.has(id)))) return;
    const instanceLink = {source: source.id, members: Object.fromEntries(ids)};
    ids.set(source.id, ready.id);
    const copies = definition.map(part => remapMember(part, ids));
    const parts = next.parts.flatMap(part => part === ready ? [{...ready, assemblyLink: instanceLink}, ...copies]
      : oldMembers.has(part.id) ? [] : [part]);
    if (parts.length > 60) return;
    next = copyAssemblyConnections({...next, parts}, ids, new Set([ready.id, ...oldMembers]));
    // Panel clones made from a removed member keep their last authored design.
    next.parts = next.parts.map(part => part.profileSource && removed.has(part.profileSource)
      ? detachProfile(project, part)
      : part);
  }
  return next;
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
