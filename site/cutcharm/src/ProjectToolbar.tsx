import { t } from './i18n';

const icons = {
    new: 'M6 3h8l4 4v14H6zM14 3v5h4m-6 3v6m-3-3h6',
    open: 'M3 19V5h6l2 2h10v3M3 19l3-9h16l-3 9z',
    save: 'M4 3h13l3 3v15H4zM8 3v6h8V3M8 21v-7h8v7',
    export: 'M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5',
    undo: 'm8 4-5 5 5 5M3 9h11a5 5 0 0 1 0 10h-3',
    redo: 'm16 4 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
    exit: 'M10 3H4v18h6m-1-9h12m-4-4 4 4-4 4',
};

function ProjectButton({ icon, label, tooltip = label, disabled, onClick }: {
    icon: keyof typeof icons;
    label: string;
    tooltip?: string;
    disabled?: boolean;
    onClick: () => void;
}) {
    return <button type="button" className={icon === 'export' ? 'header-button export-button' : 'header-button'}
        title={tooltip} aria-label={label} disabled={disabled} onClick={onClick}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[icon]}/></svg>
    </button>;
}

export function ProjectToolbar({ onNew, onOpen, onSave, onExport, onUndo, onRedo, onExit, canExport, canUndo, canRedo, materialName }: {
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
    materialName?: string;
}) {
    const exportLabel = t("Export SVG");
    return <div className="project-toolbar" role="group" aria-label={t("Project controls")}>
        <div className="project-tools">
            <ProjectButton icon="new" label={t("New")} onClick={onNew}/>
            <ProjectButton icon="open" label={t("Open")} onClick={onOpen}/>
            <ProjectButton icon="save" label={t("Save project")} onClick={onSave}/>
            <ProjectButton icon="export" label={exportLabel} tooltip={materialName ? t("Export {name} as SVG", { name: materialName }) : exportLabel}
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
