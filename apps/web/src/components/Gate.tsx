import type { FormEvent, ReactNode } from 'react';
import { useI18n } from '../i18n';
import { Brand } from './Bunny';

/** The centred card used before the panel opens: create the password, or sign in. */
export function Gate({
  title,
  lead,
  onSubmit,
  children,
}: {
  title: string;
  lead?: string;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const { t, lang, setLang } = useI18n();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <div className="gate">
      <form className="card" onSubmit={submit} noValidate>
        <Brand />
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
        {children}
        <div className="lang-switch" role="group" aria-label={t('gate.lang')}>
          <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>
            English
          </button>
          <button type="button" lang="es" aria-pressed={lang === 'es'} onClick={() => setLang('es')}>
            Español
          </button>
        </div>
      </form>
    </div>
  );
}

export function FormError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="form-error" id={id} role="alert">
      {children}
    </p>
  );
}
