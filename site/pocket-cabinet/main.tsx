import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ModelPreview from '../shared/ModelPreview';
import { useLanguage } from '../shared/locale';
import { mountHeader } from '../shared/header.js';
import { ToolExit } from '../shared/ToolExit';
import { mountFooter } from '../shared/footer.js';
import { games, randomHint, type Artwork, type ArtworkId, type GameId } from './games';
import type { ExtractionReply, ExtractionRequest } from './extraction.worker';
import { t } from './messages';
import mark from './cabinet-mark.svg';
import '../shared/editor-header.css';
import '../shared/import-dialog.css';
import './styles.css';

const errors = {
    unsupported: 'Nothing unlocked this time. Try another game image.',
    encrypted: 'This cartridge is still locked. Choose an already decrypted image.',
    damaged: 'This image looks incomplete. Try a fresh copy.',
    extraction: 'This model got stuck in the game. Try selecting it again.',
};

function CabinetIllustration({ searching }: { searching: boolean }) {
    return <svg className={searching ? 'cabinet-cartridge searching' : 'cabinet-cartridge'}
        viewBox="0 0 260 195" aria-hidden="true">
        <ellipse cx="130" cy="168" rx="74" ry="12" className="cartridge-shadow"/>
        <path d="M47 25v24M35 37h24M213 111v22M202 122h22" className="cartridge-sparkles"/>
        <path d="M198 29v14M191 36h14M63 120v14M56 127h14" className="cartridge-small-sparkles"/>
        <g transform="rotate(-10 129 90)">
            <path d="M87 31h75l23 24v90a8 8 0 0 1-8 8H83a8 8 0 0 1-8-8V43a12 12 0 0 1 12-12Z" fill="#68458d"/>
            <path d="M88 25h75l22 24v88a6 6 0 0 1-6 6H84a9 9 0 0 1-9-9V38a13 13 0 0 1 13-13Z" fill="#ccaef0" stroke="#392454" strokeWidth="3" strokeLinejoin="round"/>
            <path d="M163 25v24h22" fill="#a883d6" stroke="#392454" strokeWidth="3" strokeLinejoin="round"/>
            <rect x="90" y="56" width="80" height="58" rx="6" fill="#533878"/>
            <rect x="96" y="62" width="68" height="46" rx="3" fill="#f3ce72"/>
            <path d="m130 68 3.8 12.2 12.2 3.8-12.2 3.8L130 100l-3.8-12.2L114 84l12.2-3.8Z" fill="#533878"/>
            <path d="M105 128h50" stroke="#68458d" strokeWidth="4" strokeLinecap="round" strokeDasharray="2 7"/>
        </g>
    </svg>;
}

function Motif({ name }: { name: Artwork['motif'] }) {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinejoin="round" aria-hidden="true">
        {name === 'gem' && <path d="m3 9 4-5h10l4 5-9 11L3 9Zm0 0h18m-14-5 2 5 3 11 3-11 2-5"/>}
        {name === 'flower' && <><path d="M12 5c2-5 7-2 6 2 5 0 6 6 1 8 3 4-2 8-6 4-4 4-9 0-6-4-5-2-4-8 1-8-1-4 4-7 4-2Z"/><circle cx="12" cy="12" r="2"/></>}
        {name === 'moon' && <path d="M17.5 16.3 20 16a8.6 8.6 0 1 1-10-12.5c-1.6 6.8 2.4 12.1 7.5 12.8Z"/>}
        {name === 'wand' && <path d="m5 19 9-9 2 2-9 9-2-2Zm8-15v3m5-4v3m1 4h3m-3 5h3" strokeLinecap="round"/>}
        {name === 'bolt' && <path d="m13 2-8 12h6l-1 8 9-12h-6z"/>}
        {name === 'paw' && <><path d="M7 18c0-2 2-5 5-5s5 3 5 5c0 3-4 2-5 2s-5 1-5-2Z"/><circle cx="5" cy="10" r="2"/><circle cx="10" cy="6" r="2"/><circle cx="16" cy="6" r="2"/><circle cx="20" cy="11" r="2"/></>}
        {name === 'flask' && <path d="M9 3h6m-5 0v7l-6 8a2 2 0 0 0 1.5 3h13a2 2 0 0 0 1.5-3l-6-8V3M7 15h10" strokeLinecap="round"/>}
        {name === 'star' && <path d="m12 3 2.5 6.5 7 .3-5.5 4.5 1.8 6.7-5.8-3.8L6.2 21 8 14.3 2.5 9.8l7-.3L12 3Z"/>}
    </svg>;
}

function Confetti() {
    return <span className="cabinet-confetti" aria-hidden="true">
        {Array.from({ length: 84 }, (_, index) => {
            const side = index % 2 === 0;
            const fall = index >= 24;
            return <i key={index} data-launch={fall ? 'top' : 'side'} style={{
                '--left': fall ? `${(index * 37) % 101}%` : side ? '0%' : '100%',
                '--drift': `${fall ? (index * 7) % 23 - 11 : (side ? 1 : -1) * (18 + index * 13 % 65)}vw`,
                '--lift': `-${28 + index * 11 % 61}vh`,
                '--spin': `${(side ? 1 : -1) * (170 + index * 89 % 690)}deg`,
                '--delay': `${fall ? (index * 29 % 480) : index * 11}ms`,
                '--duration': `${1350 + index * 59 % 850}ms`,
            } as CSSProperties}/>;
        })}
    </span>;
}

function PocketCabinet({ toolbar }: { toolbar: HTMLElement }) {
    useLanguage();
    const picker = useRef<HTMLInputElement>(null);
    const worker = useRef<Worker | null>(null);
    const timeout = useRef<ReturnType<typeof setTimeout>>(undefined);
    const [collection, setCollection] = useState<{ game: GameId; ids: ArtworkId[] }>();
    const [hint, setHint] = useState<string>();
    const [stage, setStage] = useState<'empty' | 'scanning' | 'unlocked'>('empty');
    const [error, setError] = useState<keyof typeof errors>();
    const [selected, setSelected] = useState<ArtworkId>();
    const [pending, setPending] = useState<ArtworkId>();
    const [models, setModels] = useState<Partial<Record<ArtworkId, File>>>({});
    const [previewError, setPreviewError] = useState(false);
    const readPreviewError = useCallback((message: string) => setPreviewError(!!message), []);
    const model = selected && models[selected];
    const collectionGame = collection && games[collection.game];
    const discovered = collection ? games[collection.game].artworks.filter(artwork => collection.ids.includes(artwork.id)) : [];
    const current = discovered.find(artwork => artwork.id === selected);

    useEffect(() => () => {
        worker.current?.terminate();
        clearTimeout(timeout.current);
    }, []);

    function open(file: File) {
        clearTimeout(timeout.current);
        worker.current?.terminate();
        const next = new Worker(new URL('./extraction.worker.ts', import.meta.url), { type: 'module' });
        worker.current = next;
        setStage('scanning');
        setCollection(undefined);
        setError(undefined);
        setSelected(undefined);
        setPending(undefined);
        setModels({});
        setPreviewError(false);

        function fail() {
            if (worker.current !== next) return;
            clearTimeout(timeout.current);
            next.terminate();
            worker.current = null;
            setStage('empty');
            setError('damaged');
            setPending(undefined);
        }

        timeout.current = setTimeout(fail, 30_000);
        next.onerror = fail;
        next.onmessage = ({ data }: MessageEvent<ExtractionReply>) => {
            if (worker.current !== next) return;
            clearTimeout(timeout.current);
            if (data.type === 'scanned') {
                setCollection({ game: data.game, ids: data.ids });
                setStage('unlocked');
                requestModel(data.ids[0], next);
            } else if (data.type === 'model') {
                const artifact = new File([data.bytes], `${data.id}.glb`, { type: 'model/gltf-binary' });
                setModels(previous => ({ ...previous, [data.id]: artifact }));
                setPending(undefined);
            } else {
                setError(data.reason);
                if (data.reason === 'unsupported') setHint(previous => randomHint(previous));
                setPending(undefined);
                if (data.reason !== 'extraction') setStage('empty');
            }
        };
        next.postMessage({ type: 'scan', file } satisfies ExtractionRequest);
    }

    function requestModel(id: ArtworkId, next = worker.current) {
        setError(undefined);
        setPreviewError(false);
        setSelected(id);
        if (!next || models[id]) return;
        setPending(id);
        timeout.current = setTimeout(() => {
            next.terminate();
            if (worker.current !== next) return;
            worker.current = null;
            setPending(undefined);
            setStage('empty');
            setError('damaged');
        }, 30_000);
        next.postMessage({ type: 'extract', id } satisfies ExtractionRequest);
    }

    function download(file: File) {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    const openButton = <button type="button" className="suite-button cabinet-open"
        onClick={() => picker.current?.click()} disabled={stage === 'scanning'}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M3 19V6h6l2 3h10v10H3Zm9-6h5m-2.5-2.5v5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        {t(stage === 'unlocked' || error ? 'Try another game image' : 'Open game image')}
    </button>;

    return <div className="page-width cabinet-workspace">
        {createPortal(<div className="project-toolbar"><ToolExit tool="Pocket Cabinet" label={t('Back to File & Form')}
            needsConfirmation={() => stage !== 'empty' || !!collection} message="Leaving closes the current game image."/></div>, toolbar)}
        <input ref={picker} type="file" hidden
            onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) open(file);
            }}/>
        {stage !== 'unlocked' ? <section className="cabinet-intro">
            <CabinetIllustration searching={stage === 'scanning'}/>
            <h2>{t('What’s hiding in here?')}</h2>
            <p>{t('Open a game image to see what’s hiding inside.')}</p>
            {openButton}
            <p className="cabinet-note">{t('Game files stay on this device.')}</p>
            <div className="cabinet-status" aria-live="polite">
                {stage === 'scanning' && t('Checking the game image…')}
                {error && <p className="cabinet-error">{t(errors[error])}</p>}
                {error === 'unsupported' && hint && <p className="cabinet-hint">{t(hint)}</p>}
            </div>
        </section> : <>
            <Confetti/>
            <div className="cabinet-heading">
                <div>
                    <p className="cabinet-unlocked" role="status">{t('Game unlocked!')}</p>
                    <h2>{collectionGame && t(collectionGame.title)}</h2>
                </div>
                {openButton}
            </div>
            <div className="cabinet-layout">
                <section className="cabinet-library" aria-labelledby="cabinet-models">
                    <h3 id="cabinet-models">{t('Discovered models')}</h3>
                    <ul>{discovered.map(artwork => <li key={artwork.id}>
                        <button className="cabinet-artwork" type="button" aria-pressed={selected === artwork.id}
                            disabled={!!pending} onClick={() => requestModel(artwork.id)}>
                            <span className={`cabinet-motif ${artwork.tone}`}><Motif name={artwork.motif}/></span>
                            <span>{t(artwork.name)}</span><span className="cabinet-chevron" aria-hidden="true">›</span>
                        </button>
                    </li>)}</ul>
                </section>
                <section className="cabinet-viewer" aria-label={t('Model')}>
                    {model ? <ModelPreview key={model.name} file={model} t={t} showSmoothing={false}
                        onError={readPreviewError}/> :
                        <div className="cabinet-viewer-placeholder" role="status">{pending && current ?
                            t('Unpacking {name}…', { name: t(current.name) }) : t('Choose a model to inspect.')}</div>}
                    {error && <p className="cabinet-error" role="alert">{t(errors[error])}</p>}
                    {previewError && <p className="cabinet-error" role="alert">{t('The preview couldn’t start on this device. You can still save the GLB.')}</p>}
                    {model && <div className="cabinet-export">
                        <p className="cabinet-note">{t('GLB includes embedded textures and animation clips.')}</p>
                        <button className="suite-button cabinet-open" type="button" onClick={() => download(model)}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" strokeLinecap="round" strokeLinejoin="round"/></svg>
                            {t('Download GLB')}
                        </button>
                    </div>}
                </section>
            </div>
        </>}
    </div>;
}

const toolbar = mountHeader(document.getElementById('site-header')!, { title: 'File & Form - Pocket Cabinet', icon: mark })!;
mountFooter(document.getElementById('site-footer')!);
createRoot(document.getElementById('root')!).render(<PocketCabinet toolbar={toolbar}/>);
