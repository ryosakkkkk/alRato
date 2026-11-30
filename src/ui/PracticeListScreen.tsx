import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../core/db';
import { useI18n } from '../i18n';
import { Empty } from './common';
import { Icon } from './Icon';
import { MathText } from './MathText';
import { go } from './router';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Spaced practice in one place: what is due today first, then what comes back later. Each card
 * is a short question a hint proposed, and it returns on a 1, 3, 7, 16 or 35 day schedule.
 */
export function PracticeListScreen() {
  const { t, lang } = useI18n();
  const data = useLiveQuery(async () => {
    const [cards, captures] = await Promise.all([db.cards.orderBy('dueAt').toArray(), db.captures.toArray()]);
    const titles = new Map(captures.map((c) => [c.id, c.title]));
    return cards.filter((card) => titles.has(card.captureId)).map((card) => ({ card, title: titles.get(card.captureId) ?? '' }));
  }, []);

  if (!data) return <div className="skeleton" />;

  const now = Date.now();
  const due = data.filter(({ card }) => card.dueAt <= now);
  const later = data.filter(({ card }) => card.dueAt > now);
  const when = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });

  return (
    <div className="stack page-narrow">
      <div>
        <h1 className="page-title">{t('practiceList.title')}</h1>
        <p className="muted">{t('practiceList.intro')}</p>
      </div>

      {data.length === 0 ? (
        <Empty icon="book" title={t('practiceList.empty')}>
          <p className="muted">{t('practiceList.emptyBody')}</p>
          <button className="btn btn-primary" onClick={() => go('/library')}>
            {t('practiceList.toLibrary')}
          </button>
        </Empty>
      ) : (
        <>
          <section className="stats-row" aria-label={t('practiceList.title')}>
            <div className={due.length > 0 ? 'stat-tile hot' : 'stat-tile'}>
              <strong>{due.length}</strong>
              <span>{t('practiceList.dueToday')}</span>
            </div>
            <div className="stat-tile">
              <strong>{later.length}</strong>
              <span>{t('practiceList.upcoming')}</span>
            </div>
            <div className="stat-tile">
              <strong>{data.reduce((sum, { card }) => sum + card.reps, 0)}</strong>
              <span>{t('practiceList.reviews')}</span>
            </div>
          </section>

          {due.length > 0 && (
            <button className="btn btn-primary btn-wide" onClick={() => go(`/practice/${due[0].card.id}`)}>
              <Icon name="play" />
              {t('practiceList.start')}
            </button>
          )}

          {due.length > 0 && (
            <section className="stack-s">
              <h2 className="section-title">{t('practiceList.today')}</h2>
              {due.map(({ card, title }) => (
                <button key={card.id} className="review-row" onClick={() => go(`/practice/${card.id}`)}>
                  <span className="review-icon">
                    <Icon name="book" />
                  </span>
                  <span className="note-row-body">
                    <strong>{title}</strong>
                    <span className="practice-q">
                      <MathText text={card.question} />
                    </span>
                  </span>
                  <Icon name="next" size={20} />
                </button>
              ))}
            </section>
          )}

          {later.length > 0 && (
            <section className="stack-s">
              <h2 className="section-title">{t('practiceList.later')}</h2>
              {later.map(({ card, title }) => (
                <button key={card.id} className="review-row review-later" onClick={() => go(`/practice/${card.id}`)}>
                  <span className="review-icon">
                    <Icon name="clock" />
                  </span>
                  <span className="note-row-body">
                    <strong>{title}</strong>
                    <span className="note-row-meta">
                      <span className="tag">{when.format(Math.max(1, Math.round((card.dueAt - now) / DAY_MS)), 'day')}</span>
                    </span>
                  </span>
                  <Icon name="next" size={20} />
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
