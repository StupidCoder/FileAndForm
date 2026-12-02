import { surfaceGeometry, surfaceTransfers, type SurfaceData } from './posed-surface';
import { smoothGeometry } from './smooth-geometry';

export type SmoothingRequest = { surface: SurfaceData; segments: number; strength: number };
export type SmoothingResult = { surface: SurfaceData } | { failed: true };

self.onmessage = ({ data }: MessageEvent<SmoothingRequest>) => {
    try {
        const source = surfaceGeometry(data.surface);
        const result = smoothGeometry(source, data.segments, data.strength);
        const surface = {
            groups: result.groups,
            attributes: Object.fromEntries(Object.entries(result.attributes).map(([name, attribute]) =>
                [name, { array: attribute.array as Float32Array, itemSize: attribute.itemSize }])),
        };
        self.postMessage({ surface } satisfies SmoothingResult, { transfer: surfaceTransfers(surface) });
        source.dispose();
        result.dispose();
    } catch { self.postMessage({ failed: true } satisfies SmoothingResult); }
};
