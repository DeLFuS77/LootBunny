import { STORE_IDS } from '@lootbunny/core';
import { useEffect, useRef, useState } from 'react';
import { ApiError, type Lang, type Settings as SettingsShape, type SettingsPatch, api } from '../api';
import { type Key, STORE_NAMES, useI18n } from '../i18n';

type SaveState =
  { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; message: string };

const STORE_HINTS = {
  epic: 'settings.epic',
  steam: 'settings.steam',
  gog: 'settings.gog',
  prime: 'settings.prime',
} as const satisfies Record<string, Key>;

const SLIDER_DELAY_MS = 300;

export function Settings({
  settings,
  onChange,
  onLogout,
}: {
  settings: SettingsShape;
  onChange: (settings: SettingsShape) => void;
  onLogout: () => void;
}) {
  const { t } = useI18n();
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [minReview, setMinReview] = useState(settings.steamMinReview);
  const [times, setTimes] = useState(settings.schedule.times.join(', '));
  const [country, setCountry] = useState(settings.country);
  const sliderTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** A slider value waiting for the person to stop moving it. Never dropped: see below. */
  const pendingSlider = useRef<number | null>(null);

  const apply = async (patch: SettingsPatch) => {
    setSave({ kind: 'saving' });
    try {
      const saved = await api.saveSettings(patch);
      onChange(saved);
      setMinReview(saved.steamMinReview);
      setTimes(saved.schedule.times.join(', '));
      setCountry(saved.country);
      setSave({ kind: 'saved' });
    } catch (failure) {
      if (!(failure instanceof ApiError)) throw failure;
      // The controls go back to what the server holds.
      setMinReview(settings.steamMinReview);
      setCountry(settings.country);
      setSave({ kind: 'failed', message: failure.message });
    }
  };

  const flushSlider = () => {
    clearTimeout(sliderTimer.current);
    const value = pendingSlider.current;
    pendingSlider.current = null;
    if (value !== null) void apply({ steamMinReview: value });
  };
  const flushRef = useRef(flushSlider);
  flushRef.current = flushSlider;

  // Leaving Settings right after moving the slider still saves it.
  useEffect(() => () => flushRef.current(), []);

  const onSlider = (value: number) => {
    setMinReview(value);
    pendingSlider.current = value;
    clearTimeout(sliderTimer.current);
    sliderTimer.current = setTimeout(flushSlider, SLIDER_DELAY_MS);
  };

  const scheduleChoice = settings.schedule.mode === 'times' ? 'times' : String(settings.schedule.hours);
  const onSchedule = (choice: string) => {
    if (choice === 'times') {
      // Fixed times need at least one; start from the first time Epic changes its games.
      const start = settings.schedule.times.length > 0 ? settings.schedule.times : ['17:05'];
      void apply({ schedule: { mode: 'times', times: start } });
    } else {
      void apply({ schedule: { mode: 'interval', hours: Number(choice) as 6 | 12 | 24 } });
    }
  };

  const onTimesBlur = () => {
    const list = times
      .split(/[,\s]+/)
      .map((time) => time.trim())
      .filter(Boolean);
    if (list.join(',') === settings.schedule.times.join(',')) return;
    void apply({ schedule: { times: list } });
  };

  const onCountryBlur = () => {
    const code = country.trim().toUpperCase();
    if (code === settings.country) return setCountry(code);
    void apply({ country: code });
  };

  return (
    <section>
      <header className="head">
        <div>
          <h1>{t('nav.settings')}</h1>
          <p>{t('settings.lead')}</p>
        </div>
        <p
          className={`status ${save.kind === 'failed' ? 'failed' : save.kind === 'saving' ? 'pending' : ''}`}
          role="status"
          aria-live="polite"
        >
          {save.kind === 'saving' && t('common.saving')}
          {save.kind === 'saved' && t('common.saved')}
          {save.kind === 'failed' && t('common.error', { message: save.message })}
        </p>
      </header>

      <div className="settings">
        <section className="panel">
          <h2>{t('settings.what')}</h2>
          {STORE_IDS.map((id) => (
            <div className="row" key={id}>
              <div>
                {STORE_NAMES[id]}
                <small>{t(STORE_HINTS[id])}</small>
              </div>
              <input
                className="switch"
                type="checkbox"
                aria-label={STORE_NAMES[id]}
                checked={settings.stores[id]}
                onChange={(event) => void apply({ stores: { [id]: event.target.checked } })}
              />
            </div>
          ))}
          <div className="row">
            <div>
              <label htmlFor="min-review">{t('settings.minReview')}</label>
              <small>
                {minReview === 0 ? t('settings.minReviewAny') : t('settings.minReviewNow', { n: minReview })}
              </small>
            </div>
            <input
              id="min-review"
              type="range"
              min={0}
              max={100}
              step={5}
              value={minReview}
              onChange={(event) => onSlider(Number(event.target.value))}
            />
          </div>
        </section>

        <section className="panel">
          <h2>{t('settings.when')}</h2>
          <fieldset className="choices">
            <legend className="visually-hidden">{t('settings.frequency')}</legend>
            {(
              [
                ['6', 'settings.every6'],
                ['12', 'settings.every12'],
                ['24', 'settings.every24'],
                ['times', 'settings.fixed'],
              ] as const
            ).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="schedule"
                  value={value}
                  checked={scheduleChoice === value}
                  onChange={() => onSchedule(value)}
                />
                {t(label)}
              </label>
            ))}
          </fieldset>
          {settings.schedule.mode === 'times' && (
            <div className="row" style={{ marginTop: 12 }}>
              <div>
                <label htmlFor="times">{t('settings.times')}</label>
                <small>{t('settings.timesHint')}</small>
              </div>
              <input
                id="times"
                className="field"
                inputMode="numeric"
                value={times}
                onChange={(event) => setTimes(event.target.value)}
                onBlur={onTimesBlur}
              />
            </div>
          )}

          <h2 style={{ marginTop: 26 }}>{t('settings.notifications')}</h2>
          <div className="row">
            <div>
              {t('settings.notifyOnClaim')}
              <small>{t('settings.notifyOnClaimHint')}</small>
            </div>
            <input
              className="switch"
              type="checkbox"
              aria-label={t('settings.notifyOnClaim')}
              checked={settings.notifyOnClaim}
              onChange={(event) => void apply({ notifyOnClaim: event.target.checked })}
            />
          </div>
        </section>

        <section className="panel">
          <h2>{t('settings.access')}</h2>
          <div className="row">
            <div>
              <label htmlFor="session-days">{t('settings.sessionDays')}</label>
              <small>{t('settings.sessionDaysHint')}</small>
            </div>
            <select
              id="session-days"
              className="field"
              value={settings.sessionDays}
              onChange={(event) => void apply({ sessionDays: Number(event.target.value) as 1 | 7 | 30 })}
            >
              <option value={30}>{t('settings.days30')}</option>
              <option value={7}>{t('settings.days7')}</option>
              <option value={1}>{t('settings.days1')}</option>
            </select>
          </div>
          <div className="row">
            <div>
              {t('settings.logout')}
              <small>{t('settings.logoutHint')}</small>
            </div>
            <button className="outline" onClick={onLogout}>
              {t('settings.logoutButton')}
            </button>
          </div>
        </section>

        <section className="panel">
          <h2>{t('settings.region')}</h2>
          <div className="row">
            <div>
              <label htmlFor="language">{t('settings.language')}</label>
            </div>
            <select
              id="language"
              className="field"
              value={settings.language}
              onChange={(event) => void apply({ language: event.target.value as Lang })}
            >
              <option value="en" lang="en">
                English
              </option>
              <option value="es" lang="es">
                Español
              </option>
            </select>
          </div>
          <div className="row">
            <div>
              <label htmlFor="country">{t('settings.country')}</label>
              <small>{t('settings.countryHint')}</small>
            </div>
            <input
              id="country"
              className="field"
              maxLength={2}
              autoCapitalize="characters"
              value={country}
              onChange={(event) => setCountry(event.target.value)}
              onBlur={onCountryBlur}
            />
          </div>
        </section>
      </div>
    </section>
  );
}
