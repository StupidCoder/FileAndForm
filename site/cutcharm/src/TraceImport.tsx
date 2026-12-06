import type { TracedArtwork } from '../../shared/TraceDialog';
import { artworkShape } from '../../shared/artwork-shape';
import { fit } from './geometry';
import { scoreLayer, type Layer } from './model';

export function traceLayer(artwork: TracedArtwork, region: TracedArtwork['regions'][number]): Layer {
    const { kind, name, paths } = region;
    if (kind === 'edges') return { ...scoreLayer('svg', fit(paths, artwork.size, artwork.frame)), name };
    const layer = artworkShape(artwork, region);
    return kind === 'tone' ? { ...layer, design: 'scoring', scoreStyle: 'solid' } : layer;
}
