import { compile, suggestBridges } from './geometry';
import type { Project } from './model';
self.onmessage = (event: MessageEvent<{
    id: number;
    project: Project;
    task: 'compile' | 'bridges';
    woodId?: string;
}>) => {
    const { id, project, task, woodId } = event.data;
    try {
        self.postMessage({ id, result: task === 'bridges' ? suggestBridges(project, woodId) : compile(project) });
    }
    catch (error) {
        self.postMessage({ id, error: (error as Error).message });
    }
};
