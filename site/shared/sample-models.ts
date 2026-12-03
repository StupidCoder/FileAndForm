export const sampleModels = [
    { id: 'horse', label: 'Horse' },
    { id: 'rose', label: 'Rose' },
    { id: 'koi', label: 'Koi' },
    { id: 'trinity-knot', label: 'Trinity knot' },
    { id: 'roman-bust', label: 'Roman bust' },
    { id: 'lighthouse', label: 'Lighthouse' },
    { id: 'oscar', label: 'Oscar statue', thumbnail: 'oscar-transparent.webp' },
    { id: 'toy-robot', label: 'Toy Robot' },
] as const;
export type SampleModelId = typeof sampleModels[number]['id'];
const sampleModelRoot = `${import.meta.env.BASE_URL}sample-models/`;

export function sampleModelThumbnail(model: { id: SampleModelId; thumbnail?: string }) {
    return `${sampleModelRoot}${model.thumbnail ?? `${model.id}.webp`}`;
}

export async function fetchSampleModel(id: SampleModelId, signal?: AbortSignal) {
    const response = await fetch(`${sampleModelRoot}${id}.glb`, { signal });
    if (!response.ok) throw Error('Could not load the sample model. Try again.');
    return new File([await response.arrayBuffer()], `${id}.glb`, { type: 'model/gltf-binary' });
}
