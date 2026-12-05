// A missing fraction marks work whose size the geometry kernel does not expose.
export type WorkProgress = {
  label: string;
  fraction?: number;
  // A stage can contain retries or several parts, each with its own local fraction.
  phaseFraction?: number;
  phase?: number;
  phases?: number;
  attempt?: number;
};
export type ReportWork = (progress: WorkProgress) => void;

export const fusedMeltPhases = ['Preparing puddle footprint', 'Sampling cross-sections', 'Building puddle surface',
  'Transferring surface colours', 'Checking the melted mesh', 'Finishing preview'] as const;
export const surfaceMeltPhases = ['Preparing melt surface', 'Moving vertices', 'Checking the melted mesh', 'Finishing preview'] as const;

export type MeltPhase = typeof fusedMeltPhases[number] | typeof surfaceMeltPhases[number] | 'Softening overhangs';
export type ReportMelt = (label: MeltPhase, fraction?: number) => void;
