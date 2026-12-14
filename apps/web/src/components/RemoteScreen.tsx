import type { StoreId } from '@lootbunny/core';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, notifyUnauthenticated } from '../api';
import { STORE_NAMES, useI18n } from '../i18n';

type Status = 'opening' | 'connecting' | 'connected' | 'lost';

interface Rfb {
  scaleViewport: boolean;
  resizeSession: boolean;
  addEventListener(type: 'connect' | 'disconnect', listener: () => void): void;
  disconnect(): void;
  clipboardPasteFrom(text: string): void;
}

/**
 * The store's browser, seen and driven from the panel. The bytes go through the server's
 * bridge, which needs the panel session; nothing typed here is kept by the panel.
 */
export function RemoteScreen({
  store,
  ready,
  onDone,
  watchUntil,
}: {
  store: StoreId;
  /** False while the server is still starting the browser. */
  ready: boolean;
  onDone: () => void;
  /**
   * Given when the screen shows a claim's captcha rather than the person's own window: until when
   * LootBunny waits (null when not known). Then nothing here closes the browser.
   */
  watchUntil?: number | null;
}) {
  const watching = watchUntil !== undefined;
  const { t } = useI18n();
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const rfb = useRef<Rfb | null>(null);
  const [status, setStatus] = useState<Status>(ready ? 'connecting' : 'opening');
  const [attempt, setAttempt] = useState(0);
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteSent, setPasteSent] = useState(false);

  useEffect(() => {
    if (!ready) return;
    setStatus('connecting');
    let cancelled = false;
    void (async () => {
      const { default: RFB } = (await import('@novnc/novnc')) as unknown as {
        default: new (target: HTMLElement, url: string, options?: object) => Rfb;
      };
      if (cancelled || !canvas.current) return;
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const client = new RFB(canvas.current, `${scheme}://${location.host}/api/remote/ws`, { shared: true });
      client.scaleViewport = true;
      client.resizeSession = false;
      client.addEventListener('connect', () => {
        if (!cancelled) setStatus('connected');
      });
      client.addEventListener('disconnect', () => {
        if (cancelled) return;
        rfb.current = null;
        // The bridge closes when the panel session ends: then the panel goes back to sign-in.
        api
          .state()
          .then((state) => (state.authenticated ? setStatus('lost') : notifyUnauthenticated()))
          .catch(() => setStatus('lost'));
      });
      rfb.current = client;
    })();
    return () => {
      cancelled = true;
      rfb.current?.disconnect();
      rfb.current = null;
    };
  }, [ready, attempt]);

  const done = async () => {
    rfb.current?.disconnect();
    rfb.current = null;
    // A claim's browser is the claim's to close.
    if (!watching) await api.closeRemote().catch(() => {});
    onDone();
  };

  const sendPaste = (event: FormEvent) => {
    event.preventDefault();
    rfb.current?.clipboardPasteFrom(pasteText);
    setPasteText('');
    setPasteSent(true);
  };

  const storeName = STORE_NAMES[store];

  return (
    <section>
      <div className="remote-bar">
        <h1>
          <span className="seal" aria-hidden="true">
            {storeName[0]}
          </span>
          {t(watching ? 'remote.captchaTitle' : 'remote.title', { store: storeName })}
        </h1>
        {status === 'connected' && <span className="badge ok">{t('remote.connected')}</span>}
        {status === 'connecting' && <span className="badge unknown">{t('remote.connecting')}</span>}
        {!watching && (
          <button
            className="secondary"
            aria-expanded={pasting}
            disabled={status !== 'connected'}
            onClick={() => {
              setPasting(!pasting);
              setPasteSent(false);
            }}
          >
            {t('remote.paste')}
          </button>
        )}
        <button className="secondary" onClick={() => void frame.current?.requestFullscreen?.()}>
          {t('remote.fullscreen')}
        </button>
        {watching ? (
          <button className="secondary" onClick={() => void done()}>
            {t('remote.back')}
          </button>
        ) : (
          <button className="primary" onClick={() => void done()}>
            {t('remote.done')}
          </button>
        )}
      </div>

      {pasting && (
        <form className="paste" onSubmit={sendPaste}>
          <label>
            {t('remote.pasteLabel')}
            <textarea
              rows={1}
              autoComplete="off"
              spellCheck={false}
              value={pasteText}
              onChange={(event) => setPasteText(event.target.value)}
            />
          </label>
          <button className="primary" type="submit" disabled={pasteText === ''}>
            {t('remote.pasteSend')}
          </button>
          <button className="secondary" type="button" onClick={() => setPasting(false)}>
            {t('common.cancel')}
          </button>
          {pasteSent && (
            <p className="status" role="status" style={{ flexBasis: '100%', margin: 0 }}>
              {t('remote.pasteSent')}
            </p>
          )}
        </form>
      )}

      <div className="remote-frame" ref={frame}>
        <div className="remote-screen">
          <div
            className="remote-canvas"
            ref={canvas}
            role="application"
            aria-label={t('remote.screenLabel')}
          />
          {(status === 'opening' || status === 'connecting') && (
            <div className="remote-state" role="status">
              <div>
                <strong>{t('remote.opening')}</strong>
                <p>{t('remote.openingHint')}</p>
              </div>
            </div>
          )}
          {status === 'lost' && (
            <div className="remote-state" role="alert">
              <div>
                <strong>{t('remote.lost')}</strong>
                <p>{t('remote.lostHint')}</p>
                <button className="primary" onClick={() => setAttempt((value) => value + 1)}>
                  {t('remote.reconnect')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="remote-foot">
        {watching ? (
          <>
            <span>
              {watchUntil && watchUntil > Date.now()
                ? t('remote.captchaLeft', { n: Math.ceil((watchUntil - Date.now()) / 60_000) })
                : t('remote.captchaFoot')}
            </span>
            <span>{t('remote.captchaClose')}</span>
          </>
        ) : (
          <>
            <span>{t('remote.footerDrive')}</span>
            <span>{t('remote.footerDone')}</span>
          </>
        )}
      </div>
    </section>
  );
}
