import type { StoreId } from '@lootbunny/core';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, type StoreRow, api } from '../api';
import { RemoteScreen } from '../components/RemoteScreen';
import { formatAgo, formatTime } from '../format';
import { STORE_NAMES, type Translate, useI18n } from '../i18n';

const SESSION_ERRORS = ['session_unknown', 'browser_failed', 'timeout', 'page_changed'] as const;

/** What a store row says, and whether its button opens a check rather than a sign-in. */
function describe(store: StoreRow, t: Translate, lang: 'en' | 'es', now: number) {
  const name = STORE_NAMES[store.id];
  const reason = store.stateReason;
  const since = formatTime(store.stateSince ?? now, lang);
  if (!store.enabled) return { text: t('stores.desc.disabled'), check: false };
  if (store.captcha)
    return { text: t('stores.desc.captcha', { title: store.captcha.title ?? '' }), check: false };
  if (store.state === 'needs_you' && reason === 'signed_out') {
    return { text: t('stores.desc.signed_out', { store: name, time: since }), check: false };
  }
  if (store.state === 'needs_you' && reason === 'verification') {
    return { text: t('stores.desc.verification', { store: name, time: since }), check: true };
  }
  if (store.state === 'error') {
    const known = SESSION_ERRORS.find((entry) => entry === reason);
    if (known)
      return { text: t(`stores.desc.${known}`, { store: name }), check: known === 'session_unknown' };
  }
  if (store.state === 'ok' && store.sessionCheckedAt !== null) {
    const ago = formatAgo(store.sessionCheckedAt, now, lang);
    return {
      text: store.accountName
        ? t('stores.desc.okAs', { name: store.accountName, ago })
        : t('stores.desc.okChecked', { ago }),
      check: false,
    };
  }
  return { text: t(`stores.desc.${store.state}`), check: false };
}

export function Stores() {
  const { t, lang } = useI18n();
  const now = Date.now();
  const [stores, setStores] = useState<StoreRow[] | null>(null);
  const [busy, setBusy] = useState<StoreId | null>(null);
  const [failed, setFailed] = useState(false);
  /** The remote screen: the person's own window, or a look at a claim's captcha ("watch"). */
  const [remote, setRemote] = useState<{ store: StoreId; ready: boolean; watch?: boolean } | null>(null);
  const [asking, setAsking] = useState<StoreId | null>(null);
  const [notNow, setNotNow] = useState(false);
  /** After the remote screen closes, LootBunny looks at the session: watch until that ends. */
  const [watchUntil, setWatchUntil] = useState(0);

  const load = useCallback(async () => {
    const list = await api.stores();
    setStores(list);
    setBusy(list.find((store) => store.browserOpen)?.id ?? null);
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  useEffect(() => {
    if (watchUntil === 0) return;
    let seen = false;
    const timer = setInterval(() => {
      if (Date.now() > watchUntil) {
        setWatchUntil(0);
        return;
      }
      api
        .stores()
        .then((list) => {
          setStores(list);
          const checking = list.some((store) => store.claiming);
          if (checking) seen = true;
          else if (seen) setWatchUntil(0);
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [watchUntil]);

  const logout = async (store: StoreId) => {
    setNotNow(false);
    try {
      await api.logoutStore(store);
      setAsking(null);
      await load();
    } catch (failure) {
      setAsking(null);
      if (failure instanceof ApiError && failure.status === 409) setNotNow(true);
      else if (failure instanceof ApiError && failure.status !== 401) setFailed(true);
    }
  };

  const open = async (store: StoreId) => {
    setFailed(false);
    if (busy === store) {
      setRemote({ store, ready: true });
      return;
    }
    setRemote({ store, ready: false });
    try {
      await api.openStore(store);
      setBusy(store);
      setRemote({ store, ready: true });
    } catch (failure) {
      setRemote(null);
      if (failure instanceof ApiError && failure.status === 409) {
        setBusy(failure.body.busy as StoreId);
      } else if (failure instanceof ApiError && failure.status !== 401) {
        setFailed(true);
      }
    }
  };

  const claiming = stores?.find((store) => store.claiming)?.id ?? null;
  const waiting = stores?.find((store) => store.captcha) ?? null;

  // While LootBunny claims, keep the page current: a captcha may come up, and the screen on it
  // closes once the claim ends.
  useEffect(() => {
    if (claiming === null) return;
    const timer = setInterval(() => load().catch(() => {}), 3000);
    return () => clearInterval(timer);
  }, [claiming, load]);

  useEffect(() => {
    if (remote?.watch && stores && !stores.some((store) => store.id === remote.store && store.claiming)) {
      setRemote(null);
    }
  }, [remote, stores]);

  if (remote?.watch) {
    return (
      <RemoteScreen
        store={remote.store}
        ready
        watchUntil={stores?.find((store) => store.id === remote.store)?.captcha?.until ?? null}
        onDone={() => setRemote(null)}
      />
    );
  }

  if (remote) {
    return (
      <RemoteScreen
        store={remote.store}
        ready={remote.ready}
        onDone={() => {
          setRemote(null);
          setBusy(null);
          load().catch(() => {});
          setWatchUntil(Date.now() + 90_000);
        }}
      />
    );
  }

  return (
    <section>
      <header className="head">
        <div>
          <h1>{t('stores.title')}</h1>
          <p>{t('stores.leadClaim')}</p>
        </div>
      </header>

      {waiting?.captcha && (
        <div className="busy captcha" role="status">
          <span>
            {t('stores.captcha', { store: STORE_NAMES[waiting.id], title: waiting.captcha.title ?? '' })}
            <small>{t('stores.captchaWait', { time: formatTime(waiting.captcha.until, lang) })}</small>
          </span>
          <button
            className="primary"
            onClick={() => setRemote({ store: waiting.id, ready: true, watch: true })}
          >
            {t('stores.watch')}
          </button>
        </div>
      )}
      {claiming && !busy && !waiting && (
        <div className="busy" role="status">
          <span>{t('stores.claiming', { store: STORE_NAMES[claiming] })}</span>
        </div>
      )}
      {busy && (
        <div className="busy" role="status">
          <span>{t('stores.busy', { store: STORE_NAMES[busy] })}</span>
          <button className="outline" onClick={() => void open(busy)}>
            {t('stores.backToScreen')}
          </button>
        </div>
      )}
      {notNow && (
        <div className="busy" role="status">
          <span>{t('stores.logoutBusy')}</span>
        </div>
      )}
      {failed && (
        <div className="alert" role="alert">
          {t('stores.failed')}
        </div>
      )}

      {stores === null ? (
        <p className="note">{t('common.loading')}</p>
      ) : (
        <div className="store-list">
          {stores.map((store) => {
            const name = STORE_NAMES[store.id];
            const isOpen = busy === store.id;
            const line = describe(store, t, lang, now);
            const state = store.captcha ? 'needs_you' : store.state;
            return (
              <article className={`store-row${store.enabled ? '' : ' off'}`} key={store.id}>
                <span className="seal" aria-hidden="true">
                  {name[0]}
                </span>
                <div>
                  <h2>
                    {name} <span className={`badge ${state}`}>{t(`stores.state.${state}`)}</span>
                  </h2>
                  <p>{asking === store.id ? t('stores.logoutAsk', { store: name }) : line.text}</p>
                </div>
                <div className="actions">
                  {asking === store.id ? (
                    <>
                      <button className="primary" onClick={() => void logout(store.id)}>
                        {t('stores.logoutYes')}
                      </button>
                      <button className="secondary" onClick={() => setAsking(null)}>
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : isOpen ? (
                    <button className="primary" onClick={() => void open(store.id)}>
                      {t('stores.openScreen')}
                    </button>
                  ) : store.enabled && store.state === 'ok' ? (
                    <button
                      className="secondary"
                      disabled={busy !== null || claiming !== null}
                      onClick={() => setAsking(store.id)}
                    >
                      {t('stores.logout')}
                    </button>
                  ) : (
                    <button
                      className={store.state === 'needs_you' ? 'primary' : 'secondary'}
                      disabled={busy !== null || claiming !== null}
                      onClick={() => void open(store.id)}
                    >
                      {t(line.check ? 'stores.openScreen' : 'stores.login')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <p className="aside-note">{t('stores.oneAtATime')}</p>
    </section>
  );
}
