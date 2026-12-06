import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ProjectButton } from './ProjectButton';
import { createTranslator, useLanguage } from './locale';

const t = createTranslator({ de: {
  'Leave {tool}?': '{tool} verlassen?',
  'Stay in {tool}': 'In {tool} bleiben',
  'Leave {tool}': '{tool} verlassen',
  'Return to the File & Form home page?': 'Zur Startseite von File & Form zurückkehren?',
  'You have unsaved changes in this project.': 'Dieses Projekt enthält ungespeicherte Änderungen.',
  'Leaving closes the current game image.': 'Beim Verlassen wird das aktuelle Spielabbild geschlossen.',
  'The latest changes could not be kept in this browser.': 'Die letzten Änderungen konnten in diesem Browser nicht gespeichert werden.',
  'Leave anyway': 'Trotzdem verlassen',
  'Saving…': 'Wird gespeichert …',
} });

type Props = {
  tool: string;
  label: string;
  needsConfirmation: () => boolean;
  message?: 'You have unsaved changes in this project.' | 'Leaving closes the current game image.';
  finishSaving?: () => Promise<boolean>;
};

export function ToolExit({ tool, label, needsConfirmation, message, finishSaving }: Props) {
  useLanguage();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const stayButton = useRef<HTMLButtonElement>(null);
  const attempt = useRef(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  function stay() {
    ++attempt.current;
    setSaving(false);
    setFailed(false);
    dialog.current?.close();
  }

  async function leave() {
    if (saving) return;
    if (finishSaving && !failed) {
      const current = ++attempt.current;
      setSaving(true);
      const saved = await finishSaving().catch(() => false);
      if (current !== attempt.current) return;
      setSaving(false);
      if (!saved) {
        setFailed(true);
        if (!dialog.current?.open) dialog.current?.showModal();
        stayButton.current?.focus();
        return;
      }
    }
    window.location.assign('/');
  }

  return <>
    <ProjectButton icon="exit" label={label} onClick={() => {
      if (needsConfirmation()) dialog.current?.showModal();
      else void leave();
    }}/>
    {createPortal(<dialog ref={dialog} className="suite-dialog tool-exit-dialog"
      aria-labelledby={id + '-title'} aria-describedby={id + '-description'}
      onCancel={event => { event.preventDefault(); stay(); }}>
      <h2 id={id + '-title'}>{t('Leave {tool}?', { tool })}</h2>
      <p id={id + '-description'} aria-live="polite">{t(failed ? 'The latest changes could not be kept in this browser.' :
        message ?? 'Return to the File & Form home page?')}</p>
      <div className="tool-exit-actions">
        <button type="button" className="suite-button tool-exit-stay" ref={stayButton} autoFocus onClick={stay}>{t('Stay in {tool}', { tool })}</button>
        <button type="button" className="suite-button" disabled={saving} onClick={() => void leave()}>
          {saving ? t('Saving…') : failed ? t('Leave anyway') : t('Leave {tool}', { tool })}
        </button>
      </div>
    </dialog>, document.body)}
  </>;
}
