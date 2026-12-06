import type { MouseEventHandler } from 'react';

const icons = {
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm-2.6-12a2.7 2.7 0 0 1 5.3.4c0 2-2.7 2.3-2.7 4.1m0 3h.01',
    new: 'M6 3h8l4 4v14H6zM14 3v5h4m-6 3v6m-3-3h6',
    open: 'M3 19V5h6l2 2h10v3M3 19l3-9h16l-3 9z',
    save: 'M4 3h13l3 3v15H4zM8 3v6h8V3M8 21v-7h8v7',
    export: 'M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5',
    undo: 'm8 4-5 5 5 5M3 9h11a5 5 0 0 1 0 10h-3',
    redo: 'm16 4 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
    exit: 'M10 3H4v18h6m-1-9h12m-4-4 4 4-4 4',
};

export function ProjectButton({ icon, label, disabled, onClick }: {
    icon: keyof typeof icons;
    label: string;
    disabled?: boolean;
    onClick: MouseEventHandler<HTMLButtonElement>;
}) {
    return <button type="button" className={icon === 'export' ? 'header-button export-button' : 'header-button'}
        title={label} aria-label={label} disabled={disabled} onClick={onClick}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[icon]}/></svg>
    </button>;
}
