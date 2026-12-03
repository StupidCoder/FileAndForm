import type { AssemblyPiece, AssemblyContact, AssemblyAnalysis, AssemblyConnection, AssemblyStep } from './assembly';

/** Reuse exact face intersections when pieces are omitted. */
export function assemblyFromContacts(source: AssemblyPiece[], contacts: AssemblyContact[], thickness: number): AssemblyAnalysis {
  const pieces = source.map(piece => ({ ...piece, group: 0, grounded: false, belowMm2: 0, aboveMm2: 0,
    warnings: piece.warnings.filter(warning => warning === 'Tiny piece' || warning.startsWith('Narrow ')) }));
  const lookup = new Map(pieces.map(piece => [piece.id, piece]));
  const neighbors = new Map(pieces.map(piece => [piece.id, [] as AssemblyConnection[]]));
  const kept = contacts.filter(contact => lookup.has(contact.below) && lookup.has(contact.above));
  for (const { below, above, areaMm2 } of kept) {
    lookup.get(below)!.aboveMm2 += areaMm2;
    lookup.get(above)!.belowMm2 += areaMm2;
    neighbors.get(below)!.push({ piece: above, face: 'top', areaMm2 });
    neighbors.get(above)!.push({ piece: below, face: 'bottom', areaMm2 });
  }
  // Start each group at its lowest, largest piece. At a junction, finish a
  // descending branch before continuing upward, preferring stronger joins.
  const roots = [...pieces].sort((a, b) => a.layer - b.layer || b.areaMm2 - a.areaMm2);
  const baseLayer = roots[0]?.layer;
  const areaThresholdMm2 = thickness * thickness;
  const steps: AssemblyStep[] = [];
  let groups = 0;
  for (const root of roots) {
    if (root.group) continue;
    const group = ++groups;
    const grounded = root.layer === baseLayer;
    function place(piece: AssemblyPiece) {
      const links = neighbors.get(piece.id)!;
      const connections = links.filter(link => lookup.get(link.piece)!.group === group);
      piece.group = group;
      piece.grounded = grounded;
      if (piece === root && !grounded) piece.warnings.unshift('No connection to the base');
      else if (piece === root && group > 1) piece.warnings.unshift('Separate assembly group');
      if (connections.length) {
        const contactArea = connections.reduce((sum, link) => sum + link.areaMm2, 0);
        if (contactArea < areaThresholdMm2 || contactArea < piece.areaMm2 * .1)
          piece.warnings.unshift('Small glue contact');
      }
      steps.push({ piece: piece.id, connections });
      links.sort((a, b) => Number(a.face === 'top') - Number(b.face === 'top') || b.areaMm2 - a.areaMm2);
      return links.values();
    }
    const branch = [place(root)];
    while (branch.length) {
      const next = branch[branch.length - 1].next();
      if (next.done) branch.pop();
      else {
        const piece = lookup.get(next.value.piece)!;
        if (!piece.group) branch.push(place(piece));
      }
    }
  }
  return { pieces, contacts: kept, groups, steps, widthThresholdMm: thickness, areaThresholdMm2 };
}
