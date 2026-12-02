import { useEffect, useRef, type ReactNode } from 'react';
import './import-dialog.css';

export function ImportDialog({ title, fileName, closeLabel, onClose, source, output, settings, footer }: {
  title: string;
  fileName: string;
  closeLabel: string;
  onClose: () => void;
  source: ReactNode;
  output?: ReactNode;
  settings?: ReactNode;
  footer: ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = modal.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return <dialog className="bitmap-dialog suite-dialog" ref={modal} aria-labelledby="bitmap-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="bitmap-header">
      <div><h2 id="bitmap-title">{title}</h2><p className="hint">{fileName}</p></div>
      <button type="button" className="suite-button" onClick={onClose} aria-label={closeLabel} autoFocus>✕</button>
    </div>
    <div className="bitmap-body">
      <div className={output ? "bitmap-previews" : "bitmap-previews bitmap-previews--single"}>{source}{output}</div>
      {settings && <div className="bitmap-options">{settings}</div>}
    </div>
    <div className="bitmap-footer">{footer}</div>
  </dialog>;
}
