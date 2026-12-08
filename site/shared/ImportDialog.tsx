import { useEffect, useId, useRef, type ReactNode } from 'react';
import './import-dialog.css';

export function ImportDialog({ title, fileName, closeLabel, onClose, source, output, settings, footer, body, className, headerAction }: {
  title: string;
  fileName: string;
  closeLabel: string;
  onClose: () => void;
  source?: ReactNode;
  output?: ReactNode;
  settings?: ReactNode;
  footer?: ReactNode;
  headerAction?: ReactNode;
  body?: ReactNode;
  className?: string;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  useEffect(() => {
    const node = modal.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return <dialog className={`bitmap-dialog suite-dialog${className ? ' ' + className : ''}`} ref={modal} aria-labelledby={titleId}
    aria-describedby={fileName ? subtitleId : undefined}
    onCancel={event => {
      // Dismissing a file chooser fires a bubbling cancel event on its input.
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      onClose();
    }}>
    <div className="bitmap-header">
      <div><h2 id={titleId}>{title}</h2><p id={subtitleId} className="hint">{fileName}</p></div>
      {headerAction}
      <button type="button" className="suite-button" onClick={onClose} aria-label={closeLabel} autoFocus>✕</button>
    </div>
    {body ?? <div className="bitmap-body">
      <div className={output ? "bitmap-previews" : "bitmap-previews bitmap-previews--single"}>{source}{output}</div>
      {settings && <div className="bitmap-options">{settings}</div>}
    </div>}
    {footer != null && <div className="bitmap-footer">{footer}</div>}
  </dialog>;
}
