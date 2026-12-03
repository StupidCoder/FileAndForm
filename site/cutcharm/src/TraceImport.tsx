import type { TracedArtwork } from '../../shared/TraceDialog';
import { fit } from './geometry';
import { scoreLayer, shapeLayer, type Layer } from './model';

export function traceLayer({ size, frame }: TracedArtwork, { kind, name, paths }: TracedArtwork['regions'][number]): Layer {
    if (kind === 'edges') return { ...scoreLayer('svg', fit(paths, size, frame)), name };
    const layer = { ...shapeLayer('svg'), size, svgViewBox: frame, name, paths };
    return kind === 'tone' ? { ...layer, design: 'scoring', scoreStyle: 'solid' } : layer;
}
