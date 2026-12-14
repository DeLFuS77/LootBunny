import { useState } from 'react';
import { ApiError, api } from '../api';
import { FormError, Gate } from '../components/Gate';
import { type Key, useI18n } from '../i18n';

const MIN = 10;
const MAX = 1024;

export function Setup({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    // Counted in characters, as the server does, so an emoji counts once.
    const length = Array.from(password.normalize('NFC')).length;
    if (length < MIN) return setError('setup.tooShort');
    if (length > MAX) return setError('setup.tooLong');
    if (password !== repeat) return setError('setup.mismatch');
    setError(null);
    setBusy(true);
    try {
      await api.setup(password);
      onDone();
    } catch (failure) {
      setBusy(false);
      if (failure instanceof ApiError && failure.status === 409) setError('setup.taken');
      else if (failure instanceof ApiError && failure.code === 'password_length') setError('setup.tooShort');
      else throw failure;
    }
  };

  return (
    <Gate title={t('setup.title')} lead={t('setup.lead')} onSubmit={submit}>
      <label>
        {t('setup.password')}
        <input
          className="field"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={error === 'setup.tooShort' || error === 'setup.tooLong'}
          aria-describedby={error ? 'setup-error' : undefined}
          autoFocus
        />
      </label>
      <label>
        {t('setup.repeat')}
        <input
          className="field"
          type="password"
          autoComplete="new-password"
          value={repeat}
          onChange={(event) => setRepeat(event.target.value)}
          aria-invalid={error === 'setup.mismatch'}
        />
      </label>
      {error && <FormError id="setup-error">{t(error)}</FormError>}
      <button className="primary" type="submit" disabled={busy}>
        {t('setup.submit')}
      </button>
    </Gate>
  );
}
