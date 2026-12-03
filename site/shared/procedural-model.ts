import { BoxGeometry, SphereGeometry, TorusGeometry, TorusKnotGeometry } from 'three';

export const primitiveModels = [
  { id: 'torus', label: 'Torus' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'torusknot', label: 'Torus knot' },
  { id: 'cube', label: 'Cube' },
] as const;
export type Primitive = typeof primitiveModels[number]['id'];
export interface PrimitiveParameters {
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
  }
}
