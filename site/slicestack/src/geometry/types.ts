import { MAX_SLICE_LAYERS } from './limits';

export type Point2 = [number, number];
export type Point3 = [number, number, number];
export type Segment2 = [Point2, Point2];

/** Numeric values are per-layer seam tolerances in millimetres. */
export type LayerRepair = number | 'trim-branches' | 'separate-contacts';

export const DEFAULT_MIN_FEATURE_MM = 0.5;
export const MAX_MIN_FEATURE_MM = 10;

export interface TrimmedBranches {
  count: number;
  longestMm: number;
  segments: Segment2[];
  combinedContours: boolean;
}

export interface SliceSetup {
  /** Longest model dimension before rotation. Proportions are locked. */
  sizeMm: number;
  thicknessMm: number;
  /** XYZ Euler rotation of the model; layers are perpendicular to world Y. */
  rotationDeg: Point3;
  /** Sample within each fixed slab; zero is its midpoint. */
  samplingOffsetMm: number;
  repairMode?: 'strict' | 'automatic' | 'assisted';
  repairGapMm?: number;
  minimumFeatureMm?: number;
  layerRepairs?: Record<number, LayerRepair>;
}

export const DEFAULT_SLICE_SETUP: SliceSetup = {
  sizeMm: 150, thicknessMm: 3, rotationDeg: [0, 0, 0], samplingOffsetMm: 0,
};

export function validSliceSetup(value: unknown): value is SliceSetup {
  const s = value as SliceSetup | undefined;
  return !!s && Number.isFinite(s.sizeMm) && s.sizeMm >= 0.1 && s.sizeMm <= 10000
    && Number.isFinite(s.thicknessMm) && s.thicknessMm >= 0.05 && s.thicknessMm <= 100
    && Array.isArray(s.rotationDeg) && s.rotationDeg.length === 3
    && s.rotationDeg.every((angle) => Number.isFinite(angle) && Math.abs(angle) <= 180)
    && (s.repairMode === undefined || s.repairMode === 'strict' || s.repairMode === 'automatic' || s.repairMode === 'assisted')
    && (s.repairGapMm === undefined || (Number.isFinite(s.repairGapMm) && s.repairGapMm >= 0 && s.repairGapMm <= 10))
    && (s.minimumFeatureMm === undefined || (Number.isFinite(s.minimumFeatureMm)
      && s.minimumFeatureMm >= 0 && s.minimumFeatureMm <= MAX_MIN_FEATURE_MM))
    && Number.isFinite(s.samplingOffsetMm) && Math.abs(s.samplingOffsetMm) <= s.thicknessMm / 2
    && (s.layerRepairs === undefined || (s.layerRepairs && typeof s.layerRepairs === 'object' && !Array.isArray(s.layerRepairs)
      && Object.entries(s.layerRepairs).every(([index, action]) => /^\d+$/.test(index) && Number(index) < MAX_SLICE_LAYERS
        && (action === 'trim-branches' || action === 'separate-contacts' || (Number.isFinite(action) && action >= 0 && action <= 10)))));
}

export interface SliceInput {
  /** Owned copies of the static pose, never the live renderer's buffers. */
  positions: Float64Array;
  indices?: Uint32Array;
  setup: SliceSetup;
}

export interface SliceIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  layer?: number;
}

export interface SlicePiece {
  id: string;
  /** Coordinates are millimetres in the layer plane: X and -Z. */
  outer: Point2[];
  holes: Point2[][];
  areaMm2: number;
}

export interface ContourFault {
  point: Point2;
  kind: 'junction' | 'open-end';
}

export interface SliceLayer {
  index: number;
  bottomMm: number;
  topMm: number;
  sampleMm: number;
  pieces: SlicePiece[];
  valid: boolean;
  /** Failed contours are shown as lines, never silently closed or filled. */
  invalidSegments?: Segment2[];
  contourFaults?: ContourFault[];
  beforeWidthFilter?: SlicePiece[];
  suggestion?: {
    action: LayerRepair;
    pieces: SlicePiece[];
    bridges?: Segment2[];
    beforeWidthFilter?: SlicePiece[];
    trimmedBranches?: TrimmedBranches;
  };
  repair?: {
    originalSegments: Segment2[];
    separatedContacts?: boolean;
    bridges: Segment2[];
    trimmedBranches?: TrimmedBranches;
    closedLoops: number;
    attachedPaths: number;
    shortGaps: number;
    unresolvedPaths: number;
  };
}

export interface SliceResult {
  assembly?: import('./assembly').AssemblyAnalysis;
  layers: SliceLayer[];
  /** Bounds in the slice frame (X, -Z, Y), after physical scaling and rotation. */
  bounds: { min: Point3; max: Point3 };
  /** Physical width, height, depth after rotation. */
  modelSizeMm: Point3;
  plannedStackMm: number;
  occupiedStackMm: number;
  emptyLayers: number;
  pieceCount: number;
  valid: boolean;
  issues: SliceIssue[];
}

export interface SliceProgress { fraction: number; phase: string }
