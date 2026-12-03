function slider<K extends string>(key: K, label: string, value: number, min: number, max: number, step = 1) {
  return { key, label, value, min, max, step };
}

export const proceduralControls = {
  rosette: [
    slider('petals', 'Petals', 8, 3, 16),
    slider('petalRings', 'Petal rings', 2, 1, 3),
    slider('petalDepth', 'Relief height (%)', 24, 8, 50),
    slider('centerSize', 'Center size (%)', 20, 10, 40),
    slider('petalTwist', 'Petal twist (°)', 12, -60, 60),
  ],
  'twisted-loft': [
    slider('profileSides', 'Profile sides', 4, 3, 10),
    slider('profileRoundness', 'Corner roundness (%)', 18, 0, 100),
    slider('loftTwist', 'Twist (°)', 100, -270, 270),
    slider('loftTaper', 'Top width (%)', 83, 45, 130),
    slider('loftHeight', 'Height (%)', 130, 50, 200),
    slider('loftWall', 'Wall thickness (%)', 16, 0, 40),
  ],
  'terrain-tile': [
    slider('terrainSeed', 'Seed', 7, 0, 9999),
    slider('peaks', 'Peaks', 3, 1, 7),
    slider('terrainHeight', 'Relief height (%)', 31, 10, 65),
    slider('ridgeStrength', 'Ridges (%)', 38, 0, 100),
    slider('edgeFalloff', 'Flatten edges (%)', 85, 0, 100),
  ],
  'spiral-shell': [
    slider('shellTurns', 'Turns', 1.65, 1, 2.25, .05),
    slider('shellGrowth', 'Growth (%)', 21, 14, 30),
    slider('shellRibs', 'Ribs', 30, 0, 64),
    slider('ribDepth', 'Rib depth (%)', 22, 0, 45),
  ],
  gyroid: [
    slider('gyroidRepeats', 'Repeats', 1.5, 1, 3, .25),
    slider('gyroidBand', 'Band thickness (%)', 48, 20, 70),
  ],
} as const;

export type ProceduralSolid = keyof typeof proceduralControls;
type Control = typeof proceduralControls[ProceduralSolid][number];
export type ProceduralSettings = Partial<Record<Control['key'], number>>;

export function isProceduralSolid(id: string): id is ProceduralSolid {
  return Object.hasOwn(proceduralControls, id);
}

export function solidParameters<T extends ProceduralSolid>(id: T, stored: ProceduralSettings) {
  type Key = typeof proceduralControls[T][number]['key'];
  return Object.fromEntries(proceduralControls[id].map(control => {
    const value = stored[control.key];
    return [control.key, Number.isFinite(value) ? Math.min(control.max, Math.max(control.min, value!)) : control.value];
  })) as Record<Key, number>;
}
