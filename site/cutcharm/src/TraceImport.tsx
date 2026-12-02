import { TraceDialog, type TraceSource } from '../../shared/TraceDialog';
import { fit } from './geometry';
import { scoreLayer, shapeLayer, uid, type Layer } from './model';
import { t } from './i18n';

export type { TraceSource } from '../../shared/TraceDialog';

export function TraceImport({ source, slots, onClose, onImport }: {
    source: TraceSource;
    slots: number;
    onClose: () => void;
    onImport: (layers: Layer[]) => void;
}) {
    return <TraceDialog source={source} slots={slots} onClose={onClose} output="scoring" t={t}
        onImport={({ regions, size, frame }) => {
            const base = { ...shapeLayer('svg'), size, svgViewBox: frame };
            onImport(regions.map(({ kind, name, paths }): Layer => {
                if (kind === 'edges') return { ...scoreLayer('svg', fit(paths, size, frame)), name };
                if (kind === 'tone') return { ...base, id: uid(), name, paths, design: 'scoring', scoreStyle: 'solid' };
                return { ...base, name, paths };
            }));
        }}/>;
}
