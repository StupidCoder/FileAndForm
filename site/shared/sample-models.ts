export const sampleModels = [
    { id: 'horse', label: 'Horse' },
    { id: 'rose', label: 'Rose' },
    { id: 'koi', label: 'Koi' },
    { id: 'trinity-knot', label: 'Trinity knot' },
    { id: 'roman-bust', label: 'Roman bust' },
    { id: 'lighthouse', label: 'Lighthouse' },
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
