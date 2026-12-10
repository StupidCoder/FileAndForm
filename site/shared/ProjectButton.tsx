import type { MouseEventHandler } from 'react';

const icons = {
    snap: 'M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 1 1-16 0zM4 8h5m6 0h5',
    translucent: 'M2 12s4-7 10-7m4 .9 2 1.4m2.5 2.5L22 12s-4 7-10 7S2 12 2 12m13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    inlays: 'm2 10 10-6 10 6-10 6zM2 14l10 6 10-6M8 10l4-2.4 4 2.4-4 2.4z',
    fitViews: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6m4-6h10v6H7z',
    addPart: 'm3 7 6.5-3.5L16 7l-6.5 3.5zM3 7v8l6.5 3.5 4-2.1M9.5 10.5v8M16 7v4m3 2v8m-4-4h8',
    addAssembly: 'M3 18V5h6l2 3h10v4M3 18h10m5-5v8m-4-4h8',
    addPlaceholder: 'M15 6a6 2.5 0 1 1-12 0 6 2.5 0 1 1 12 0zM3 6v10c0 1.4 2.7 2.5 6 2.5h2M15 6v5m4 2v8m-4-4h8',
    bend: 'M3 4h6a11 11 0 0 1 11 11v6h-3v-6a8 8 0 0 0-8-8H3zM11 5v2m4 0-1 2m4 1-2 2',
    caliper: 'M3 4v11h18v-4H6V4zM3 15v5l3-2v-3m6-4V5m3 6V7m-3 8v5l3-2v-3',
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm-2.6-12a2.7 2.7 0 0 1 5.3.4c0 2-2.7 2.3-2.7 4.1m0 3h.01',
    new: 'M6 3h8l4 4v14H6zM14 3v5h4m-6 3v6m-3-3h6',
    open: 'M3 19V5h6l2 2h10v3M3 19l3-9h16l-3 9z',
    save: 'M4 3h13l3 3v15H4zM8 3v6h8V3M8 21v-7h8v7',
    export: 'M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5',
    undo: 'm8 4-5 5 5 5M3 9h11a5 5 0 0 1 0 10h-3',
    redo: 'm16 4 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
    exit: 'M10 3H4v18h6m-1-9h12m-4-4 4 4-4 4',
};

export function ProjectButton({ icon, label, tooltip = label, pressed, disabled, onClick }: {
    icon: keyof typeof icons;
    label: string;
    tooltip?: string;
    pressed?: boolean;
    disabled?: boolean;
    onClick: MouseEventHandler<HTMLButtonElement>;
}) {
    return <button type="button" className={icon === 'export' ? 'header-button export-button' : 'header-button'}
        title={tooltip} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[icon]}/></svg>
    </button>;
}
