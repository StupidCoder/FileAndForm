import { Num } from './EditorControls';
import type { compile, cutLayout } from './geometry';
import { t } from './i18n';
import { MAX_WASTE_GRID_SPACING, MIN_WASTE_GRID_SPACING, type Project, type WasteRelief } from './model';

type Assembly = ReturnType<typeof compile>['assembly'];

export function ConnectionIssues({ assembly, woods, pending, selected, onSelect }: {
    assembly: Assembly;
    woods: Project['woods'];
    pending: boolean;
    selected?: number;
    onSelect: (index: number) => void;
}) {
    if (assembly.length < 2) return null;
    return <ul className="connection-issues" aria-label={t("Disconnected pieces")}>
        {assembly.slice(1).map(({ materialIds }, index) => <li key={index}>
            <button type="button" className="suite-button" aria-pressed={selected === index + 1} disabled={pending}
                onClick={() => onSelect(index + 1)}>
                <strong>{t("Disconnected piece {number}", { number: index + 1 })}</strong>
                <small>{materialIds.map(id => woods.find(wood => wood.id === id)?.name).filter(Boolean).join(', ')}</small>
            </button>
        </li>)}
    </ul>;
}

export function CutLayoutControls({ project, waste, layout, pending, connected, geometryError, onChange, onWasteChange, onExport, onConnections }: {
    project: Project;
    waste: WasteRelief;
    layout: ReturnType<typeof cutLayout> | null;
    pending: boolean;
    connected: boolean;
    geometryError: string;
    onChange: (changes: Partial<Project>) => void;
    onWasteChange: (changes: Partial<WasteRelief>) => void;
    onExport: () => void;
    onConnections: () => void;
}) {
    const canExport = !geometryError && !pending && connected && !!layout?.bounds;
    return <aside className="workbench-sidebar" aria-label={t("Cut layout settings")}>
        <section>
            <h2>{t("Export settings")}</h2>
            <label className="field"><span>{t("Cut color")}</span><input type="color" value={project.cutColor}
                onChange={event => onChange({ cutColor: event.currentTarget.value })}/></label>
            <label className="field"><span>{t("Score color")}</span><input type="color" value={project.scoreColor}
                onChange={event => onChange({ scoreColor: event.currentTarget.value })}/></label>
            {project.woods.length > 1 && <label className="check">
                <input type="checkbox" checked={project.includeLayoutGuides ?? false}
                    onChange={event => onChange({ includeLayoutGuides: event.currentTarget.checked })}/>
                {t("Include layout guides in SVG")}
            </label>}
        </section>
        <section>
            <h2>{t("Waste relief")}</h2>
            <label className="check" data-guide="waste"><input type="checkbox" checked={waste.enabled}
                onChange={event => onWasteChange({ enabled: event.currentTarget.checked })}/>{t("Add waste grid")}</label>
            {waste.enabled && <>
                <Num label={t("Grid spacing (mm)")} value={waste.spacing} min={MIN_WASTE_GRID_SPACING}
                    max={MAX_WASTE_GRID_SPACING} step={.5} onChange={spacing => onWasteChange({ spacing })}/>
                <label className="field"><span>{t("Waste cut color")}</span><input type="color" value={waste.color}
                    onChange={event => onWasteChange({ color: event.currentTarget.value })}/></label>
                {!pending && layout?.bounds && <p className="hint">{t(layout.sections.some(sheet => sheet.wasteCuts.length)
                    ? "In your laser software, cut this color before the other cut lines."
                    : "No enclosed cutouts are larger than the grid spacing.")}</p>}
            </>}
        </section>
        <section>
            <button type="button" className="suite-button primary" data-guide="export" disabled={!canExport} onClick={onExport}>{t("Export SVG")}</button>
            {!pending && !geometryError && !canExport && (layout?.bounds ? <>
                <p className="issue-text">{t("Connect all retained pieces before exporting.")}</p>
                <button type="button" className="suite-button" onClick={onConnections}>{t("Go to Connections")}</button>
            </> : <p className="hint">{t("Add retained material before exporting.")}</p>)}
        </section>
    </aside>;
}
