import {CalendarClock, ExternalLink, Play, Sparkles, Trash2} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {
  useAddTopic,
  useApproveTopic,
  useAutopilot,
  useDeleteTopic,
  useRunNow,
  useSkipTopic,
  useSuggestTopics,
  useUpdateAutopilot,
  type AutopilotSettings,
  type AutopilotTopic,
  type Category,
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

const CATEGORY_LABEL: Record<Category, string> = {football: 'Football', f1: 'Formula 1', cricket: 'Cricket'};
const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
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

/** The hour in the viewer's own time zone, for a UTC hour. */
export function localHour(utcHour: number): string {
  const d = new Date();
  d.setUTCHours(utcHour, 0, 0, 0);
  return d.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
}

/** The daily autopilot (backend docs/AUTOPILOT.md): settings, the topic queue and the runs. */
export function AutopilotPage() {
  const autopilot = useAutopilot();
  const me = useMe();
  // Why a Publish was refused, kept here because the Reel's card may go with the refusal.
  const [refusal, setRefusal] = useState<{id: string; text: string} | null>(null);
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
      <PageHeader title="Autopilot" />
      <p className="-mt-5 mb-6 max-w-2xl text-sm text-muted">
        One Reel a day about a sports legend, made from your topic queue and published to your YouTube channel.
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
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
          <Queue queue={queue} />
          <Runs runs={others} />
        </div>
        <SettingsPanel settings={settings} connected={connected} queueEmpty={!queue.length} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- settings

function SettingsPanel({settings, connected, queueEmpty}: {settings: AutopilotSettings; connected: boolean; queueEmpty: boolean}) {
  const update = useUpdateAutopilot();
  const run = useRunNow();
  return (
    <aside className="glass h-fit space-y-5 p-5" aria-label="Autopilot settings">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{settings.enabled ? 'Autopilot is on' : 'Autopilot is off'}</h2>
          <p className="text-xs text-muted">
            {settings.enabled
              ? `Next Reel daily at ${localHour(settings.runHourUtc)} your time`
              : 'Nothing is made until you turn it on'}
          </p>
        </div>
        <Button
          variant={settings.enabled ? 'secondary' : 'primary'}
          loading={update.isPending && update.variables?.enabled !== undefined}
          onClick={() => update.mutate({enabled: !settings.enabled})}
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
      {update.isError ? <Notice tone="error">{errorText(update.error, 'That wasn’t saved.')}</Notice> : null}

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Publishing</legend>
        <div className="flex flex-wrap gap-1.5">
          <Chip active={settings.mode === 'approve'} onClick={() => update.mutate({mode: 'approve'})}>
            I approve each one
          </Chip>
          <Chip
            active={settings.mode === 'auto'}
            onClick={() =>
              settings.mode !== 'auto' &&
              window.confirm('Publish every Reel without your check? Facts about real people are then not reviewed by anyone.') &&
              update.mutate({mode: 'auto'})
            }
          >
            Fully automatic
          </Chip>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          {settings.mode === 'approve'
            ? 'Each Reel waits here until you press Publish. Best while facts about real people need a check.'
            : 'Each Reel is published as soon as it is made.'}
        </p>
      </fieldset>

      <label className="block text-sm">
        <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted">Daily time</span>
        <select
          className={select}
          value={settings.runHourUtc}
          onChange={(e) => update.mutate({runHourUtc: Number(e.target.value)})}
        >
          {Array.from({length: 24}, (_, h) => (
            <option key={h} value={h}>
              {localHour(h)} ({String(h).padStart(2, '0')}:00 UTC)
            </option>
          ))}
        </select>
      </label>

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Week (days in UTC)</legend>
        <div className="space-y-1.5">
          {DAYS.map((day, i) => (
            <label key={day} className="flex items-center justify-between gap-3 text-sm">
              <span className="w-10 text-muted">{day}</span>
              <select
                className={cn(select, 'flex-1')}
                aria-label={`${day}: sport`}
                value={settings.rotation[String(i)]}
                onChange={(e) => update.mutate({rotation: {[String(i)]: e.target.value as Category}})}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted">Length and visibility</legend>
        <div className="flex flex-wrap gap-1.5">
          {([15, 30, 60] as const).map((s) => (
            <Chip key={s} active={settings.targetSeconds === s} onClick={() => update.mutate({targetSeconds: s})}>
              {s} s
            </Chip>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(['public', 'unlisted', 'private'] as const).map((v) => (
            <Chip key={v} active={settings.visibility === v} onClick={() => update.mutate({visibility: v})} className="capitalize">
              {v}
            </Chip>
          ))}
        </div>
      </fieldset>

      <div className="border-t border-line pt-4">
        <Button variant="secondary" fullWidth loading={run.isPending} disabled={queueEmpty} onClick={() => run.mutate(undefined)}>
          <Play className="h-4 w-4" aria-hidden /> Make the next one now
        </Button>
        <p className="mt-1.5 text-xs text-muted">Uses credits like any Reel: about 5 to 7 for 30 seconds.</p>
        {run.isError ? (
          <Notice tone="error" className="mt-2">
            {errorText(run.error, 'It couldn’t start.')}
          </Notice>
        ) : null}
      </div>
    </aside>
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
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Suggest two weeks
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
          The queue is empty. Let the AI suggest two weeks of legends, or add your own below.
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
          label="The story, in one line"
          value={angle}
          maxLength={160}
          placeholder="The opening lap at Donington in 1993"
          onChange={(e) => setAngle(e.target.value)}
        />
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

function Runs({runs}: {runs: AutopilotTopic[]}) {
  const remove = useDeleteTopic();
  if (!runs.length) return null;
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
      <ul className="mt-3 divide-y divide-line/60">
        {runs.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
            <span className="w-20 shrink-0 text-xs text-muted">{r.runOn ?? ''}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{r.title ?? r.subject}</p>
              {r.error ? <p className="text-xs text-red-300">{r.error}</p> : <p className="truncate text-xs text-muted">{r.angle}</p>}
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
              <button type="button" aria-label={`Remove ${r.subject} from the list`} onClick={() => remove.mutate(r.id)} className="text-muted hover:text-white">
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
