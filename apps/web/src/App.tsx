import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  type Burrow as BurrowData,
  type Lang,
  type Settings as SettingsShape,
  api,
  setUnauthenticatedHandler,
} from './api';
import { Layout, type View } from './components/Layout';
import { RoundBox } from './components/RoundBox';
import { I18nContext, initialLang, rememberLang, translator } from './i18n';
import { Burrow } from './screens/Burrow';
import { Empty } from './screens/Empty';
import { Login } from './screens/Login';
import { Settings } from './screens/Settings';
import { Setup } from './screens/Setup';
import { Stores } from './screens/Stores';

type Phase = 'loading' | 'offline' | 'setup' | 'login' | 'panel';

const PATHS: Record<View, string> = {
  burrow: '/',
  stats: '/stats',
  stores: '/stores',
  settings: '/settings',
};

/** The Burrow's data, kept fresh: every few seconds while a round runs, every minute otherwise. */
function useBurrow(active: boolean) {
  const [burrow, setBurrow] = useState<BurrowData | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setBurrow(await api.burrow());
    } catch {
      // Shown as it was; a lost session is handled by the API client.
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    if (!active) return;
    void load();
  }, [active, load]);

  const running = burrow?.running ?? false;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void load(), running ? 3_000 : 60_000);
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
    };
  }, [active, running, load]);

  const checkNow = useCallback(async () => {
    try {
      await api.startRound();
    } catch (failure) {
      // 409: a round is already running, which the refresh below shows.
      if (!(failure instanceof ApiError) || failure.status !== 409) return;
    }
    await load();
  }, [load]);

  return { burrow, now, checkNow, reload: load };
}

function viewFromPath(path: string): View {
  const found = (Object.keys(PATHS) as View[]).find((view) => PATHS[view] === path);
  return found ?? 'burrow';
}

export function App() {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [phase, setPhase] = useState<Phase>('loading');
  const [settings, setSettings] = useState<SettingsShape | null>(null);
  const [view, setViewState] = useState<View>(() => viewFromPath(location.pathname));
  const { burrow, now, checkNow, reload } = useBurrow(phase === 'panel');

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    rememberLang(next);
  }, []);

  const i18n = useMemo(() => ({ lang, t: translator(lang), setLang }), [lang, setLang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const refresh = useCallback(async () => {
    try {
      const state = await api.state();
      if (!state.setup) return setPhase('setup');
      if (!state.authenticated) return setPhase('login');
      const current = await api.settings();
      setSettings(current);
      setLang(current.language);
      setPhase('panel');
    } catch {
      setPhase((previous) => (previous === 'login' || previous === 'setup' ? previous : 'offline'));
    }
  }, [setLang]);

  useEffect(() => {
    setUnauthenticatedHandler(() => {
      setSettings(null);
      setPhase('login');
    });
    void refresh();
    const onPop = () => setViewState(viewFromPath(location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [refresh]);

  const setView = (next: View) => {
    if (next !== view) history.pushState(null, '', PATHS[next]);
    setViewState(next);
    window.scrollTo?.(0, 0);
  };

  const logout = async () => {
    await api.logout().catch(() => {});
    setSettings(null);
    setPhase('login');
  };

  let content;
  if (phase === 'loading') {
    content = null;
  } else if (phase === 'offline') {
    content = (
      <div className="gate">
        <div className="card" role="alert">
          <p style={{ margin: 0 }}>{i18n.t('common.offline')}</p>
          <button className="primary" onClick={() => void refresh()}>
            {i18n.t('common.retry')}
          </button>
        </div>
      </div>
    );
  } else if (phase === 'setup') {
    content = <Setup onDone={() => void refresh()} />;
  } else if (phase === 'login' || settings === null) {
    content = <Login onDone={() => void refresh()} />;
  } else {
    const t = i18n.t;
    content = (
      <Layout
        view={view}
        onView={setView}
        footer={
          burrow && (
            <RoundBox
              burrow={burrow}
              now={now}
              interval={
                burrow.lastRunAt ? Math.max(burrow.nextRunAt - burrow.lastRunAt, 60_000) : 12 * 3_600_000
              }
              onCheck={() => void checkNow()}
            />
          )
        }
      >
        {view === 'burrow' && burrow && (
          <Burrow burrow={burrow} now={now} onStores={() => setView('stores')} />
        )}
        {view === 'stats' && (
          <Empty title={t('empty.statsTitle')} text={t('empty.stats')} onStores={() => setView('stores')} />
        )}
        {view === 'stores' && <Stores />}
        {view === 'settings' && (
          <Settings
            settings={settings}
            onChange={(next) => {
              setSettings(next);
              setLang(next.language);
              void reload();
            }}
            onLogout={() => void logout()}
          />
        )}
      </Layout>
    );
  }

  return <I18nContext.Provider value={i18n}>{content}</I18nContext.Provider>;
}
