import { useState, type ReactNode } from 'react';
import './disclosure-panel.css';

export type DisclosurePanelProps = {
  title: string;
  summary?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  keepMounted?: boolean;
};

export function DisclosurePanel({ title, summary, children, defaultOpen = false, keepMounted = false }: DisclosurePanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  return <details className="panel" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="panel__header">
      <span>{title}</span>{summary && <span className="panel__summary">{summary}</span>}
    </summary>
    {(open || keepMounted) && <div className="panel__body">{children}</div>}
  </details>;
}
