import {useMemo, type ReactNode} from 'react';
import {DisclosurePanel} from '../../shared/DisclosurePanel';
import {t} from './i18n';

export function SidebarSection({title, summary, children, initiallyOpen}: {
  title: string;
  summary?: ReactNode;
  initiallyOpen?: boolean;
  children: ReactNode;
}) {
  const key = 'fileandform.panelcraft.sidebar.' + title;
  const defaultOpen = useMemo(() => {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved !== null) return saved === 'open';
    } catch { /* Storage is optional. */ }
    return initiallyOpen ?? title === 'Scene parts';
  }, [key, title, initiallyOpen]);
  return (
    <DisclosurePanel
      key={key}
      title={t(title)}
      summary={summary}
      defaultOpen={defaultOpen}
      keepMounted
      onOpenChange={(open) => {
        try {
          sessionStorage.setItem(key, open ? 'open' : 'closed');
        } catch { /* The section still works without storage. */ }
      }}
    >
      {children}
    </DisclosurePanel>
  );
}
