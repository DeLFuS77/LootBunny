import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { Brand } from './Bunny';

export type View = 'burrow' | 'stats' | 'stores' | 'settings';

const ICONS: Record<View, ReactNode> = {
  burrow: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  stats: <path d="M5 20V10M12 20V4M19 20v-7" />,
  stores: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M4 10h16" />
    </>
  ),
  settings: (
    <>
      <path d="M5 7h14M5 12h14M5 17h14" />
      <circle cx="9" cy="7" r="2" fill="var(--wall)" />
      <circle cx="15" cy="12" r="2" fill="var(--wall)" />
      <circle cx="8" cy="17" r="2" fill="var(--wall)" />
    </>
  ),
};

const ORDER: View[] = ['burrow', 'stats', 'stores', 'settings'];

export function Layout({
  view,
  onView,
  footer,
  children,
}: {
  view: View;
  onView: (view: View) => void;
  /** What sits at the bottom of the sidebar: the next round. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="shell">
      <aside className="side">
        <Brand />
        <nav aria-label={t('brand.sections')}>
          {ORDER.map((id) => (
            <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => onView(id)}>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {ICONS[id]}
              </svg>
              {t(`nav.${id}`)}
            </button>
          ))}
        </nav>
        {footer}
      </aside>
      <main>{children}</main>
    </div>
  );
}
