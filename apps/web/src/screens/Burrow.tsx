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
/** The stores LootBunny claims in so far. */
const CLAIMING: ReadonlySet<StoreId> = new Set<StoreId>(['steam', 'gog', 'epic']);

interface CardStatus {
  chip: { kind: 'ok' | 'unknown' | 'needs_you'; text: string } | null;
  why: string | null;
  /** Claimed: the price is what it was worth. */
  was: boolean;
}

/** What a card says about its claim: from the last result, or from its store needing the person. */
function cardStatus(offer: Offer, store: BurrowStore | undefined, min: number, t: Translate): CardStatus {
  const name = STORE_NAMES[offer.store];
  const claim = offer.claim ?? null;
  if (claim?.result === 'claimed')
    return { chip: { kind: 'ok', text: t('burrow.chip.claimed') }, why: null, was: true };
  if (claim?.result === 'owned')
    return { chip: { kind: 'unknown', text: t('burrow.chip.owned') }, why: null, was: false };
  if (!CLAIMING.has(offer.store)) return { chip: null, why: null, was: false };
  const reason = store?.stateReason;
  if (store?.state === 'needs_you' && (reason === 'signed_out' || reason === 'verification')) {
    return {
      chip: { kind: 'needs_you', text: t('burrow.chip.needs') },
      why: t(`burrow.why.${reason}`, { store: name }),
      was: false,
    };
  }
  if (claim?.result === 'skipped') {
    const why =
      claim.reason === 'low_reviews'
        ? t('burrow.why.low_reviews', { review: offer.reviewPercent ?? '?', min })
        : claim.reason === 'bundle' || claim.reason === 'not_running' || claim.reason === 'region'
          ? t(`burrow.why.${claim.reason}`)
          : null;
    return { chip: { kind: 'unknown', text: t('burrow.chip.skipped') }, why, was: false };
  }
  if (claim?.result === 'failed') {
    return {
      chip: null,
      why:
        claim.reason === 'not_free'
          ? // Epic's is an order that did not come to zero, which LootBunny never places.
            offer.store === 'epic'
            ? t('burrow.why.orderNotFree')
            : t('burrow.why.notFree', { store: name })
          : claim.reason === 'captcha'
            ? t('burrow.why.captcha', { store: name })
            : t('burrow.why.retry', { store: name }),
      was: false,
    };
  }
  return { chip: null, why: null, was: false };
}
const COVERS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];

function Card({
  offer,
  index,
  now,
  status,
}: {
  offer: Offer;
  index: number;
  now: number;
  status: CardStatus;
}) {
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
      {status.chip && <span className={`badge ${status.chip.kind}`}>{status.chip.text}</span>}
      <span className="where">{where}</span>
      {status.why && <span className="why">{status.why}</span>}
      {offer.price && (
        <span className="price">
          {t(status.was ? 'burrow.worthWas' : 'burrow.worth')} <s>{formatPrice(offer.price, lang)}</s>
        </span>
      )}
    </li>
  );
}

interface StoreLine {
  text: string;
  muted: boolean;
  error: boolean;
  ok?: boolean;
  action?: string;
}

function storeLine(store: BurrowStore, t: Translate, lang: 'en' | 'es', now: number): StoreLine {
  if (!store.enabled) return { text: t('stores.desc.disabled'), muted: true, error: false };
  if (store.lastCheck === 'needs_browser' || (store.id === 'prime' && store.lastCheck === null)) {
    return { text: t('burrow.browserOnly'), muted: true, error: false };
  }
  if (store.lastCheck === 'unreachable' || store.lastCheck === 'changed') {
    const time = formatTime(store.stateSince ?? store.lastCheckedAt ?? now, lang);
    return { text: t(`burrow.${store.lastCheck}`, { time }), muted: false, error: true };
  }
  if (CLAIMING.has(store.id) && store.stateReason !== 'reading') {
    const checkedAt = store.lastCheckedAt ?? store.sessionCheckedAt ?? null;
    const reason = store.stateReason;
    if (store.state === 'ok' && checkedAt !== null) {
      const when = ago(checkedAt, now, lang, t);
      return {
        text: store.accountName
          ? t('burrow.sessionAs', { name: store.accountName, ago: when })
          : t('burrow.session', { ago: when }),
        muted: false,
        error: false,
        ok: true,
      };
    }
    if (store.state === 'needs_you' && (reason === 'signed_out' || reason === 'verification')) {
      return {
        text: t(`burrow.needs.${reason}`, { store: STORE_NAMES[store.id] }),
        muted: false,
        error: false,
        action: t(reason === 'signed_out' ? 'burrow.signIn' : 'burrow.open'),
      };
    }
    if (store.state === 'error') return { text: t('burrow.sessionError'), muted: false, error: true };
  }
  if (store.lastCheckedAt === null) return { text: t('burrow.notChecked'), muted: true, error: false };
  return {
    text: t('burrow.checked', { ago: ago(store.lastCheckedAt, now, lang, t) }),
    muted: false,
    error: false,
  };
}

function eventText(event: BurrowEvent, t: Translate, lang: 'en' | 'es'): string {
  const store = event.store ? STORE_NAMES[event.store] : '';
  const data = event.data;
  const title = String(data.title ?? '');
  switch (event.kind) {
    case 'round_finished': {
      const reason = data.reason === 'scheduled' ? 'scheduled' : 'manual';
      const found = Number(data.found ?? 0);
      const fresh = Number(data.new ?? 0);
      const claimed = Number(data.claimed ?? 0);
      if (found === 0) return t(`event.roundEmpty.${reason}`);
      if (claimed > 0) {
        return t(`event.round.claimed.${reason}`, {
          found: t(found === 1 ? 'event.games.one' : 'event.games.other', { n: found }),
          claimed: t(claimed === 1 ? 'event.claimed.one' : 'event.claimed.other', { n: claimed }),
        });
      }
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
    case 'claims_done': {
      const titles = Array.isArray(data.titles) ? data.titles.map(String) : [];
      return t(titles.length === 1 ? 'event.claimsDone.one' : 'event.claimsDone.other', {
        titles: joinList(titles, lang),
        store,
      });
    }
    case 'claim_owned':
      return t('event.owned', { title, store });
    case 'claim_skipped':
      if (data.reason === 'low_reviews') {
        return t('event.skipped.low_reviews', {
          title,
          review: String(data.review ?? '?'),
          min: String(data.min ?? '?'),
        });
      }
      return t(
        data.reason === 'not_running'
          ? 'event.skipped.not_running'
          : data.reason === 'region'
            ? 'event.skipped.region'
            : 'event.skipped.bundle',
        { title, store },
      );
    case 'claim_failed': {
      const known = ['unconfirmed', 'not_free', 'age_gate', 'captcha'];
      let key = known.includes(String(data.reason)) ? String(data.reason) : 'other';
      if (key === 'not_free' && event.store === 'epic') key = 'orderNotFree';
      return t(`event.failed.${key}` as 'event.failed.other', { title, store });
    }
    case 'claim_captcha':
      return t('event.captcha', { title, store });
    case 'store_needs_you':
      return t(data.reason === 'verification' ? 'event.needs.verification' : 'event.needs.signed_out', {
        store,
      });
    case 'store_session_ok':
      return t('event.sessionOk', { store });
    case 'store_session_error': {
      const known = ['timeout', 'session_unknown', 'browser_failed'];
      const key = known.includes(String(data.reason)) ? String(data.reason) : 'other';
      return t(`event.sessionError.${key}` as 'event.sessionError.other', { store });
    }
    case 'store_postponed':
      return t('event.postponed', { store });
    case 'store_signed_out':
      return t('event.signedOut', { store });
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
  const min = burrow.steamMinReview ?? 0;
  const storeOf = (id: StoreId) => burrow.stores.find((store) => store.id === id);
  const claimedOffers = offers.filter((offer) => offer.claim?.result === 'claimed');
  const claimed = claimedOffers.length;
  const claimedIn = new Set(claimedOffers.map((offer) => offer.store));
  const oneStore = claimedIn.size === 1 ? STORE_NAMES[[...claimedIn][0]!] : null;
  const pending = (offer: Offer) => offer.claim?.result !== 'claimed' && offer.claim?.result !== 'owned';
  const needing = burrow.stores.find(
    (store) =>
      store.enabled &&
      CLAIMING.has(store.id) &&
      store.state === 'needs_you' &&
      (store.stateReason === 'signed_out' || store.stateReason === 'verification') &&
      offers.some((offer) => offer.store === store.id && pending(offer)),
  );
  const lead = [
    oneStore
      ? t(claimed === 1 ? 'burrow.lead.claimedIn.one' : 'burrow.lead.claimedIn.other', {
          n: claimed,
          store: oneStore,
        })
      : t(claimed === 0 ? 'burrow.lead.claimed.zero' : 'burrow.lead.claimed.other', { n: claimed }),
    needing
      ? t(`burrow.lead.needs.${needing.stateReason as 'signed_out' | 'verification'}`, {
          store: STORE_NAMES[needing.id],
        })
      : null,
  ]
    .filter(Boolean)
    .join(' ');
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
            <p>{lead}</p>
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
              <Card
                key={offer.id}
                offer={offer}
                index={index}
                now={now}
                status={cardStatus(offer, storeOf(offer.store), min, t)}
              />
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
                  {line.error ? (
                    <span className="badge error">{t('stores.state.error')}</span>
                  ) : line.action ? (
                    <button className="link attention" onClick={onStores}>
                      {line.action}
                    </button>
                  ) : line.ok ? (
                    <span className="badge ok">{t('stores.state.ok')}</span>
                  ) : (
                    <span />
                  )}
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
                  <span>{eventText(event, t, lang)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
