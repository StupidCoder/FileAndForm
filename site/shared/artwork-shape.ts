import { shapeLayer, type ShapeLayer } from '../cutcharm/src/model';
import type { TracedArtwork, TraceRegion } from './TraceDialog';

export type FillColors = { base: string; insert: string };

export function artworkShape(artwork: TracedArtwork, region: TraceRegion): ShapeLayer {
  return { ...shapeLayer('svg'), ...artwork.fill, size: artwork.size, svgViewBox: artwork.frame,
    name: region.name, paths: region.paths, glyphPathCounts: region.glyphPathCounts };
}
