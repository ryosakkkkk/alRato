import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AlRatoAiError, WaitForRoute } from '../ai/errors';
import { actionFor, MAX_LEVEL, requestHelp } from '../ai/help';
import { addCard, deleteCapture, editLabels, editText, retryCapture, setPrivate } from '../core/captures';
import { getCloudConsent, openConsentPrompt, subscribeConsent } from '../core/consent';
import { db } from '../core/db';
import type { Capture, NoteKind, StudyAid, WaitReason } from '../core/types';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { Empty, ReceiptLine, Scanner, Thumb, TopBar } from './common';
import { useBlobUrl, useDevice } from './hooks';
import { Icon, type IconName } from './Icon';
import { bareMath, MathText } from './MathText';
import { mainMath } from '../core/morph';
import { go, goBack } from './router';
import { SolutionSteps } from './SolutionSteps';
import { SolvingField } from './SolvingField';
import { AgentTrace } from './Agent';
import { useLocalModel } from './localModelHooks';
import { Sheet } from './Sheet';
import { getHelpMode, getPreference } from '../core/settings';
import { remote } from '../firebase/remoteConfig';

const KINDS: NoteKind[] = ['board', 'formula', 'exercise', 'question', 'other'];

const isConsentWait = (reason: WaitReason | null | undefined): boolean =>
  reason === 'needs_consent' || reason === 'cloud_declined';

function Banner({ tone, icon, title, children }: { tone: string; icon: IconName; title?: string; children?: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role="status">
      <Icon name={icon} size={22} />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

function StatusBanner({ capture }: { capture: Capture }) {
  const { t } = useI18n();
  switch (capture.status) {
    case 'processing':
      return <Banner tone="busy" icon="spark" title={capture.text ? t('detail.processing') : t('detail.reading')} />;
    case 'queued':
      return (
        <Banner tone="wait" icon="clock" title={t('detail.pending')}>
          <p>
            {capture.waitReason
              ? t(`wait.${capture.waitReason}`)
              : capture.errorCode
                ? t(`error.${capture.errorCode}` as MessageKey)
                : t('detail.queued')}
          </p>
          {isConsentWait(capture.waitReason) && (
            <button className="text-link" onClick={openConsentPrompt}>
              {t('wait.review')}
            </button>
          )}
          {capture.waitReason === 'private_needs_device' && (
            <button className="text-link" onClick={() => setPrivate(capture.id, false)}>
              {t('detail.makeShared')}
            </button>
          )}
        </Banner>
      );
    case 'failed':
      return (
        <Banner tone="fail" icon="alert" title={t('detail.failed')}>
          <p>
            {t(`error.${capture.errorCode ?? 'unknown'}` as MessageKey)} {t('detail.failedSafe')}
          </p>
          <button className="btn btn-small btn-retry" onClick={() => retryCapture(capture.id)}>
            {t('common.retry')}
          </button>
        </Banner>
      );
    case 'needs_review':
      return <Banner tone="wait" icon="edit" title={t('detail.needsReview')} />;
    default:
      return null;
  }
}

function TextPanel({ capture }: { capture: Capture }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [comment, setComment] = useState('');

  function start() {
    setDraft(capture.text);
    setComment(capture.comment);
    setEditing(true);
  }

  async function save() {
    await editText(capture.id, draft.trim(), comment.trim());
    setEditing(false);
  }

  if (editing) {
    return (
      <section className="card stack-s">
        <label className="field">
          <span>{t('detail.text')}</span>
          <textarea value={draft} rows={7} autoFocus onChange={(e) => setDraft(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('detail.comment')}</span>
          <input value={comment} maxLength={200} placeholder={t('capture.contextHint')} onChange={(e) => setComment(e.target.value)} />
        </label>
        <div className="row-end">
          <button className="btn btn-ghost" onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary" onClick={save}>
            {t('common.save')}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t('detail.text')}</h2>
        <button className="icon-btn" aria-label={t('detail.editText')} title={t('detail.editText')} onClick={start}>
          <Icon name="edit" size={19} />
        </button>
      </div>
      {capture.text ? (
        <MathText text={capture.text} />
      ) : (
        <>
          <p className="muted">{t('detail.textEmpty')}</p>
          <button className="text-link" onClick={start}>
            {t('detail.typeText')}
          </button>
        </>
      )}
      {capture.comment && <p className="comment">“{capture.comment}”</p>}
    </section>
  );
}

function LabelsSheet({ capture, open, onClose }: { capture: Capture; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState(capture.title);
  const [subject, setSubject] = useState(capture.subject);
  const [topic, setTopic] = useState(capture.topic);
  const [kind, setKind] = useState<NoteKind>(capture.kind);

  async function save() {
    await editLabels(capture.id, { title: title.trim(), subject: subject.trim(), topic: topic.trim(), kind });
    onClose();
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('detail.labels')}>
      <label className="field">
        <span>{t('detail.titleField')}</span>
        <input value={title} maxLength={70} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span>{t('detail.subjectField')}</span>
        <input value={subject} maxLength={50} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label className="field">
        <span>{t('detail.topicField')}</span>
        <input value={topic} maxLength={60} onChange={(e) => setTopic(e.target.value)} />
      </label>
      <label className="field">
        <span>{t('detail.kindField')}</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as NoteKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`kind.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="row-end">
        <button className="btn btn-ghost" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="btn btn-primary" onClick={save}>
          {t('common.save')}
        </button>
      </div>
    </Sheet>
  );
}

function LinkCard({ link }: { link: NonNullable<StudyAid['link']> }) {
  const { t } = useI18n();
  const note = useLiveQuery(() => db.captures.get(link.captureId), [link.captureId]);
  if (!note) return null;
  return (
    <div className="link-card">
      <h3>
        <Icon name="link" size={20} />
        {t('link.title')}
      </h3>
      <button className="link-note" onClick={() => go(`/note/${note.id}`)}>
        <Thumb capture={note} />
        <span>
          <strong>{note.title}</strong>
          <span className="text-link">
            {t('link.open')} <Icon name="open" size={15} />
          </span>
        </span>
      </button>
      <MathText text={link.why} />
    </div>
  );
}

/** The video's title, as in the reference videos: what the exercise is, then its main equation when it is short. */
function videoTitle(capture: Capture): string {
  const lines = capture.text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const math = lines.map((line) => mainMath(line) ?? (bareMath(line) !== line ? line : null)).find((m): m is string => Boolean(m));
  const name = capture.title?.trim() ?? '';
  if (math && math.length <= 60) return name ? `${name}: $${math}$` : `$${math}$`;
  return name;
}

function AidCard({ aid, capture, isLadder, showLink }: { aid: StudyAid; capture: Capture; isLadder: boolean; showLink: boolean }) {
  const { t } = useI18n();
  const isSolution = isLadder && aid.level === MAX_LEVEL;
  return (
    <article className="aid">
      <h3>
        <span className="tile">
          <Icon name="spark" size={16} />
        </span>
        {isLadder ? t(`ladder.${aid.level}` as MessageKey) : t(`action.${aid.action}`)}
      </h3>
      {isSolution ? (
        <SolutionSteps text={aid.body} plot={aid.plot} visual={aid.visual} check={aid.check} repaired={aid.repaired} title={videoTitle(capture)} />
      ) : (
        <MathText text={aid.body} />
      )}
      {showLink && aid.link && <LinkCard link={aid.link} />}
      {isSolution && aid.attempts && <AgentTrace capture={capture} aid={aid} />}
      <ReceiptLine receipt={aid.receipt} />
      {aid.measuredCloudRequests !== undefined && (
        <p className={aid.measuredCloudRequests === 0 ? 'net-proof net-device' : 'net-proof'}>
          <Icon name={aid.measuredCloudRequests === 0 ? 'device' : 'cloud'} size={14} />
          {t(aid.measuredCloudRequests === 0 ? 'net.none' : aid.measuredCloudRequests === 1 ? 'net.one' : 'net.many', { n: aid.measuredCloudRequests })}
        </p>
      )}
    </article>
  );
}

/** Seconds since `since`, updated every second while it is set. */
function useElapsed(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  return since === null ? 0 : Math.max(0, Math.round((now - since) / 1000));
}

/**
 * What follows the solution: the idea to keep and the mistake to avoid, written by the solver for
 * this exact exercise, and what the student's own history on this device says.
 */
function FeedbackCard({ aid }: { aid: StudyAid }) {
  const { t } = useI18n();
  const feedback = aid.feedback;
  // Only the topics the student finds hard; older aids did not keep them apart, so they show none.
  const memory = (aid.memoryHard ?? []).filter(Boolean);
  if (!feedback?.keyIdea && !feedback?.mistake && !aid.plan) return null;
  return (
    <article className="feedback-card" aria-label={t('feedback.title')}>
      <h3>
        <span className="tile">
          <Icon name="book" size={16} />
        </span>
        {t('feedback.title')}
      </h3>
      {aid.plan && (
        <div className="feedback-row feedback-method">
          <Icon name="bolt" size={18} />
          <div>
            <strong>{t('feedback.method')}</strong>
            <MathText text={aid.plan} />
          </div>
        </div>
      )}
      {feedback?.keyIdea && (
        <div className="feedback-row feedback-idea">
          <Icon name="spark" size={18} />
          <div>
            <strong>{t('feedback.keyIdea')}</strong>
            <MathText text={feedback.keyIdea} />
          </div>
        </div>
      )}
      {feedback?.mistake && (
        <div className="feedback-row feedback-mistake">
          <Icon name="alert" size={18} />
          <div>
            <strong>{t('feedback.mistake')}</strong>
            <MathText text={feedback.mistake} />
          </div>
        </div>
      )}
      {memory.length > 0 && (
        <p className="feedback-memory">
          <Icon name="device" size={16} />
          {t('feedback.memory', { topics: memory.join(', ') })}
        </p>
      )}
    </article>
  );
}

function HelpPanel({ capture }: { capture: Capture }) {
  const { t } = useI18n();
  const device = useDevice();
  const local = useLocalModel();
  const [busySince, setBusySince] = useState<number | null>(null);
  const busy = busySince !== null;
  const elapsed = useElapsed(busySince);
  const [error, setError] = useState<string | null>(null);
  const [needsConsent, setNeedsConsent] = useState(false);
  const consent = useSyncExternalStore(subscribeConsent, getCloudConsent);
  const askAgain = useRef<() => void>(() => undefined);
  const autoSolved = useRef(false);
  const aids = useLiveQuery(
    () => db.aids.where('[captureId+revision]').equals([capture.id, capture.revision]).sortBy('level'),
    [capture.id, capture.revision],
  );

  const usable = Boolean(capture.text.trim()) && ['ready', 'needs_review', 'failed'].includes(capture.status);
  const action = actionFor(capture.kind);
  const isLadder = action === 'hint';
  // Solve first (the default): an exercise is solved straight away, and the feedback follows the solution.
  const solveFirst = isLadder && getHelpMode() === 'solve';
  const solution = aids?.find((aid) => aid.level === MAX_LEVEL);

  // The student asked for help, then agreed to the cloud: finish what they asked for.
  useEffect(() => {
    if (needsConsent && consent === 'granted') askAgain.current();
  }, [needsConsent, consent]);

  // A corrected text is a new exercise: it may be solved again, and old messages about it no longer apply.
  useEffect(() => {
    autoSolved.current = false;
    setNeedsConsent(false);
    setError(null);
  }, [capture.revision]);

  // A text the student typed or corrected counts as reviewed, even when the photo was hard to read.
  const readyToSolve =
    capture.status === 'ready' ||
    (capture.status === 'needs_review' && capture.textBy === 'student' && capture.analyzedRevision === capture.revision);

  // As soon as an exercise has been read, solve it: once per visit, never while a solve is running,
  // never for a note that still needs review.
  useEffect(() => {
    if (busy || !aids || !usable || !solveFirst || solution || autoSolved.current || !readyToSolve || !remote().auto_solve) return;
    autoSolved.current = true;
    askAgain.current();
  }, [busy, aids, usable, solveFirst, solution, readyToSolve, capture.revision]);

  if (!aids) return null;
  if (!usable) return null;

  // Hints first: the next level is the lowest one not given yet, and the ladder ends once there is a solution.
  const given = new Set(aids.map((aid) => aid.level));
  const missingLevel = [1, 2, 3, MAX_LEVEL].find((level) => !given.has(level)) ?? null;
  const nextLevel = solveFirst ? MAX_LEVEL : (missingLevel ?? MAX_LEVEL);
  const canAsk = solveFirst ? !solution : isLadder ? !solution && missingLevel !== null : aids.length === 0;
  // In solve-first mode the practice question comes from the solution only.
  const latest = solveFirst ? solution : aids.at(-1);
  // Where the solve will most likely run, so the waiting text promises neither the cloud for a device-only
  // note nor the device when there is no device model.
  const deviceModel = device.text === 'ready' || local.state === 'ready';
  const deviceRoute = capture.isPrivate || (deviceModel && (consent !== 'granted' || !navigator.onLine || getPreference() === 'local'));

  async function ask() {
    if (busySince !== null) return;
    const askedRevision = capture.revision;
    setBusySince(Date.now());
    setError(null);
    setNeedsConsent(false);
    try {
      await requestHelp(capture.id, nextLevel, capture.revision);
    } catch (e) {
      // The text was corrected while the model was thinking: the new text gets its own solve, so say nothing.
      if (e instanceof AlRatoAiError && e.failure === 'stale') {
        const current = await db.captures.get(capture.id);
        if (!current || current.revision !== askedRevision) return;
      }
      if (e instanceof WaitForRoute && isConsentWait(e.reason)) setNeedsConsent(true);
      else if (e instanceof WaitForRoute) setError(t(`wait.${e.reason}`));
      else if (e instanceof AlRatoAiError) setError(t(`error.${e.failure}` as MessageKey));
      else setError(t('error.unknown'));
    } finally {
      setBusySince(null);
    }
  }
  askAgain.current = () => void ask();

  const problem = needsConsent ? t(consent === 'declined' ? 'wait.cloud_declined' : 'wait.needs_consent') : error;

  async function practice() {
    if (!latest?.practice) return;
    const card = await addCard(capture.id, latest.practice.question, latest.practice.answer);
    go(`/practice/${card.id}`);
  }

  const askLabel = solveFirst
    ? t('solve.button')
    : aids.length === 0
      ? t(`action.${action}`)
      : nextLevel === MAX_LEVEL
        ? t('ladder.reveal')
        : t('ladder.next');

  // The model can cite the same note on every hint. Show each connection once, on the newest.
  const newestWithLink = new Map<string, string>();
  for (const aid of aids) if (aid.link) newestWithLink.set(aid.link.captureId, aid.id);
  // Solve first shows the solution, then its feedback; hints asked for earlier stay below, folded away.
  const shown = solveFirst ? (solution ? [solution] : []) : aids;

  return (
    <section className="stack-s" aria-live="polite">
      {isLadder && !solveFirst && aids.length === 0 && <p className="muted center">{t('ladder.intro')}</p>}
      {busy && solveFirst && (
        <SolvingField label={t('solve.solvingNow')} seconds={elapsed} sublabel={t(deviceRoute ? 'solve.solvingSubDevice' : 'solve.solvingSub')} />
      )}
      {shown.map((aid) => (
        <AidCard
          key={aid.id}
          aid={aid}
          capture={capture}
          isLadder={isLadder}
          showLink={Boolean(aid.link) && newestWithLink.get(aid.link!.captureId) === aid.id}
        />
      ))}
      {solveFirst && solution && <FeedbackCard aid={solution} />}
      {solveFirst && aids.some((aid) => aid.level < MAX_LEVEL) && (
        // Hints asked for earlier, in "hints first" mode, stay reachable, folded away.
        <details className="earlier-hints">
          <summary>{t('detail.earlierHints')}</summary>
          {aids
            .filter((aid) => aid.level < MAX_LEVEL)
            .map((aid) => (
              <AidCard key={aid.id} aid={aid} capture={capture} isLadder={isLadder} showLink={false} />
            ))}
        </details>
      )}
      {problem && (
        <p className="form-error" role="alert">
          {problem}{' '}
          {needsConsent && (
            <button className="text-link" onClick={openConsentPrompt}>
              {t('wait.review')}
            </button>
          )}
        </p>
      )}
      {canAsk && !(busy && solveFirst) && (
        <button className={`btn btn-wide ${aids.length === 0 || solveFirst ? 'btn-primary' : 'btn-ghost'}`} onClick={ask} disabled={busy}>
          <Icon name="spark" />
          {busy
            ? (device.text === 'ready' || local.state === 'ready') && !(isLadder && nextLevel >= MAX_LEVEL)
              ? t('detail.thinkingDevice')
              : t('detail.thinking')
            : askLabel}
        </button>
      )}
      {(capture.kind === 'board' || capture.kind === 'other' || capture.kind === 'formula') && aids.length === 0 && (
        // The model may file a problem as a board, or as a formula. One tap fixes it before hints start.
        <button className="text-link center" onClick={() => editLabels(capture.id, { kind: 'exercise' })}>
          {t('detail.asExercise')}
        </button>
      )}
      {latest?.practice && (
        <button className="btn btn-primary btn-wide" onClick={practice}>
          <Icon name="play" />
          {t('practice.button')}
        </button>
      )}
    </section>
  );
}

export function DetailScreen({ id }: { id: string }) {
  const { t } = useI18n();
  const capture = useLiveQuery(async () => (await db.captures.get(id)) ?? null, [id]);
  const photo = useBlobUrl(capture?.image, id);
  const [menu, setMenu] = useState(false);
  const [labels, setLabels] = useState(false);
  const [viewer, setViewer] = useState(false);

  if (capture === undefined) return <div className="skeleton" />;
  if (capture === null) {
    return (
      <div className="stack">
        <TopBar title="" />
        <Empty icon="folder" title={t('detail.notFound')}>
          <button className="btn btn-primary" onClick={() => go('/library')}>
            {t('detail.toLibrary')}
          </button>
        </Empty>
      </div>
    );
  }

  const title = capture.title || t('detail.untitled');

  async function remove() {
    if (!window.confirm(t('detail.deleteConfirm'))) return;
    await deleteCapture(capture!.id);
    goBack('/library');
  }

  return (
    <div className="stack">
      <TopBar
        title={title}
        right={
          <button className="icon-btn" aria-label={t('common.more')} onClick={() => setMenu(true)}>
            <Icon name="more" />
          </button>
        }
      />

      <div className="detail-grid">
        <div className="detail-photo">
          <button className="photo" onClick={() => setViewer(true)}>
            {photo && <img src={photo} alt={t('detail.photoAlt', { title })} />}
            {(capture.status === 'queued' || capture.status === 'processing') && <Scanner />}
          </button>
          <div className="chips">
            {capture.analyzedRevision > 0 && <span className="chip chip-kind">{t(`kind.${capture.kind}`)}</span>}
            {capture.subject && <span className="chip">{capture.subject}</span>}
            {capture.topic && capture.topic !== capture.title && <span className="chip">{capture.topic}</span>}
            {capture.isPrivate && (
              <span className="chip chip-private">
                <Icon name="lock" size={13} /> {t('detail.privateBadge')}
              </span>
            )}
            {capture.isSample && <span className="chip">{t('common.sample')}</span>}
          </div>
        </div>

        <div className="stack">
          <StatusBanner capture={capture} />
          <TextPanel key={capture.revision} capture={capture} />
          {capture.receipts.length > 0 && (
            <div className="receipts">
              {capture.receipts.slice(-2).map((receipt) => (
                <ReceiptLine key={receipt.at} receipt={receipt} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* The solution is the hero: it takes the full width, so on a computer the video puts the steps beside the graph. */}
      <div className="detail-help">
        <HelpPanel capture={capture} />
      </div>

      <Sheet open={menu} onClose={() => setMenu(false)} title={title}>
        <div className="menu">
          <button
            onClick={() => {
              setMenu(false);
              setLabels(true);
            }}
          >
            <Icon name="edit" />
            {t('detail.labels')}
          </button>
          <button
            onClick={async () => {
              await setPrivate(capture.id, !capture.isPrivate);
              setMenu(false);
            }}
          >
            <Icon name={capture.isPrivate ? 'cloud' : 'lock'} />
            {capture.isPrivate ? t('detail.makeShared') : t('detail.makePrivate')}
          </button>
          <button className="danger" onClick={remove}>
            <Icon name="trash" />
            {t('detail.delete')}
          </button>
        </div>
      </Sheet>

      {labels && <LabelsSheet capture={capture} open={labels} onClose={() => setLabels(false)} />}

      <Sheet open={viewer} onClose={() => setViewer(false)} title={title}>
        {photo && <img className="viewer-img" src={photo} alt={t('detail.photoAlt', { title })} />}
        <div className="row-end">
          <button className="btn btn-ghost" onClick={() => setViewer(false)}>
            {t('common.back')}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
