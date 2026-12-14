import type { StoreId } from '@lootbunny/core';
import { useState } from 'react';
import type { Burrow as BurrowData, BurrowEvent, BurrowStore, Offer } from '../api';
import { Bunny } from '../components/Bunny';
import { endsIn, formatAgo, formatPrice, formatTime, formatWhen, joinList } from '../format';
import { STORE_NAMES, type Translate, useI18n } from '../i18n';
import { Empty } from './Empty';

/** "2 minutes ago", or "just now" within the first minute. */
function ago(at: number, now: number, lang: 'en' | 'es', t: Translate): string {
  return now - at < 60_000 ? t('burrow.justNow') : formatAgo(at, now, lang);
}

const SEALS: Record<StoreId, string> = { epic: 'E', steam: 'S', gog: 'G', prime: 'P' };
const COVERS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];

function Card({ offer, index, now }: { offer: Offer; index: number; now: number }) {
  const { t, lang } = useI18n();
  const [broken, setBroken] = useState(false);
  const store = STORE_NAMES[offer.store];
  let where: string = store;
  if (offer.endsAt !== null) {
    const end = endsIn(offer.endsAt, now, lang);
    where =
      end.kind === 'hours'
        ? t(end.n === 1 ? 'burrow.hours.one' : 'burrow.hours.other', { store, n: end.n })
        : end.kind === 'day'
          ? t('burrow.until', { store, day: end.day })
          : t('burrow.days', { store, n: end.n });
  }
  const photo = offer.coverUrl && !broken;
  return (
    <li className="game">
      {photo ? (
        <div className="cover photo">
          <img src={offer.coverUrl!} alt="" loading="lazy" onError={() => setBroken(true)} />
        </div>
      ) : (
        <div className={`cover ${COVERS[index % COVERS.length]}`}>
          <b>{offer.title}</b>
        </div>
      )}
      {photo && <span className="name">{offer.title}</span>}
      <span className="where">{where}</span>
      {offer.price && (
        <span className="price">
          {t('burrow.worth')} <s>{formatPrice(offer.price, lang)}</s>
        </span>
      )}
    </li>
  );
}

function storeLine(store: BurrowStore, t: Translate, lang: 'en' | 'es', now: number) {
  if (!store.enabled) return { text: t('stores.desc.disabled'), muted: true, error: false };
  if (store.lastCheck === 'needs_browser' || (store.id === 'prime' && store.lastCheck === null)) {
    return { text: t('burrow.browserOnly'), muted: true, error: false };
  }
  if (store.lastCheck === 'unreachable' || store.lastCheck === 'changed') {
    const time = formatTime(store.stateSince ?? store.lastCheckedAt ?? now, lang);
    return { text: t(`burrow.${store.lastCheck}`, { time }), muted: false, error: true };
  }
  if (store.lastCheckedAt === null) return { text: t('burrow.notChecked'), muted: true, error: false };
  return {
    text: t('burrow.checked', { ago: ago(store.lastCheckedAt, now, lang, t) }),
    muted: false,
    error: false,
  };
}

function eventText(event: BurrowEvent, t: Translate): string {
  const store = event.store ? STORE_NAMES[event.store] : '';
  const data = event.data;
  switch (event.kind) {
    case 'round_finished': {
      const reason = data.reason === 'scheduled' ? 'scheduled' : 'manual';
      const found = Number(data.found ?? 0);
      const fresh = Number(data.new ?? 0);
      if (found === 0) return t(`event.roundEmpty.${reason}`);
      return t(`event.round.${reason}`, {
        found: t(found === 1 ? 'event.games.one' : 'event.games.other', { n: found }),
        new: t(fresh === 0 ? 'event.new.zero' : fresh === 1 ? 'event.new.one' : 'event.new.other', {
          n: fresh,
        }),
      });
    }
    case 'offer_new':
      return t('event.offerNew', { store, title: String(data.title ?? '') });
    case 'store_failed':
      return t(data.status === 'changed' ? 'event.changed' : 'event.unreachable', { store });
    case 'store_recovered':
      return t('event.recovered', { store });
    case 'round_failed':
      return t('event.roundFailed');
    default:
      return event.kind;
  }
}

export function Burrow({ burrow, now, onStores }: { burrow: BurrowData; now: number; onStores: () => void }) {
  const { t, lang } = useI18n();

  if (burrow.lastRunAt === null) {
    return <Empty title={t('nav.burrow')} text={t('empty.burrow')} onStores={onStores} />;
  }

  const offers = burrow.offers;
  const fromGamerPower = offers.some((offer) => offer.price?.source === 'gamerpower');
  const looked = burrow.stores
    .filter((store) => store.enabled && store.lastCheck === 'ok')
    .map((store) => STORE_NAMES[store.id]);

  return (
    <section>
      <header className="head">
        {offers.length > 0 ? (
          <div>
            <h1>{t(offers.length === 1 ? 'burrow.free.one' : 'burrow.free.other', { n: offers.length })}</h1>
            <p>{t(offers.length === 1 ? 'burrow.lead.one' : 'burrow.lead.other')}</p>
          </div>
        ) : (
          <div>
            <h1>{t('burrow.nothingTitle')}</h1>
            <p>
              {looked.length === 0
                ? t('burrow.noneRead', { time: formatTime(burrow.nextRunAt, lang) })
                : t('burrow.nothingLead', {
                    stores: joinList(looked, lang),
                    ago: ago(burrow.lastRunAt, now, lang, t),
                    time: formatTime(burrow.nextRunAt, lang),
                  })}
            </p>
          </div>
        )}
      </header>

      {offers.length > 0 ? (
        <>
          <ul className="shelf" aria-label={t('burrow.shelf')}>
            {offers.map((offer, index) => (
              <Card key={offer.id} offer={offer} index={index} now={now} />
            ))}
          </ul>
          {fromGamerPower && (
            <p className="source">
              <span>
                {t('burrow.source')}{' '}
                <a href="https://www.gamerpower.com" target="_blank" rel="noopener noreferrer">
                  GamerPower
                </a>
              </span>
            </p>
          )}
        </>
      ) : (
        <div className="empty">
          <Bunny />
          <strong>{t('burrow.nothing')}</strong>
          <p>{t('burrow.nothingHint')}</p>
        </div>
      )}

      <div className="two">
        <section className="panel" aria-labelledby="burrow-stores">
          <h2 id="burrow-stores">{t('burrow.stores')}</h2>
          <ul className="mini-stores">
            {burrow.stores.map((store) => {
              const line = storeLine(store, t, lang, now);
              return (
                <li key={store.id}>
                  <span className="seal">{SEALS[store.id]}</span>
                  <div>
                    {STORE_NAMES[store.id]}
                    <small className={line.muted ? 'muted' : undefined}>{line.text}</small>
                  </div>
                  {line.error ? <span className="badge error">{t('stores.state.error')}</span> : <span />}
                </li>
              );
            })}
          </ul>
        </section>
        <section className="panel" aria-labelledby="burrow-latest">
          <h2 id="burrow-latest">{t('burrow.latest')}</h2>
          {burrow.events.length === 0 ? (
            <p className="note">{t('burrow.noEvents')}</p>
          ) : (
            <ul className="log">
              {burrow.events.map((event) => (
                <li key={event.id}>
                  <time dateTime={new Date(event.at).toISOString()}>{formatWhen(event.at, now, lang)}</time>
                  <span>{eventText(event, t)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
