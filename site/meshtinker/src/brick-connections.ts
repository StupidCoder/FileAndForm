import type { Brick, BrickLayout, BrickTurn } from './brickify';

export function taperPosition(turn: BrickTurn, x: number, z: number) {
  switch (turn) {
    case 1: return x;
    case 2: return 2 - z;
    case 3: return 2 - x;
    default: return z;
  }
}

export function brickConnects(brick: Brick, x: number, z: number, side: 'top' | 'bottom') {
  if ((side === 'top' && brick.shape === 'slope') || (side === 'bottom' && brick.shape === 'inverted')) {
    return taperPosition(brick.turn ?? 0, x + .5, z + .5) < 1;
  }
  return true;
}

export type BrickAssemblyStep = { piece: number; direction: 'base' | 'above' | 'below' };
export type BrickAssembly = { steps: BrickAssemblyStep[]; groups: number; blocked: number };

export function planBrickAssembly({ bricks, size: [nx, ny, nz] }: Pick<BrickLayout, 'bricks' | 'size'>): BrickAssembly {
  const tiles = nx * nz;
  const studs = new Int32Array(tiles * ny).fill(-1);
  const links: number[][] = bricks.map(() => []);
  const forStud = (brick: Brick, visit: (tile: number, x: number, z: number) => void) => {
    for (let z = 0; z < brick.depth; z++) for (let x = 0; x < brick.width; x++) {
      visit(brick.x + x + (brick.z + z) * nx, x, z);
    }
  };
  bricks.forEach((brick, i) => forStud(brick, (tile, x, z) => {
    if (brickConnects(brick, x, z, 'top')) studs[tile + brick.y * tiles] = i;
  }));
  bricks.forEach((brick, i) => {
    if (brick.y === 0) return;
    const below = new Set<number>();
    forStud(brick, (tile, x, z) => {
      const neighbor = studs[tile + (brick.y - 1) * tiles];
      if (neighbor >= 0 && brickConnects(brick, x, z, 'bottom')) below.add(neighbor);
    });
    for (const neighbor of below) {
      links[i].push(neighbor);
      links[neighbor].push(i);
    }
  });

  const steps: BrickAssemblyStep[] = [];
  let groups = 0;
  const seen = new Uint8Array(bricks.length);
  for (let seed = 0; seed < bricks.length; seed++) {
    if (seen[seed]) continue;
    groups++;
    const component = [seed];
    seen[seed] = 1;
    let base = seed;
    for (let i = 0; i < component.length; i++) {
      const piece = component[i];
      const brick = bricks[piece], first = bricks[base];
      if (brick.y < first.y || (brick.y === first.y && brick.width * brick.depth > first.width * first.depth)) base = piece;
      for (const other of links[piece]) if (!seen[other]) {
        seen[other] = 1;
        component.push(other);
      }
    }
    const forward = planForward(base, []);
    if (forward.length === component.length) {
      steps.push(...forward);
      continue;
    }
    // A forward sweep can close a path too early. Try starting from the
    // finished group as well, peeling accessible pieces without splitting it.
    const peeled = peel(component, base);
    const reverse = peeled.length ? planForward(base, peeled) : [];
    let best = reverse.length > forward.length ? reverse : forward;
    if (best.length < component.length) {
      // Some groups assemble more cleanly from their middle or top.
      const flexible = peel(component);
      const deferred = new Set(flexible);
      const start = component.find(piece => !deferred.has(piece))!;
      const alternative = planForward(start, flexible);
      if (alternative.length > best.length) best = alternative;
    }
    steps.push(...best);
  }
  return { steps, groups, blocked: bricks.length - steps.length };

  function planForward(base: number, defer: number[]) {
    const placed = new Set<number>();
    const deferred = new Set(defer);
    const lowest = new Int16Array(tiles).fill(ny), highest = new Int16Array(tiles).fill(-1);
    const ready = new Set<number>();
    const order: BrickAssemblyStep[] = [];
    place(base, 'base');
    for (const piece of ready) {
      const direction = insertion(piece);
      if (direction) place(piece, direction);
      ready.delete(piece);
    }
    for (let i = defer.length - 1; i >= 0; i--) {
      const piece = defer[i], direction = insertion(piece);
      if (direction) place(piece, direction);
    }
    return order;

    function insertion(piece: number) {
      const brick = bricks[piece];
      let above = false, below = false;
      for (const other of links[piece]) if (placed.has(other)) {
        if (bricks[other].y < brick.y) above = true;
        else below = true;
      }
      // A straight vertical insertion sweeps the physical footprint.
      forStud(brick, tile => {
        if (highest[tile] > brick.y) above = false;
        if (lowest[tile] < brick.y) below = false;
      });
      return above ? 'above' : below ? 'below' : undefined;
    }

    function place(piece: number, direction: BrickAssemblyStep['direction']) {
      const brick = bricks[piece];
      order.push({ piece, direction });
      placed.add(piece);
      forStud(brick, tile => {
        highest[tile] = Math.max(highest[tile], brick.y);
        lowest[tile] = Math.min(lowest[tile], brick.y);
      });
      for (const other of links[piece]) if (!placed.has(other) && !deferred.has(other)) ready.add(other);
    }
  }

  function peel(component: number[], base?: number) {
    const remaining = new Set(component);
    const columns = new Map<number, number[]>();
    const removed: number[] = [];
    const marks = new Int32Array(bricks.length);
    let visit = 0;
    for (const piece of component) forStud(bricks[piece], tile => {
      const column = columns.get(tile);
      if (column) column.push(piece);
      else columns.set(tile, [piece]);
    });
    for (const pieces of columns.values()) pieces.sort((a, b) => bricks[a].y - bricks[b].y);
    while (remaining.size > 1) {
      let choice: number | undefined, fewestLinks = Infinity;
      for (const piece of remaining) {
        if (piece === base) continue;
        const neighbors = links[piece].filter(other => remaining.has(other));
        if (neighbors.length >= fewestLinks || !canSlideOut(piece, neighbors) || !canDetach(piece, neighbors)) continue;
        choice = piece;
        fewestLinks = neighbors.length;
        if (fewestLinks === 1) break;
      }
      if (choice === undefined) break;
      const piece = choice;
      remaining.delete(piece);
      removed.push(piece);
      forStud(bricks[piece], tile => {
        const column = columns.get(tile)!;
        column.splice(column.indexOf(piece), 1);
      });
    }
    return removed;

    function canSlideOut(piece: number, neighbors: number[]) {
      const brick = bricks[piece];
      let top = neighbors.some(other => bricks[other].y < brick.y);
      let bottom = neighbors.some(other => bricks[other].y > brick.y);
      forStud(brick, tile => {
        const column = columns.get(tile)!;
        top &&= column.at(-1) === piece;
        bottom &&= column[0] === piece;
      });
      return top || bottom;
    }

    function canDetach(piece: number, neighbors: number[]) {
      if (neighbors.length <= 1) return true;
      const targets = new Set(neighbors.slice(1));
      const queue = [neighbors[0]];
      marks[neighbors[0]] = ++visit;
      for (let i = 0; i < queue.length; i++) {
        for (const other of links[queue[i]]) {
          if (other === piece || !remaining.has(other) || marks[other] === visit) continue;
          marks[other] = visit;
          targets.delete(other);
          if (!targets.size) return true;
          queue.push(other);
        }
      }
      return false;
    }
  }
}
