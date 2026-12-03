import { TraceDialog, type TraceSource, type TracedArtwork } from '../../shared/TraceDialog';
import { fit } from './geometry';
import { scoreLayer, shapeLayer, type Layer } from './model';
import { t } from './i18n';

export type { TraceSource } from '../../shared/TraceDialog';

export function TraceImport({ source, slots, onClose, onImport }: {
    source: TraceSource;
    slots: number;
    onClose: () => void;
    onImport: (layers: Layer[]) => void;
}) {
    return <TraceDialog source={source} slots={slots} onClose={onClose} output="scoring" t={t}
        onImport={artwork => onImport(artwork.regions.map(region => traceLayer(artwork, region)))}/>;
}

export function traceLayer({ size, frame }: TracedArtwork, { kind, name, paths }: TracedArtwork['regions'][number]): Layer {
    if (kind === 'edges') return { ...scoreLayer('svg', fit(paths, size, frame)), name };
    const layer = { ...shapeLayer('svg'), size, svgViewBox: frame, name, paths };
    return kind === 'tone' ? { ...layer, design: 'scoring', scoreStyle: 'solid' } : layer;
}
