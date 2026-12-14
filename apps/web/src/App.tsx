import { useCallback, useEffect, useMemo, useState } from 'react';
import { type Lang, type Settings as SettingsShape, api, setUnauthenticatedHandler } from './api';
import { Layout, type View } from './components/Layout';
import { I18nContext, initialLang, rememberLang, translator } from './i18n';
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

function viewFromPath(path: string): View {
  const found = (Object.keys(PATHS) as View[]).find((view) => PATHS[view] === path);
  return found ?? 'burrow';
}

export function App() {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [phase, setPhase] = useState<Phase>('loading');
  const [settings, setSettings] = useState<SettingsShape | null>(null);
  const [view, setViewState] = useState<View>(() => viewFromPath(location.pathname));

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
      <Layout view={view} onView={setView}>
        {view === 'burrow' && (
          <Empty title={t('nav.burrow')} text={t('empty.burrow')} onStores={() => setView('stores')} />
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
            }}
            onLogout={() => void logout()}
          />
        )}
      </Layout>
    );
  }

  return <I18nContext.Provider value={i18n}>{content}</I18nContext.Provider>;
}
