import {CalendarClock, ExternalLink, HelpCircle, ListVideo, Play, Plus, Sparkles, Trash2, Trophy, X} from 'lucide-react';
import {useState, type FormEvent, type ReactNode} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {
  useAddTopic,
  useApproveTopic,
  useAutopilot,
  useDeleteTopic,
  useQuizAutopilot,
  useRunNow,
  useRunQuiz,
  useSkipTopic,
  useSuggestTopics,
  useUpdateAutopilot,
  useUpdateQuiz,
  type AutopilotSettings,
  type AutopilotTopic,
  type RunStats,
  type Category,
  type QuizChange,
} from '@/api/autopilot';
import {useMe} from '@/api/hooks';
import {useLeaveSignal} from '@/api/projects';
import {PageHeader} from '@/components/layout/AppShell';
import {Button} from '@/components/ui/Button';
import {Chip} from '@/components/ui/Chip';
import {FullPageSpinner} from '@/components/ui/FullPageSpinner';
import {Input} from '@/components/ui/Input';
import {Notice} from '@/components/ui/Notice';
import {errorText} from '@/features/create/errors';
import {cn} from '@/lib/cn';
import {tabKeys} from '@/lib/tabKeys';

const CATEGORY_LABEL: Record<Category, string> = {football: 'Football', f1: 'Formula 1', cricket: 'Cricket'};
const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];
const TIMES_MAX = 4;
const STATUS_LABEL: Record<AutopilotTopic['status'], string> = {
  queued: 'Queued',
  running: 'Being made',
  awaiting_approval: 'Waiting for you',
  publishing: 'Publishing',
  published: 'Published',
  skipped: 'Skipped',
  failed: 'Failed',
};
const select = 'h-9 rounded-lg border border-line bg-white/[0.04] px-2 text-sm [&>option]:bg-ink-700';
const LEGENDS_AUTO_WARNING =
  'Publish every Reel without your check? Facts about real people are then not reviewed by anyone, and neither are topics the automatic refill adds.';
const QUIZ_AUTO_WARNING =
  'Publish every quiz without your check? A second AI checks each answer, but a wrong one can still get through.';

/** The hour in the viewer's own time zone, for a UTC hour. */
export function localHour(utcHour: number): string {
  const d = new Date();
  d.setUTCHours(utcHour, 0, 0, 0);
  return d.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
}

/** "8:30 AM", "8:30 AM and 4:30 PM", "8:30 AM, 4:30 PM and 10:30 PM". */
export function localHours(utcHours: number[]): string {
  const times = utcHours.map(localHour);
  return times.length > 1 ? `${times.slice(0, -1).join(', ')} and ${times[times.length - 1]}` : (times[0] ?? '');
}

/** A free hour for a new daily time: six hours after the last one, or the next free hour after that. */
export function nextFreeHour(used: number[]): number {
  let hour = ((used[used.length - 1] ?? 11) + 6) % 24;
  while (used.includes(hour)) hour = (hour + 1) % 24;
  return hour;
}

const TABS = [
  {id: 'legends', label: 'Legends', icon: Trophy},
  {id: 'quiz', label: 'Quiz', icon: HelpCircle},
] as const;
type TabId = (typeof TABS)[number]['id'];

/** The daily autopilots (backend docs/AUTOPILOT.md and docs/AUTOPILOT_QUIZ.md), one tab each. */
export function AutopilotPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabId = params.get('tab') === 'quiz' ? 'quiz' : 'legends';
  const choose = (id: TabId) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    setParams(next, {replace: true});
  };
  return (
    <>
      <PageHeader title="Autopilot" />
      <div
        role="tablist"
        aria-label="Autopilots"
        className="-mt-3 mb-5 flex gap-1"
        onKeyDown={tabKeys(
          TABS.map((t) => t.id),
          tab,
          choose,
        )}
      >
        {TABS.map(({id, label, icon: Icon}) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            data-tab={id}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => choose(id)}
            className={cn(
              'flex h-10 items-center gap-2 rounded-xl px-4 text-sm transition',
              tab === id ? 'bg-violet/20 text-white' : 'text-muted hover:bg-white/[0.06] hover:text-white',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'legends' ? <LegendsTab /> : <QuizTab />}
      </div>
    </>
  );
}

/** Reels waiting for Publish or Skip, and why a Publish was refused. */
function WaitingList({waiting}: {waiting: AutopilotTopic[]}) {
  // Kept here because the Reel's card may go with the refusal.
  const [refusal, setRefusal] = useState<{id: string; text: string} | null>(null);
  return (
    <>
      {waiting.length ? (
        <section className="glass p-5" aria-labelledby="waiting-title">
          <h2 id="waiting-title" className="text-lg font-semibold">
            Waiting for you
          </h2>
          <ul className="mt-3 space-y-4">
            {waiting.map((run) => (
              <WaitingRun key={run.id} run={run} onRefused={(text) => setRefusal(text ? {id: run.id, text} : null)} />
            ))}
          </ul>
        </section>
      ) : null}
      {refusal && !waiting.some((w) => w.id === refusal.id) ? (
        <Notice>
          {refusal.text}{' '}
          <button type="button" className="underline" onClick={() => setRefusal(null)}>
            OK
          </button>
        </Notice>
      ) : null}
    </>
  );
}

function LegendsTab() {
  const autopilot = useAutopilot();
  const me = useMe();
  const update = useUpdateAutopilot();
  const run = useRunNow();
  if (autopilot.isPending) return <FullPageSpinner />;
  if (autopilot.isError) {
    return <Notice tone="error">{errorText(autopilot.error, 'The autopilot could not be loaded.')}</Notice>;
  }
  const {settings, queue, runs} = autopilot.data;
  const connected = me.data?.connections?.youtube?.status === 'connected';
  const waiting = runs.filter((r) => r.status === 'awaiting_approval');
  const others = runs.filter((r) => r.status !== 'awaiting_approval');

  return (
    <>
      <p className="mb-6 max-w-2xl text-sm text-muted">
        Reels about sports legends, made from your topic queue and published to your YouTube channel at your daily
        times.
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <WaitingList waiting={waiting} />
          <Queue queue={queue} />
          <Runs runs={others} statsAllowed={connected && settings.statsAllowed !== false} connected={connected} />
        </div>
        <SettingsPanel
          label="Autopilot"
          settings={settings}
          connected={connected}
          save={(change) => update.mutate(change)}
          saving={update.isPending ? update.variables : undefined}
          error={update.isError ? update.error : null}
          monthlyCredits={[150, 210]}
          autoWarning={LEGENDS_AUTO_WARNING}
          unit={['Reel', 'Reels']}
          footer={
            <RunNow
              label="Make the next one now"
              note="Uses credits like any Reel: about 5 to 7 for 30 seconds."
              loading={run.isPending}
              disabled={!queue.length}
              error={run.isError ? run.error : null}
              onRun={() => run.mutate(undefined)}
            />
          }
        >
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-violet-500"
              checked={settings.autoRefill}
              onChange={(e) => update.mutate({autoRefill: e.target.checked})}
            />
            <span>
              Refill the queue automatically
              <span className="block text-xs text-muted">
                {settings.mode === 'auto'
                  ? 'When topics run low, the AI adds a week more. In fully automatic mode nobody checks them first.'
                  : 'When topics run low, the AI adds a week more, so no time is skipped.'}
              </span>
            </span>
          </label>
          <fieldset>
            <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Length</legend>
            <div className="flex flex-wrap gap-1.5">
              {([15, 30, 60] as const).map((s) => (
                <Chip key={s} active={settings.targetSeconds === s} onClick={() => update.mutate({targetSeconds: s})}>
                  {s} s
                </Chip>
              ))}
            </div>
          </fieldset>
          <NarratorField
            key={settings.narrator ?? ''}
            narrator={settings.narrator ?? ''}
            saving={update.isPending && update.variables?.narrator !== undefined}
            onSave={(narrator) => update.mutate({narrator})}
          />
        </SettingsPanel>
      </div>
    </>
  );
}

export const NARRATOR_MAX = 500;

/** I-1: who tells the stories. Every script is written in this voice, so the channel sounds like
 * one person rather than a template. */
function NarratorField({narrator, saving, onSave}: {narrator: string; saving: boolean; onSave: (text: string) => void}) {
  const [draft, setDraft] = useState(narrator);
  const changed = draft.trim() !== narrator;
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Narrator</legend>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) onSave(draft.trim());
        }}
      >
        <textarea
          aria-label="Narrator"
          aria-describedby="narrator-hint"
          className="min-h-24 w-full resize-y rounded-lg border border-line bg-white/[0.04] px-2 py-2 text-sm leading-relaxed"
          value={draft}
          maxLength={NARRATOR_MAX}
          placeholder="Who tells the stories: their personality, a short catchphrase, how they sign off."
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="mt-1.5 flex items-start justify-between gap-2">
          <p id="narrator-hint" className="text-xs text-muted">
            Every script is written in this voice, so your channel sounds like one person. Keep the catchphrase and
            sign-off short: they use the Short’s time. Don’t name or imitate a real person. Facts always come first.{' '}
            <span aria-live="polite">
              {draft.length}/{NARRATOR_MAX}
            </span>
          </p>
          {changed ? (
            <Button type="submit" size="sm" loading={saving}>
              Save
            </Button>
          ) : null}
        </div>
      </form>
    </fieldset>
  );
}

function QuizTab() {
  const quiz = useQuizAutopilot();
  const me = useMe();
  const update = useUpdateQuiz();
  const run = useRunQuiz();
  if (quiz.isPending) return <FullPageSpinner />;
  if (quiz.isError) {
    return <Notice tone="error">{errorText(quiz.error, 'The quiz autopilot could not be loaded.')}</Notice>;
  }
  const {settings, runs} = quiz.data;
  const connected = me.data?.connections?.youtube?.status === 'connected';
  const waiting = runs.filter((r) => r.status === 'awaiting_approval');
  const others = runs.filter((r) => r.status !== 'awaiting_approval');
  const busy = runs.some((r) => r.status === 'running');

  return (
    <>
      <p className="mb-6 max-w-2xl text-sm text-muted">
        A sports quiz Short at your daily times: three questions about legends, each with three options, a five-second
        countdown and then the answer. The AI writes the questions and a second AI checks every answer.
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <WaitingList waiting={waiting} />
          {others.length ? (
            <Runs runs={others} statsAllowed={connected && settings.statsAllowed !== false} connected={connected} />
          ) : (
            <section className="glass p-5">
              <p className="text-sm text-muted">
                No quizzes yet. Turn the quiz autopilot on, or make one now to see what it looks like.
              </p>
            </section>
          )}
        </div>
        <SettingsPanel
          label="Quiz autopilot"
          settings={settings}
          connected={connected}
          save={(change) => update.mutate(change)}
          saving={update.isPending ? update.variables : undefined}
          error={update.isError ? update.error : null}
          monthlyCredits={[270, 270]}
          autoWarning={QUIZ_AUTO_WARNING}
          unit={['quiz', 'quizzes']}
          footer={
            <RunNow
              label="Make a quiz now"
              note={busy ? 'A quiz is being made.' : 'About 9 credits.'}
              loading={run.isPending}
              disabled={busy}
              error={run.isError ? run.error : null}
              onRun={() => run.mutate(undefined)}
            />
          }
        />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- settings

type Change = QuizChange & Partial<Pick<AutopilotSettings, 'autoRefill' | 'targetSeconds'>>;

/** The settings both autopilots share; `children` adds the ones only one of them has. */
function SettingsPanel({
  label,
  settings,
  connected,
  save,
  saving,
  error,
  monthlyCredits,
  autoWarning,
  unit,
  footer,
  children,
}: {
  label: string;
  settings: AutopilotSettings;
  connected: boolean;
  save: (change: Change) => void;
  /** The change being saved, if any. */
  saving: Change | undefined;
  error: unknown;
  /** About how many credits a month one a day uses: from, to. */
  monthlyCredits: [number, number];
  autoWarning: string;
  /** What one run makes: ['Reel', 'Reels'] or ['quiz', 'quizzes']. */
  unit: [string, string];
  footer: ReactNode;
  children?: ReactNode;
}) {
  const hours = settings.runHoursUtc;
  const perDay = hours.length;
  // Each change sends the whole list, so a second one waits for the first to be saved (QAS-008).
  const savingTimes = saving?.runHoursUtc !== undefined;
  const [low, high] = monthlyCredits;
  return (
    <aside className="glass h-fit space-y-5 p-5" aria-label={`${label} settings`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{settings.enabled ? `${label} is on` : `${label} is off`}</h2>
          <p className="text-xs text-muted">
            {settings.enabled
              ? `${perDay === 1 ? `One ${unit[0]}` : `${perDay} ${unit[1]}`} a day, at ${localHours(hours)} your time`
              : 'Nothing is made until you turn it on'}
          </p>
        </div>
        <Button
          variant={settings.enabled ? 'secondary' : 'primary'}
          loading={saving?.enabled !== undefined}
          onClick={() => save({enabled: !settings.enabled})}
        >
          {settings.enabled ? 'Turn off' : 'Turn on'}
        </Button>
      </div>
      {!connected ? (
        <Notice>
          Connect your YouTube channel first, in{' '}
          <Link to="/app/settings?tab=youtube" className="underline">
            Settings
          </Link>
          .
        </Notice>
      ) : null}
      {error ? <Notice tone="error">{errorText(error, 'That wasn’t saved.')}</Notice> : null}

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Publishing</legend>
        <div className="flex flex-wrap gap-1.5">
          <Chip active={settings.mode === 'approve'} onClick={() => save({mode: 'approve'})}>
            I approve each one
          </Chip>
          <Chip
            active={settings.mode === 'auto'}
            onClick={() => settings.mode !== 'auto' && window.confirm(autoWarning) && save({mode: 'auto'})}
          >
            Fully automatic
          </Chip>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          {settings.mode === 'approve'
            ? `Each ${unit[0]} waits here until you press Publish. Best while facts about real people need a check.`
            : `Each ${unit[0]} is published as soon as it is made.`}
        </p>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Daily times</legend>
        <ul className="space-y-1.5">
          {hours.map((hour, i) => (
            <li key={i} className="flex items-center gap-2">
              <select
                className={cn(select, 'flex-1')}
                aria-label={`Daily time ${i + 1}`}
                value={hour}
                disabled={savingTimes}
                onChange={(e) => save({runHoursUtc: hours.map((h) => (h === hour ? Number(e.target.value) : h))})}
              >
                {Array.from({length: 24}, (_, h) => (
                  <option key={h} value={h} disabled={h !== hour && hours.includes(h)}>
                    {localHour(h)} ({String(h).padStart(2, '0')}:00 UTC)
                  </option>
                ))}
              </select>
              {perDay > 1 ? (
                <button
                  type="button"
                  aria-label={`Remove the ${localHour(hour)} time`}
                  disabled={savingTimes}
                  onClick={() => save({runHoursUtc: hours.filter((h) => h !== hour)})}
                  className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {perDay < TIMES_MAX ? (
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 text-sm text-violet-soft hover:underline disabled:opacity-50"
            disabled={savingTimes}
            onClick={() => save({runHoursUtc: [...hours, nextFreeHour(hours)]})}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add a time
          </button>
        ) : null}
        <p className="mt-1.5 text-xs text-muted">
          One {unit[0]} at each time. {perDay === 1 ? 'One a day' : `${perDay} a day`} uses about{' '}
          {low === high ? perDay * low : `${perDay * low} to ${perDay * high}`} credits a month.
        </p>
      </fieldset>

      <MixEditor
        key={CATEGORIES.map((c) => settings.mix[c]).join('-')}
        mix={settings.mix}
        saving={saving?.mix !== undefined}
        onSave={(mix) => save({mix})}
      />

      {children}

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Visibility</legend>
        <div className="flex flex-wrap gap-1.5">
          {(['public', 'unlisted', 'private'] as const).map((v) => (
            <Chip key={v} active={settings.visibility === v} onClick={() => save({visibility: v})} className="capitalize">
              {v}
            </Chip>
          ))}
        </div>
      </fieldset>

      <PlaylistField
        key={settings.playlistTitle}
        settings={settings}
        connected={connected}
        saving={saving?.playlistTitle !== undefined}
        onSave={(playlistTitle) => save({playlistTitle})}
      />

      <div className="border-t border-line pt-4">{footer}</div>
    </aside>
  );
}

/** The playlist each published Short is added to (docs/AUTOPILOT_QUIZ.md). */
function PlaylistField({
  settings,
  connected,
  saving,
  onSave,
}: {
  settings: AutopilotSettings;
  connected: boolean;
  saving: boolean;
  onSave: (title: string) => void;
}) {
  const [draft, setDraft] = useState(settings.playlistTitle);
  const changed = draft.trim() !== settings.playlistTitle;
  return (
    <fieldset>
      <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted">
        <ListVideo className="h-3.5 w-3.5" aria-hidden /> YouTube playlist
      </legend>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) onSave(draft.trim());
        }}
      >
        <input
          aria-label="Playlist name"
          className={cn(select, 'min-w-0 flex-1')}
          value={draft}
          maxLength={60}
          placeholder="No playlist"
          onChange={(e) => setDraft(e.target.value)}
        />
        {changed ? (
          <Button type="submit" size="sm" loading={saving}>
            Save
          </Button>
        ) : null}
      </form>
      <p className="mt-1.5 text-xs text-muted">
        {settings.playlistTitle
          ? 'Each published Short is added to it. It is made on YouTube with the first one.'
          : 'Empty: Shorts are added to no playlist.'}{' '}
        {settings.playlist ? (
          <a href={settings.playlist.url} target="_blank" rel="noreferrer" className="text-violet-soft hover:underline">
            Open the playlist
          </a>
        ) : null}
      </p>
      {connected && !settings.playlistAllowed && settings.playlistTitle ? (
        <Notice className="mt-2">
          To add Shorts to playlists, YouTube needs one more permission.{' '}
          <Link to="/app/settings?tab=youtube" className="underline">
            Reconnect YouTube
          </Link>{' '}
          once: press Change channel there and choose the same channel. Until then Shorts are published without a
          playlist.
        </Notice>
      ) : null}
    </fieldset>
  );
}

function RunNow({
  label,
  note,
  loading,
  disabled,
  error,
  onRun,
}: {
  label: string;
  note: string;
  loading: boolean;
  disabled: boolean;
  error: unknown;
  onRun: () => void;
}) {
  return (
    <>
      <Button variant="secondary" fullWidth loading={loading} disabled={disabled} onClick={onRun}>
        <Play className="h-4 w-4" aria-hidden /> {label}
      </Button>
      <p className="mt-1.5 text-xs text-muted">{note}</p>
      {error ? (
        <Notice tone="error" className="mt-2">
          {errorText(error, 'It couldn’t start.')}
        </Notice>
      ) : null}
    </>
  );
}

/** The three shares, edited together: they are saved only when they add up to 100. */
function MixEditor({mix, saving, onSave}: {mix: Record<Category, number>; saving: boolean; onSave: (mix: Record<Category, number>) => void}) {
  const [draft, setDraft] = useState(mix);
  const total = CATEGORIES.reduce((sum, c) => sum + draft[c], 0);
  const changed = CATEGORIES.some((c) => draft[c] !== mix[c]);
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Sport mix (%)</legend>
      <div className="space-y-1.5">
        {CATEGORIES.map((c) => (
          <label key={c} className="flex items-center justify-between gap-3 text-sm">
            <span>{CATEGORY_LABEL[c]}</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={100}
              className={cn(select, 'w-20 text-right tabular-nums')}
              value={draft[c]}
              onChange={(e) => {
                const value = Math.round(Number(e.target.value));
                setDraft({...draft, [c]: Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0});
              }}
            />
          </label>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <p role="status" className={cn('text-xs', total === 100 ? 'text-muted' : 'text-red-300')}>
          {total === 100 ? 'Adds up to 100.' : `Adds up to ${total}; it must be 100.`}
        </p>
        {changed ? (
          <Button size="sm" loading={saving} disabled={total !== 100} onClick={() => onSave(draft)}>
            Save the mix
          </Button>
        ) : null}
      </div>
      <p className="mt-1.5 text-xs text-muted">
        Roughly the share of your Reels each sport gets, kept over your last 20. A sport at 0 is never made by the schedule.
      </p>
    </fieldset>
  );
}

// ---------------------------------------------------------------- the queue

function Queue({queue}: {queue: AutopilotTopic[]}) {
  const suggest = useSuggestTopics();
  const add = useAddTopic();
  const remove = useDeleteTopic();
  const leaveSignal = useLeaveSignal();
  const [category, setCategory] = useState<Category>('football');
  const [subject, setSubject] = useState('');
  const [angle, setAngle] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !angle.trim()) return;
    add.mutate({category, subject: subject.trim(), angle: angle.trim()}, {onSuccess: () => (setSubject(''), setAngle(''))});
  };

  return (
    <section className="glass p-5" aria-labelledby="queue-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="queue-title" className="text-lg font-semibold">
          Topic queue <span className="text-sm font-normal text-muted">({queue.length})</span>
        </h2>
        <Button variant="secondary" size="sm" loading={suggest.isPending} onClick={() => suggest.mutate(leaveSignal())}>
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Suggest topics
        </Button>
      </div>
      {suggest.isError ? (
        <Notice tone="error" className="mt-3">
          {errorText(suggest.error, 'No topics came back.')}
        </Notice>
      ) : null}
      {suggest.isSuccess ? (
        <p role="status" className="mt-2 text-sm text-emerald-300">
          {suggest.data === 0
            ? 'Nothing new was added: the suggestions are already in your queue, or the queue is full.'
            : `${suggest.data === 1 ? '1 topic added' : `${suggest.data} topics added`}. Remove any you don't want.`}
        </p>
      ) : null}
      {remove.isError ? (
        <Notice tone="error" className="mt-3">
          {errorText(remove.error, 'The topic wasn’t removed.')}
        </Notice>
      ) : null}

      {queue.length ? (
        <ol className="mt-3 divide-y divide-line/60">
          {queue.map((t, i) => (
            <li key={t.id} className="flex items-start gap-3 py-2.5">
              <span className="mt-0.5 w-5 text-right text-xs tabular-nums text-muted">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {t.subject} <span className="text-xs font-normal text-muted">· {CATEGORY_LABEL[t.category]}</span>
                </p>
                <p className="text-[13px] text-muted">{t.angle}</p>
              </div>
              <button
                type="button"
                aria-label={`Remove ${t.subject}`}
                onClick={() => remove.mutate(t.id)}
                className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-white/10 hover:text-white"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-muted">
          The queue is empty. Let the AI suggest a week of legends, or add your own below.
        </p>
      )}

      <form onSubmit={submit} className="mt-4 grid gap-2 border-t border-line pt-4 sm:grid-cols-[auto_1fr]" noValidate>
        <label className="text-sm">
          <span className="mb-1.5 block text-[13px] font-medium text-white/80">Sport</span>
          <select className={cn(select, 'h-11')} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <Input label="Legend" value={subject} maxLength={80} placeholder="Ayrton Senna" onChange={(e) => setSubject(e.target.value)} />
        <Input
          className="sm:col-span-2"
          label="The story and your take, in one line"
          value={angle}
          maxLength={160}
          placeholder="Three World Cups by 29, and nobody will ever match it"
          onChange={(e) => setAngle(e.target.value)}
        />
        <p className="-mt-2 text-xs text-muted sm:col-span-2">Your take becomes the narrator’s opinion in the Short. A year written here goes on the opening card when the script says it too.</p>
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" loading={add.isPending} disabled={!subject.trim() || !angle.trim()}>
            Add to the queue
          </Button>
          {add.isError ? (
            <span role="alert" className="ml-3 text-sm text-red-300">
              {errorText(add.error, 'It wasn’t added.')}
            </span>
          ) : null}
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- runs

function WaitingRun({run, onRefused}: {run: AutopilotTopic; onRefused: (message: string) => void}) {
  const approve = useApproveTopic();
  const skip = useSkipTopic();
  return (
    <li className="grid gap-4 sm:grid-cols-[140px_1fr]">
      <div className="aspect-[9/16] overflow-hidden rounded-xl border border-line bg-black">
        {run.video ? (
          <video src={run.video.url} controls playsInline className="h-full w-full object-contain" aria-label={`Video about ${run.subject}`} />
        ) : null}
      </div>
      <div className="min-w-0">
        <p className="font-medium">{run.title ?? run.subject}</p>
        <p className="text-sm text-muted">
          {run.subject} · {run.angle}
        </p>
        {run.error ? (
          <Notice tone="error" className="mt-2">
            {run.error}
          </Notice>
        ) : null}
        <p className="mt-2 text-xs text-muted">Watch it and check the facts before publishing.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            loading={approve.isPending}
            onClick={() =>
              approve.mutate(run.id, {
                onSuccess: () => onRefused(''),
                onError: (e) => onRefused(errorText(e, 'Publishing couldn’t start.')),
              })
            }
          >
            Publish
          </Button>
          <Button variant="secondary" loading={skip.isPending} onClick={() => skip.mutate(run.id)}>
            Skip
          </Button>
          {run.projectId ? (
            <Link to={`/app/p/${run.projectId}/edit`} className="inline-flex h-10 items-center px-2 text-sm text-violet-soft hover:underline">
              Edit the Reel
            </Link>
          ) : null}
        </div>
        {approve.isError ? (
          <Notice tone="error" className="mt-2">
            {errorText(approve.error, 'Publishing couldn’t start.')}
          </Notice>
        ) : null}
        {skip.isError ? (
          <Notice tone="error" className="mt-2">
            {errorText(skip.error, 'It wasn’t skipped.')}
          </Notice>
        ) : null}
      </div>
    </li>
  );
}

/** "1 view", "2 views", "1,234 views". */
const count = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** A published Short's numbers, in one line (I-7). */
export function RunNumbers({stats, statsAllowed}: {stats: RunStats | null | undefined; statsAllowed: boolean}) {
  if (!stats) return <p className="text-xs text-muted">No numbers yet: they are read from YouTube every 6 hours.</p>;
  const parts: string[] = [];
  if (stats.views !== null) parts.push(count(stats.views, 'view', 'views'));
  if (stats.likes !== null) parts.push(count(stats.likes, 'like', 'likes'));
  if (stats.comments !== null) parts.push(count(stats.comments, 'comment', 'comments'));
  const watched: string[] = [];
  if (stats.engagedPercent !== null) watched.push(`${stats.engagedPercent}% engaged`);
  if (stats.watchedPercent !== null) {
    watched.push(
      `${stats.watchedPercent}% watched on average${stats.watchedSeconds !== null ? ` (${stats.watchedSeconds} s)` : ''}`,
    );
  }
  if (stats.shares) watched.push(count(stats.shares, 'share', 'shares'));
  if (stats.subscribersGained) watched.push(count(stats.subscribersGained, 'new subscriber', 'new subscribers'));
  return (
    <div className="text-xs">
      {parts.length ? <p className="text-white/80">{parts.join(' · ')}</p> : null}
      {watched.length ? (
        <p className="text-emerald-200/90">{watched.join(' · ')}</p>
      ) : statsAllowed ? (
        <p className="text-muted">Watch numbers come 2 to 3 days after posting.</p>
      ) : null}
    </div>
  );
}

function Runs({runs, statsAllowed, connected}: {runs: AutopilotTopic[]; statsAllowed: boolean; connected: boolean}) {
  const remove = useDeleteTopic();
  if (!runs.length) return null;
  const published = runs.some((r) => r.status === 'published');
  return (
    <section className="glass p-5" aria-labelledby="runs-title">
      <h2 id="runs-title" className="flex items-center gap-2 text-lg font-semibold">
        <CalendarClock className="h-4 w-4 text-muted" aria-hidden /> Runs
      </h2>
      {remove.isError ? (
        <Notice tone="error" className="mt-3">
          {errorText(remove.error, 'It wasn’t removed.')}
        </Notice>
      ) : null}
      {connected && published && !statsAllowed ? (
        <Notice className="mt-3">
          To see how much of each Short people watch, YouTube needs one more permission.{' '}
          <Link to="/app/settings?tab=youtube" className="underline">
            Reconnect YouTube
          </Link>{' '}
          once: press Change channel there and choose the same channel. Until then you see views, likes and comments.
        </Notice>
      ) : null}
      {runs.some((r) => r.stats?.watchedPercent != null || r.stats?.engagedPercent != null) ? (
        <p className="mt-2 text-xs text-muted">
          Engaged: the share of views that went past the first moment instead of swiping on. Watched: how much of the
          Short people saw on average.
        </p>
      ) : null}
      <ul className="mt-3 divide-y divide-line/60">
        {runs.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
            <span className="w-20 shrink-0 text-xs text-muted">{r.runOn ?? ''}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{r.title ?? r.subject}</p>
              {r.error ? <p className="text-xs text-red-300">{r.error}</p> : <p className="truncate text-xs text-muted">{r.angle}</p>}
              {r.status === 'published' ? <RunNumbers stats={r.stats} statsAllowed={statsAllowed} /> : null}
            </div>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[11px]',
                r.status === 'published' ? 'bg-ok/20 text-emerald-200' : r.status === 'failed' ? 'bg-bad/20 text-red-200' : 'bg-white/10 text-white/70',
              )}
            >
              {STATUS_LABEL[r.status]}
            </span>
            {r.url ? (
              <a href={r.url} target="_blank" rel="noreferrer" className="text-violet-soft hover:underline" aria-label={`Open ${r.title ?? r.subject} on YouTube`}>
                <ExternalLink className="h-4 w-4" aria-hidden />
              </a>
            ) : r.projectId ? (
              <Link to={`/app/p/${r.projectId}/edit`} className="text-xs text-violet-soft hover:underline">
                Open
              </Link>
            ) : null}
            {r.status === 'running' ? (
              <button
                type="button"
                className="text-xs text-muted hover:text-white hover:underline"
                onClick={() =>
                  window.confirm('Stop this run? The Reel stays in your library as it is.') && remove.mutate(r.id)
                }
              >
                Stop
              </button>
            ) : null}
            {r.status === 'failed' || r.status === 'skipped' ? (
              <button type="button" aria-label={`Remove ${r.subject}${r.runOn ? ` (${r.runOn})` : ''} from the list`} onClick={() => remove.mutate(r.id)} className="text-muted hover:text-white">
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
