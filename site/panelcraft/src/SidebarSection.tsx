import {useMemo, type ReactNode} from 'react';
import {DisclosurePanel} from '../../shared/DisclosurePanel';
import {t} from './i18n';

function SectionContent({render}: {render: () => ReactNode}) {
  return render();
}

export function SidebarSection({title, summary, children, initiallyOpen}: {
  title: string;
  summary?: ReactNode;
  initiallyOpen?: boolean;
  children: ReactNode | (() => ReactNode);
}) {
  const key = 'fileandform.panelcraft.sidebar.' + title;
  const defaultOpen = useMemo(() => {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved !== null) return saved === 'open';
    } catch { /* Storage is optional. */ }
    return initiallyOpen ?? title === 'Parts';
  }, [key, title, initiallyOpen]);
  return (
    <DisclosurePanel
      key={key}
      title={t(title)}
      summary={summary}
      defaultOpen={defaultOpen}
      keepMounted={typeof children !== 'function'}
      onOpenChange={(open) => {
        try {
          sessionStorage.setItem(key, open ? 'open' : 'closed');
        } catch { /* The section still works without storage. */ }
      }}
    >
      {typeof children === 'function' ? <SectionContent render={children} /> : children}
    </DisclosurePanel>
  );
}
