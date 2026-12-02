import { ProjectButton } from '../../shared/ProjectButton';
import { t } from './i18n';

export function ProjectToolbar({ onNew, onOpen, onSave, onExport, onUndo, onRedo, onExit, canExport, canUndo, canRedo }: {
    onNew: () => void;
    onOpen: () => void;
    onSave: () => void;
    onExport: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onExit: () => void;
    canExport: boolean;
    canUndo: boolean;
    canRedo: boolean;
}) {
    return <div className="project-toolbar" role="group" aria-label={t("Project controls")}>
        <div className="project-tools">
            <ProjectButton icon="new" label={t("New")} onClick={onNew}/>
            <ProjectButton icon="open" label={t("Open")} onClick={onOpen}/>
            <ProjectButton icon="save" label={t("Save project")} onClick={onSave}/>
            <ProjectButton icon="export" label={t("Export SVG")}
                disabled={!canExport} onClick={onExport}/>
        </div>
        <div className="project-tools">
            <ProjectButton icon="undo" label={t("Undo")} disabled={!canUndo} onClick={onUndo}/>
            <ProjectButton icon="redo" label={t("Redo")} disabled={!canRedo} onClick={onRedo}/>
        </div>
        <div className="project-tools project-exit">
            <ProjectButton icon="exit" label={t("Exit CutCharm")} onClick={onExit}/>
        </div>
    </div>;
}
