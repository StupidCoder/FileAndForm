import { useEffect, useRef, useState } from 'react';
import { ShapePicker } from './ShapePicker';

import { fetchSampleModel, sampleModelRoot, sampleModels, type SampleModelId } from './sample-models';

export function SampleModelPicker({ t, onClose, onSelect }: {
    t: (key: string, values?: Record<string, string | number>) => string;
    onClose: () => void;
    onSelect: (file: File, id: SampleModelId) => void;
}) {
    const request = useRef<AbortController>(undefined);
    const [loading, setLoading] = useState('');
    const [failed, setFailed] = useState(false);

    useEffect(() => () => request.current?.abort(), []);

    async function choose(model: typeof sampleModels[number]) {
        if (request.current) return;
        const controller = new AbortController();
        const { signal } = controller;
        request.current = controller;
        setFailed(false);
        setLoading(model.label);
        try {
            const file = await fetchSampleModel(model.id, signal);
            if (!signal.aborted) onSelect(new File([file], `${t(model.label)}.glb`, { type: file.type }), model.id);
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
        sections={[{ choices: sampleModels.map(model => ({
            ...model, label: t(model.label), thumbnail: `${sampleModelRoot}${model.id}.webp`, onChoose: () => void choose(model),
        })) }]}/>;
}
