import { useEffect, useState } from 'react';
import type { Project, Bridge } from './model';
import type { compile } from './geometry';

type Result = ReturnType<typeof compile>;
type State = { result: Result | null; error: string; project: Project | null };

/** Debounce edits and cancel superseded work instead of queuing dense designs. */
export function useGeometry(project: Project) {
    const [state, setState] = useState<State>({ result: null, error: '', project: null });
    useEffect(() => {
        let worker: Worker | undefined;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        const timer = setTimeout(() => {
            worker = new Worker(new URL('./geometry-worker.ts', import.meta.url), { type: 'module' });
            const fail = (error: string) => {
                clearTimeout(deadline);
                worker?.terminate();
                setState({ result: null, error, project });
            };
            worker.onmessage = event => {
                clearTimeout(deadline);
                worker?.terminate();
                setState({ result: event.data.result ?? null, error: event.data.error ?? '', project });
            };
            worker.onerror = () => fail('Geometry worker failed. Reload the page to retry.');
            deadline = setTimeout(() => fail('This design is too complex. Reduce the pattern count or simplify the imported SVG.'), 15000);
            worker.postMessage({ id: 0, project, task: 'compile' });
        }, 45);
        return () => { clearTimeout(timer); clearTimeout(deadline); worker?.terminate(); };
    }, [project]);
    return { ...state, pending: state.project !== project };
}

export function bridgeSuggestions(project: Project, woodId: string): Promise<Bridge[]> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./geometry-worker.ts', import.meta.url), { type: 'module' });
        const timer = setTimeout(() => {
            worker.terminate();
            reject(Error('Bridge search took too long. Connect some pieces manually, then retry.'));
        }, 15000);
        const finish = () => { clearTimeout(timer); worker.terminate(); };
        worker.onmessage = event => {
            finish();
            event.data.error ? reject(Error(event.data.error)) : resolve(event.data.result);
        };
        worker.onerror = () => { finish(); reject(Error('Bridge calculation failed.')); };
        worker.postMessage({ id: 0, project, task: 'bridges', woodId });
    });
}
