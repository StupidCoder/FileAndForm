export const sampleModels = [
    { id: 'horse', label: 'Horse', assetName: 'horse-v2', direction: [.94, .12, .34] },
    { id: 'rose', label: 'Rose', assetName: 'rose-v2', direction: [.42, .30, .91] },
    { id: 'koi', label: 'Koi', assetName: 'koi-v2', direction: [.94, .30, .34] },
    { id: 'trinity-knot', label: 'Trinity knot', assetName: 'trinity-knot-v2' },
    { id: 'roman-bust', label: 'Roman bust', assetName: 'roman-bust-v2', direction: [.42, .12, .91] },
    { id: 'lighthouse', label: 'Lighthouse', assetName: 'lighthouse-v2', direction: [-.34, .42, .94] },
    { id: 'oscar', label: 'Oscar statue', assetName: 'oscar-50k' },
    { id: 'toy-robot', label: 'Toy Robot' },
    { id: 'cat-sculpture', label: 'Cat Sculpture' },
] as const;
type SampleModel = typeof sampleModels[number];
export type SampleModelId = SampleModel['id'];
const sampleModelRoot = `${import.meta.env.BASE_URL}sample-models/`;

function assetName(model: SampleModel) {
    return 'assetName' in model ? model.assetName : model.id;
}

export function sampleModelThumbnail(model: SampleModel) {
    return `${sampleModelRoot}${assetName(model)}.webp`;
}

export async function fetchSampleModel(id: SampleModelId, signal?: AbortSignal) {
    const model = sampleModels.find(sample => sample.id === id);
    if (!model) throw Error('Could not load the sample model. Try again.');
    const response = await fetch(`${sampleModelRoot}${assetName(model)}.glb`, { signal });
    if (!response.ok) throw Error('Could not load the sample model. Try again.');
    return new File([await response.arrayBuffer()], `${id}.glb`, { type: 'model/gltf-binary' });
}
