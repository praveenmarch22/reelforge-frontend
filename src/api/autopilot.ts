// The daily autopilots (backend docs/AUTOPILOT.md and docs/AUTOPILOT_QUIZ.md, API group L): the
// legends Reels and the sports quiz, each with its own settings and runs.

import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {api} from './client';
import {waitForJob} from './projects';
import type {Job, Tone, Visibility} from './types';

export type Category = 'football' | 'f1' | 'cricket';
export type TopicStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'publishing'
  | 'published'
  | 'skipped'
  | 'failed';

export type AutopilotSettings = {
  enabled: boolean;
  mode: 'approve' | 'auto';
  /** One Reel at each of these UTC hours: 1 to 4 of them, sorted. */
  runHoursUtc: number[];
  /** Each sport's share of the Reels; the three add up to 100. */
  mix: Record<Category, number>;
  /** Ask for new topics by itself when the queue runs low. */
  autoRefill: boolean;
  tone: Tone;
  targetSeconds: 15 | 30 | 60 | 90;
  visibility: Visibility;
  /** The start of the last scheduled time that was handled. */
  lastSlotAt: string | null;
  /** The YouTube playlist each published Short is added to; empty: none. */
  playlistTitle: string;
  /** The playlist made for it, once the first Short is added. */
  playlist: {id: string; url: string} | null;
  /** Whether the YouTube connection may change playlists (older connections must reconnect). */
  playlistAllowed: boolean;
  /** Legends only: the channel's narrator, given to every script (docs/AUTOPILOT_IDENTITY.md, I-1). */
  narrator?: string;
  /** Whether the YouTube connection may read the watch numbers (I-7; older connections must reconnect). */
  statsAllowed?: boolean;
};

/** A published Short's numbers (docs/AUTOPILOT_IDENTITY.md, I-7). The watch numbers are null until
 * YouTube has them (2 to 3 days) or without the Analytics permission. */
export type RunStats = {
  views: number | null;
  likes: number | null;
  comments: number | null;
  engagedPercent: number | null;
  watchedPercent: number | null;
  watchedSeconds: number | null;
  shares: number | null;
  subscribersGained: number | null;
  /** The last day the watch numbers cover. */
  through: string | null;
  refreshedAt: string;
};

export type AutopilotTopic = {
  id: string;
  category: Category;
  subject: string;
  angle: string;
  status: TopicStatus;
  projectId: string | null;
  error: string | null;
  runOn: string | null;
  video: {url: string; downloadUrl: string; durationSeconds: number | null; sizeBytes: number | null} | null;
  url: string | null;
  title: string | null;
  /** Published runs: null until the numbers are first fetched (every 6 hours). */
  stats?: RunStats | null;
};

export type AutopilotState = {settings: AutopilotSettings; queue: AutopilotTopic[]; runs: AutopilotTopic[]};
export type QuizState = {settings: AutopilotSettings; runs: AutopilotTopic[]};
export type SettingsChange = Partial<
  Omit<AutopilotSettings, 'lastSlotAt' | 'playlist' | 'playlistAllowed' | 'statsAllowed'>
>;

const KEY = ['autopilot'] as const;
const QUIZ_KEY = ['autopilot', 'quiz'] as const;
const BUSY: TopicStatus[] = ['running', 'publishing'];

/** L1. Polled every 5 s while a Reel is being made or published. */
export function useAutopilot() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<AutopilotState>('/autopilot'),
    // Every 5 s while a Reel is being made; once a minute otherwise, so the daily run shows up (QAP-020).
    refetchInterval: (q) => (q.state.data?.runs.some((r) => BUSY.includes(r.status)) ? 5000 : 60_000),
  });
}

/** L9. The quiz autopilot, polled like L1. */
export function useQuizAutopilot() {
  return useQuery({
    queryKey: QUIZ_KEY,
    queryFn: () => api<QuizState>('/autopilot/quiz'),
    refetchInterval: (q) => (q.state.data?.runs.some((r) => BUSY.includes(r.status)) ? 5000 : 60_000),
  });
}

/** A change to either autopilot. `key` is the one its answer describes; the other is fetched again
(approve, skip and delete answer with the legends state, whichever kind the run is). */
function useChange<V, S extends AutopilotState | QuizState>(fn: (v: V) => Promise<S | void>, key: readonly string[] = KEY) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // A refusal can change things too (a failed start, a Reel sent back to be made again): BUG-095.
    // KEY is a prefix of QUIZ_KEY, so both are fetched again.
    onError: () => void qc.invalidateQueries({queryKey: KEY}),
    onSuccess: (state) => {
      if (state) {
        qc.setQueryData(key, state);
        void qc.invalidateQueries({queryKey: key === KEY ? QUIZ_KEY : KEY, exact: true});
      } else void qc.invalidateQueries({queryKey: KEY});
      void qc.invalidateQueries({queryKey: ['projects']});
      void qc.invalidateQueries({queryKey: ['credits']});
    },
  });
}

export const useUpdateAutopilot = () =>
  useChange((body: SettingsChange) => api<AutopilotState>('/autopilot', {method: 'PATCH', body}));

/** L10. Only the settings the quiz has: no tone, length or refill. */
export type QuizChange = Pick<SettingsChange, 'enabled' | 'mode' | 'runHoursUtc' | 'mix' | 'visibility' | 'playlistTitle'>;

export const useUpdateQuiz = () =>
  useChange((body: QuizChange) => api<QuizState>('/autopilot/quiz', {method: 'PATCH', body}), QUIZ_KEY);

/** L11. A quiz now. */
export const useRunQuiz = () => useChange(() => api<QuizState>('/autopilot/quiz/run', {method: 'POST'}), QUIZ_KEY);

export const useAddTopic = () =>
  useChange((body: {category: Category; subject: string; angle: string}) =>
    api<AutopilotState>('/autopilot/topics', {method: 'POST', body}),
  );

export const useDeleteTopic = () => useChange((id: string) => api<void>(`/autopilot/topics/${id}`, {method: 'DELETE'}));

export const useApproveTopic = () =>
  useChange((id: string) => api<AutopilotState>(`/autopilot/topics/${id}/approve`, {method: 'POST'}));

export const useSkipTopic = () =>
  useChange((id: string) => api<AutopilotState>(`/autopilot/topics/${id}/skip`, {method: 'POST'}));

export const useRunNow = () => useChange(() => api<AutopilotState>('/autopilot/run', {method: 'POST'}));

/** L3: a week of topics in the sport mix from the language model, added to the queue (free). */
export function useSuggestTopics() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (signal?: AbortSignal) => {
      const {job} = await api<{job: Job}>('/autopilot/topics/suggest', {method: 'POST'});
      const done = await waitForJob(job.id, signal);
      if (done.state !== 'succeeded') throw new Error(done.error?.message ?? 'No topics came back. Please try again.');
      return (done.output as {added: number}).added;
    },
    onSettled: () => void qc.invalidateQueries({queryKey: KEY}),
  });
}
