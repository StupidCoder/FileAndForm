import { BoxGeometry, SphereGeometry, TorusGeometry, TorusKnotGeometry } from 'three';
import { solidParameters, isProceduralSolid, type ProceduralSettings } from './procedural-controls';
import { rosette, spiralShell, terrainTile, twistedLoft } from './procedural-solids';
import { gyroid } from './procedural-gyroid';

export const primitiveModels = [
  { id: 'torus', label: 'Torus' },
  { id: 'torusknot', label: 'Torus knot' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'cube', label: 'Cube' },
  { id: 'rosette', label: 'Rosette', direction: [0, 1, .34] },
  { id: 'twisted-loft', label: 'Twisted Loft', direction: [1, .63, 2] },
  { id: 'terrain-tile', label: 'Terrain Tile', direction: [-.5, 1, .64] },
  { id: 'spiral-shell', label: 'Spiral Shell', direction: [.16, .15, 1] },
  { id: 'gyroid', label: 'Gyroid', direction: [1, .6, 2] },
] as const;
export type Primitive = typeof primitiveModels[number]['id'];
export interface PrimitiveParameters extends ProceduralSettings {
  procTube: number;
  procP: number;
  procQ: number;
  procSquash: number;
  procBoxW: number;
  procBoxD: number;
}
export const primitiveDefaults: PrimitiveParameters = {
  procTube: .13, procP: 2, procQ: 3, procSquash: 1, procBoxW: 1, procBoxD: 1,
};
export const isPrimitive = (id: string): id is Primitive => primitiveModels.some(shape => shape.id === id);
export function defaultPrimitiveParameters(id: Primitive): PrimitiveParameters {
  return isProceduralSolid(id) ? { ...primitiveDefaults, ...solidParameters(id, {}) } : { ...primitiveDefaults };
}

const clamp = (n: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;

export function makePrimitive(id: Primitive, p: PrimitiveParameters) {
  const tube = clamp(p.procTube, .01, .49, .18);
  switch (id) {
    case 'torus': return new TorusGeometry(.5, tube, 32, 96);
    case 'sphere': return new SphereGeometry(.5, 64, 48).scale(1, clamp(p.procSquash, .1, 5, 1), 1);
    case 'torusknot': return new TorusKnotGeometry(.36, tube, 220, 32,
      Math.round(clamp(p.procP, 1, 32, 2)), Math.round(clamp(p.procQ, 1, 32, 3)));
    case 'cube': return new BoxGeometry(clamp(p.procBoxW, .1, 5, 1), 1, clamp(p.procBoxD, .1, 5, 1));
    case 'rosette': return rosette(solidParameters(id, p));
    case 'twisted-loft': return twistedLoft(solidParameters(id, p));
    case 'terrain-tile': return terrainTile(solidParameters(id, p));
    case 'spiral-shell': return spiralShell(solidParameters(id, p));
    case 'gyroid': return gyroid(solidParameters(id, p));
  }
}
