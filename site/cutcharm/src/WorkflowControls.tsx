import { Num } from './EditorControls';
import type { compile, cutLayout } from './geometry';
import { t } from './i18n';
import { MAX_WASTE_GRID_SPACING, MIN_WASTE_GRID_SPACING, type Project, type WasteRelief } from './model';

type Assembly = ReturnType<typeof compile>['assembly'];

export function ReviewControls({ assembly, woods, pending, selected, bridgeLimit, onSelect, onEditMaterial, hasLoop, loopStatus, onEditLoop }: {
    assembly: Assembly;
    woods: Project['woods'];
    pending: boolean;
    selected?: number;
    bridgeLimit: boolean;
    onSelect: (index: number) => void;
    onEditMaterial: (id: string, drawBridge: boolean) => void;
    hasLoop: boolean;
    loopStatus: string;
    onEditLoop: () => void;
}) {
    const active = selected === undefined ? undefined : assembly[selected];
    const bridgeMaterial = active?.materialIds.find(id =>
        assembly.some(group => group !== active && group.materialIds.includes(id)));
    const material = woods.find(wood => wood.id === (bridgeMaterial ?? active?.materialIds[0]));
    return <aside className="workbench-sidebar" aria-label={t("Review controls")}>
        <section>
            <h2>{t("Connections")}</h2>
            <p className={assembly.length > 1 ? 'issue-text' : 'hint'} role="status">{t(
                pending ? "Updating geometry…" : assembly.length > 1 ? "Connect all retained pieces before exporting." :
                    assembly.length === 1 ? "Connected" : "No cut paths in visible materials")}</p>
            {assembly.length > 1 && <>
                <ul className="review-issues" aria-label={t("Disconnected pieces")}>
                    {assembly.slice(1).map(({ materialIds }, index) => <li key={index}>
                        <button type="button" className="suite-button" aria-pressed={selected === index + 1}
                            onClick={() => onSelect(index + 1)}>
                            <strong>{t("Disconnected piece {number}", { number: index + 1 })}</strong>
                            <small>{materialIds.map(id => woods.find(wood => wood.id === id)?.name).filter(Boolean).join(', ')}</small>
                        </button>
                    </li>)}
                </ul>
                {material && <div className="review-action">
                    {!bridgeMaterial && <p className="hint">{t("Move a shape so this piece overlaps its neighboring material.")}</p>}
                    <button type="button" className="suite-button" disabled={pending}
                        onClick={() => onEditMaterial(material.id, !!bridgeMaterial && !bridgeLimit)}>
                        {t(bridgeMaterial && !bridgeLimit ? "Draw bridge" : "Edit material in Design")}
                    </button>
                </div>}
            </>}
        </section>
        <section>
            <h2>{t("Hanging loop")}</h2>
            {!pending && <p className="hint">{loopStatus}</p>}
            {assembly.length > 0 && <button type="button" className="suite-button" onClick={onEditLoop}>
                {t(hasLoop ? "Adjust loop" : "Add hanging loop")}
            </button>}
        </section>
    </aside>;
}

export function CutLayoutControls({ project, waste, layout, pending, connected, geometryError, onChange, onWasteChange, onExport, onReview }: {
    project: Project;
    waste: WasteRelief;
    layout: ReturnType<typeof cutLayout> | null;
    pending: boolean;
    connected: boolean;
    geometryError: string;
    onChange: (changes: Partial<Project>) => void;
    onWasteChange: (changes: Partial<WasteRelief>) => void;
    onExport: () => void;
    onReview: () => void;
}) {
    const canExport = !pending && connected && !!layout?.bounds;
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
            <label className="check"><input type="checkbox" checked={waste.enabled}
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
            <button type="button" className="suite-button primary" disabled={!canExport} onClick={onExport}>{t("Export SVG")}</button>
            {!pending && !geometryError && !canExport && (layout?.bounds ? <>
                <p className="issue-text">{t("Connect all retained pieces before exporting.")}</p>
                <button type="button" className="suite-button" onClick={onReview}>{t("Review connections")}</button>
            </> : <p className="hint">{t("Add retained material before exporting.")}</p>)}
        </section>
    </aside>;
}
