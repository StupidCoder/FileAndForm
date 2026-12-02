import { useEffect, useRef, useState } from 'react';
import { ShapePicker } from './ShapePicker';

const models = [
    { id: 'horse', label: 'Horse' },
    { id: 'rose', label: 'Rose' },
    { id: 'koi', label: 'Koi' },
    { id: 'trinity-knot', label: 'Trinity knot' },
    { id: 'roman-bust', label: 'Roman bust' },
    { id: 'lighthouse', label: 'Lighthouse' },
] as const;
const assetRoot = `${import.meta.env.BASE_URL}sample-models/`;

export function SampleModelPicker({ t, onClose, onSelect }: {
    t: (key: string, values?: Record<string, string | number>) => string;
    onClose: () => void;
    onSelect: (file: File) => void;
}) {
    const request = useRef<AbortController>(undefined);
    const [loading, setLoading] = useState('');
    const [failed, setFailed] = useState(false);

    useEffect(() => () => request.current?.abort(), []);

    async function choose(model: typeof models[number]) {
        if (request.current) return;
        const controller = new AbortController();
        const { signal } = controller;
        request.current = controller;
        setFailed(false);
        setLoading(model.label);
        try {
            const response = await fetch(`${assetRoot}${model.id}.glb`, { signal });
            if (!response.ok) throw Error();
            const bytes = await response.arrayBuffer();
            if (!signal.aborted) onSelect(new File([bytes], `${t(model.label)}.glb`, { type: 'model/gltf-binary' }));
        } catch {
            if (!signal.aborted) setFailed(true);
        } finally {
            request.current = undefined;
            if (!signal.aborted) setLoading('');
        }
    }

    return <ShapePicker title={t("3D model samples")} closeLabel={t("Close sample models")} closeOnChoose={false}
        busy={!!loading} status={loading ? t("Loading {name}…", { name: t(loading) }) : failed ? t("Could not load the sample model. Try again.") : ''}
        onClose={() => { request.current?.abort(); onClose(); }}
        sections={[{ choices: models.map(model => ({
            ...model, label: t(model.label), thumbnail: `${assetRoot}${model.id}.webp`, onChoose: () => void choose(model),
        })) }]}/>;
}
