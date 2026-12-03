import './workspace-tabs.css';

export function WorkspaceTabs<Id extends string>({ tabs, active, onSelect, label, prefix }: {
  tabs: readonly { id: Id; label: string; disabled?: boolean }[];
  active: Id;
  onSelect: (id: Id) => void;
  label: string;
  prefix: string;
}) {
  return <nav className="workspace-tabs" role="tablist" aria-label={label} onKeyDown={event => {
    const available = tabs.filter(tab => !tab.disabled);
    const index = available.findIndex(tab => tab.id === active);
    const next = event.key === 'ArrowLeft' ? (index + available.length - 1) % available.length :
      event.key === 'ArrowRight' ? (index + 1) % available.length :
      event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1 : -1;
    const tab = available[next];
    if (!tab) return;
    event.preventDefault();
    onSelect(tab.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`[id="${prefix}-tab-${tab.id}"]`)?.focus();
  }}>
    {tabs.map(({ id, label, disabled }) => <button key={id} type="button" role="tab" id={`${prefix}-tab-${id}`}
      aria-controls={`${prefix}-panel`} aria-selected={active === id} tabIndex={active === id ? 0 : -1}
      disabled={disabled} onClick={() => onSelect(id)}>{label}</button>)}
  </nav>;
}
