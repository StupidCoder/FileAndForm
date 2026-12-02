import { useEffect, useId, useRef, type ReactNode } from 'react';
import './shape-picker.css';

type ShapeChoice = { id: string; label: string; icon: ReactNode; onChoose: () => void };
type PickerSection = { label: string; choices: ShapeChoice[] };

export function ShapePicker({ title, destination, sections, closeLabel, onClose }: {
    title: string;
    destination?: string;
    sections: PickerSection[];
    closeLabel: string;
    onClose: () => void;
}) {
    const modal = useRef<HTMLDialogElement>(null);
    const headingId = useId();
    const destinationId = useId();

    useEffect(() => {
        const node = modal.current!;
        node.showModal();
        return () => node.close();
    }, []);

    function dismiss() {
        modal.current!.close();
        onClose();
    }

    return <dialog ref={modal} className="suite-dialog shape-picker" aria-labelledby={headingId}
        aria-describedby={destination ? destinationId : undefined} onCancel={event => {
            event.preventDefault();
            dismiss();
        }}>
        <header className="shape-picker-heading">
            <div>
                <h2 id={headingId}>{title}</h2>
                {destination && <p id={destinationId}>{destination}</p>}
            </div>
            <button type="button" className="suite-button settings-close" onClick={dismiss} aria-label={closeLabel} title={closeLabel}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
            </button>
        </header>
        <div className="shape-picker-body">
            {sections.map(section => <section key={section.label} aria-label={section.label}>
                <h3>{section.label}</h3>
                <div className="shape-picker-grid">
                    {section.choices.map(choice => <button key={choice.id} type="button" className="suite-button shape-choice"
                        onClick={() => { dismiss(); choice.onChoose(); }}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">{choice.icon}</svg>
                        <span>{choice.label}</span>
                    </button>)}
                </div>
            </section>)}
        </div>
    </dialog>;
}
