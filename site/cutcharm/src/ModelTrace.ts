import { validModelRecipe, type ModelRecipe } from '../../shared/model-recipe';
import type { VectorizationSettings } from '../../shared/TraceDialog';

export interface ModelTrace {
    id: string;
    model: ModelRecipe;
    vectorization: VectorizationSettings;
    /** Maps each generated region to its editable shape or scoring layer. */
    layers: Record<string, string>;
}

export function validModelTrace(trace: ModelTrace): boolean {
    const vector = trace?.vectorization;
    const settings = vector?.settings;
    return !!trace && typeof trace.id === 'string' && validModelRecipe(trace.model) &&
        !!vector && typeof vector.includeSilhouette === 'boolean' &&
        (vector.selectedTones === null || Array.isArray(vector.selectedTones) &&
            vector.selectedTones.length <= 5 && vector.selectedTones.every(index => Number.isInteger(index) && index >= 0 && index < 5)) &&
        !!settings && settings.background === 'alpha' && ['none', 'tones', 'edges'].includes(settings.details) &&
        settings.size >= 8 && settings.size <= 400 && settings.detail >= .2 && settings.detail <= 5 &&
        Number.isInteger(settings.bands) && settings.bands >= 2 && settings.bands <= 5 &&
        settings.contrast >= 8 && settings.contrast <= 240 &&
        !!trace.layers && Object.entries(trace.layers).every(([key, id]) =>
            /^(silhouette|edges|tone-[0-4])$/.test(key) && typeof id === 'string');
}
