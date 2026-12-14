import { STORE_IDS } from '@lootbunny/core';
import type { Burrow } from '../api';
import { formatCountdown, formatTime, joinList } from '../format';
import { STORE_NAMES, useI18n } from '../i18n';

const RING = 132;

/** The sidebar box: time to the next round, or the round running, and "Check now". */
export function RoundBox({
  burrow,
  now,
  interval,
  onCheck,
}: {
  burrow: Burrow;
  now: number;
  /** The schedule's spacing between rounds, for how full the ring is. */
  interval: number;
  onCheck: () => void;
}) {
  const { t, lang } = useI18n();
  const left = burrow.nextRunAt - now;
  const done = burrow.running ? 0.75 : Math.min(1, Math.max(0, 1 - left / interval));
  const stores = STORE_IDS.filter(
    (id) => burrow.stores.find((store) => store.id === id)?.enabled && id !== 'prime',
  );
  const captcha = Boolean(burrow.claiming?.captchaUntil);
  return (
    <div className={`round${burrow.running ? ' checking' : ''}${captcha ? ' captcha' : ''}`}>
      <svg viewBox="0 0 52 52" aria-hidden="true">
        <circle cx="26" cy="26" r="21" fill="none" stroke="#3a2f63" strokeWidth="7" />
        <circle
          cx="26"
          cy="26"
          r="21"
          fill="none"
          stroke="#ff8f3f"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={RING}
          strokeDashoffset={RING * (1 - done)}
          transform="rotate(-90 26 26)"
        />
      </svg>
      <p aria-live="polite">
        {burrow.claiming && captcha ? (
          <>
            <strong>{t('round.captcha')}</strong>
            {[STORE_NAMES[burrow.claiming.store], burrow.claiming.title].filter(Boolean).join(' · ')}
          </>
        ) : burrow.claiming ? (
          <>
            <strong>{t('round.claiming', { store: STORE_NAMES[burrow.claiming.store] })}</strong>
            {burrow.claiming.title ?? ''}
          </>
        ) : burrow.running ? (
          <>
            <strong>{t('round.checking')}</strong>
            {joinList(
              stores.map((id) => STORE_NAMES[id]),
              lang,
            )}
          </>
        ) : (
          <>
            <strong>{left > 60_000 ? formatCountdown(left) : t('round.soon')}</strong>
            {t('round.left', { time: formatTime(burrow.nextRunAt, lang) })}
          </>
        )}
      </p>
      <button disabled={burrow.running} onClick={onCheck}>
        {t('round.now')}
      </button>
    </div>
  );
}
