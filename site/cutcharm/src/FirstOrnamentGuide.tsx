import { useLayoutEffect, useRef } from 'react';
import { t } from './i18n';

export const guideSteps = [
    { id: 'shape', view: 'material', targets: ['.add-shape'], title: 'Choose your first shape',
        text: 'Open Add shape, choose Star under Procedural, then add it to the design. You can also follow along with a shape already on your canvas.' },
    { id: 'fill', view: 'material', targets: ['[data-guide="mode"]', '.properties-trigger', '.layer-panel .panel-heading'], title: 'Give it an openwork fill',
        text: 'Select your star. In Properties, set Mode to Outlined and Fill pattern to Rays. The spaces between the rays will be cut away. On a phone, open Properties above the canvas.' },
    { id: 'material', view: 'material', targets: ['[data-guide="material"]'], title: 'Add a second sheet',
        text: 'Use the small + beside Add shape to add a material layer. Select its name to set its color and thickness. Add a star to this sheet, drag its corner handle to shrink it, then place it over the first star.' },
    { id: 'stack', view: 'material', targets: ['#cutcharm-layers', '.layer-panel .panel-heading'], title: 'Read the stack from the front',
        text: 'The top material row is the front sheet. Indented shapes share that sheet. A cutout in a higher shape also cuts away the shape beneath it on the same sheet. Drag a grip to reorder a row or move a shape onto another sheet. Use 3D preview to see the assembled stack.' },
    { id: 'loop', view: 'material', targets: ['[data-guide="loop"]'], title: 'Place the hanging loop',
        text: 'Under Mounting, choose Hanging loop. Loop material chooses the sheet that carries it. Leave placement on Automatic, or choose Manual and drag the loop around the outline.' },
    { id: 'connections', view: 'material', targets: ['[data-guide="connections"]'], title: 'Check for loose pieces',
        text: 'Connections shows whether the ornament holds together. For separate pieces on one sheet, try Suggest bridges and accept the links you want. Shapes on neighboring sheets need overlap for gluing.' },
    { id: 'layout', view: 'cut', targets: ['#cutcharm-tab-cut'], title: 'See what will be cut',
        text: 'Cut layout lays the visible sheets side by side in one SVG. Match each section to its stock in your laser software. Cut and score colors are set here.' },
    { id: 'waste', view: 'cut', targets: ['[data-guide="waste"]'], title: 'Break up the waste',
        text: 'Tick Add waste grid to divide enclosed scraps into smaller pieces. Reduce Grid spacing if an opening shows no lines. Give the grid its own Waste cut color so you can run those cuts first.' },
    { id: 'export', view: 'cut', targets: ['[data-guide="export"]'], title: 'Export your ornament',
        text: 'Choose Export SVG to download the cut layout. To keep an editable copy with its shapes, patterns and layer order, use Save project in the top bar.' },
] as const;

export function FirstOrnamentGuide({ index, onStep, onClose }: {
    index: number; onStep: (index: number) => void; onClose: () => void;
}) {
    const card = useRef<HTMLDivElement>(null);
    const step = guideSteps[index];
    useLayoutEffect(() => {
        const node = card.current!;
        let target: HTMLElement | undefined;
        let opened: HTMLDetailsElement | undefined;
        let frame = 0;
        function position() {
            const rect = target?.getBoundingClientRect();
            if (!rect) return;
            const gap = 12, margin = 8;
            const { clientWidth: width, clientHeight: height } = document.documentElement;
            const w = node.offsetWidth, h = node.offsetHeight;
            const above = rect.top - gap - h, below = rect.bottom + gap;
            const right = rect.right + gap, left = rect.left - gap - w;
            const canUseSide = right + w <= width - margin || left >= margin;
            const x = canUseSide ? (right + w <= width - margin ? right : left) : rect.left + (rect.width - w) / 2;
            const useAbove = above >= margin || (below + h > height - margin && rect.top > height - rect.bottom);
            const y = canUseSide ? rect.top + (rect.height - h) / 2 : useAbove ? above : below;
            node.style.left = Math.max(margin, Math.min(x, width - w - margin)) + 'px';
            node.style.top = Math.max(margin, Math.min(y, height - h - margin)) + 'px';
        }
        const resize = new ResizeObserver(position);
        function update() {
            const next = step.targets.map(selector => document.querySelector<HTMLElement>(selector))
                .find(el => el && el.getClientRects().length);
            if (next && next !== target) {
                if (target) { target.classList.remove('guide-target'); resize.unobserve(target); }
                target = next;
                const details = target.closest('details');
                if (details && !details.open) { details.open = true; opened = details; }
                target.classList.add('guide-target');
                target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                resize.observe(target);
            }
            position();
        }
        function schedule() {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(update);
        }
        update();
        node.focus({ preventScroll: true });
        resize.observe(node);
        const changes = new MutationObserver(schedule);
        changes.observe(document.querySelector('.workspace')!, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] });
        window.addEventListener('scroll', schedule, true);
        window.addEventListener('resize', schedule);
        return () => {
            cancelAnimationFrame(frame);
            resize.disconnect(); changes.disconnect();
            window.removeEventListener('scroll', schedule, true);
            window.removeEventListener('resize', schedule);
            target?.classList.remove('guide-target');
            if (opened) opened.open = false;
        };
    }, [step]);

    useLayoutEffect(() => {
        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], :popover-open')) {
                event.preventDefault();
                onClose();
            }
        };
        document.addEventListener('keydown', escape);
        return () => document.removeEventListener('keydown', escape);
    }, [onClose]);

    return <div ref={card} className="ornament-guide" role="dialog" tabIndex={-1}
        aria-labelledby="guide-title" aria-describedby="guide-body">
        <div className="guide-heading">
            <span>{t("First ornament")} · {index + 1} / {guideSteps.length}</span>
            <button type="button" className="guide-close" aria-label={t("Close tutorial")} onClick={onClose}>×</button>
        </div>
        <h2 id="guide-title">{t(step.title)}</h2>
        <p id="guide-body">{t(step.text)}</p>
        <div className="guide-actions">
            {index === 0 ? <button type="button" className="guide-shortcut" onClick={() => onStep(guideSteps.findIndex(s => s.id === 'waste'))}>{t("Jump to waste grid")}</button> :
                <button type="button" onClick={() => onStep(index - 1)}>{t("Previous step")}</button>}
            <button type="button" className="primary" onClick={index === guideSteps.length - 1 ? onClose : () => onStep(index + 1)}>
                {t(index === guideSteps.length - 1 ? "Finish tutorial" : "Next step")}
            </button>
        </div>
    </div>;
}
