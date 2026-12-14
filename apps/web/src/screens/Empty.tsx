import { Bunny } from '../components/Bunny';
import { useI18n } from '../i18n';

export function Empty({ title, text, onStores }: { title: string; text: string; onStores: () => void }) {
  const { t } = useI18n();
  return (
    <section>
      <header className="head">
        <div>
          <h1>{title}</h1>
        </div>
      </header>
      <div className="empty">
        <Bunny />
        <strong>{t('empty.title')}</strong>
        <p>{text}</p>
        <button className="secondary" style={{ marginTop: 10 }} onClick={onStores}>
          {t('empty.cta')}
        </button>
      </div>
    </section>
  );
}
