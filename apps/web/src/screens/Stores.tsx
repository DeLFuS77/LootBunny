import type { StoreId } from '@lootbunny/core';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, type StoreRow, api } from '../api';
import { RemoteScreen } from '../components/RemoteScreen';
import { STORE_NAMES, useI18n } from '../i18n';

export function Stores() {
  const { t } = useI18n();
  const [stores, setStores] = useState<StoreRow[] | null>(null);
  const [busy, setBusy] = useState<StoreId | null>(null);
  const [failed, setFailed] = useState(false);
  const [remote, setRemote] = useState<{ store: StoreId; ready: boolean } | null>(null);

  const load = useCallback(async () => {
    const list = await api.stores();
    setStores(list);
    setBusy(list.find((store) => store.browserOpen)?.id ?? null);
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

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

  if (remote) {
    return (
      <RemoteScreen
        store={remote.store}
        ready={remote.ready}
        onDone={() => {
          setRemote(null);
          setBusy(null);
          load().catch(() => {});
        }}
      />
    );
  }

  return (
    <section>
      <header className="head">
        <div>
          <h1>{t('stores.title')}</h1>
          <p>{t('stores.lead')}</p>
        </div>
      </header>

      {busy && (
        <div className="busy" role="status">
          <span>{t('stores.busy', { store: STORE_NAMES[busy] })}</span>
          <button className="outline" onClick={() => void open(busy)}>
            {t('stores.backToScreen')}
          </button>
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
            return (
              <article className={`store-row${store.enabled ? '' : ' off'}`} key={store.id}>
                <span className="seal" aria-hidden="true">
                  {name[0]}
                </span>
                <div>
                  <h2>
                    {name} <span className={`badge ${store.state}`}>{t(`stores.state.${store.state}`)}</span>
                  </h2>
                  <p>{store.enabled ? t(`stores.desc.${store.state}`) : t('stores.desc.disabled')}</p>
                </div>
                <div className="actions">
                  {isOpen ? (
                    <button className="primary" onClick={() => void open(store.id)}>
                      {t('stores.openScreen')}
                    </button>
                  ) : (
                    <button
                      className={store.state === 'needs_you' ? 'primary' : 'secondary'}
                      disabled={busy !== null}
                      onClick={() => void open(store.id)}
                    >
                      {t('stores.login')}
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
