import { useState } from 'react';
import { ApiError, api } from '../api';
import { FormError, Gate } from '../components/Gate';
import { type Key, useI18n } from '../i18n';

export function Login({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await api.login(password);
      onDone();
    } catch (failure) {
      setBusy(false);
      if (failure instanceof ApiError && failure.status === 429) setError('login.locked');
      else if (failure instanceof ApiError && failure.status === 401) setError('login.wrong');
      else throw failure;
    }
  };

  return (
    <Gate title={t('login.title')} onSubmit={submit}>
      <label>
        {t('login.password')}
        <input
          className="field"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={error !== null}
          aria-describedby={error ? 'login-error' : undefined}
          autoFocus
        />
      </label>
      {error && <FormError id="login-error">{t(error)}</FormError>}
      <button className="primary" type="submit" disabled={busy || password === ''}>
        {t('login.submit')}
      </button>
    </Gate>
  );
}
