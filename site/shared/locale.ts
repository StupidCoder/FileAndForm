import { useSyncExternalStore } from 'react';

const changeEvent = 'fileandform:preferences';

function subscribe(onChange: () => void) {
  document.addEventListener(changeEvent, onChange);
  return () => document.removeEventListener(changeEvent, onChange);
}

export const language = () => document.documentElement.lang;
export const useLanguage = () => useSyncExternalStore(subscribe, language);

export function createTranslator(catalogs: Record<string, Record<string, string>>) {
  return (key: string, values?: Record<string, string | number>) => {
    const message = catalogs[language()]?.[key] ?? key;
    return values ? message.replace(/\{(\w+)\}/g, (token, name: string) => String(values[name] ?? token)) : message;
  };
}
