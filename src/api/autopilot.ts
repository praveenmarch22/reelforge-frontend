// The daily autopilot (backend docs/AUTOPILOT.md, API group L).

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
  runHourUtc: number;
  /** Weekday ("0" = Monday) → category. */
  rotation: Record<string, Category>;
  tone: Tone;
  targetSeconds: 15 | 30 | 60 | 90;
  visibility: Visibility;
  lastRunOn: string | null;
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
};

export type AutopilotState = {settings: AutopilotSettings; queue: AutopilotTopic[]; runs: AutopilotTopic[]};

const KEY = ['autopilot'] as const;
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

function useChange<V>(fn: (v: V) => Promise<AutopilotState | void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // A refusal can change things too (a failed start, a Reel sent back to be made again): BUG-095.
    onError: () => void qc.invalidateQueries({queryKey: KEY}),
    onSuccess: (state) => {
      if (state) qc.setQueryData(KEY, state);
      else void qc.invalidateQueries({queryKey: KEY});
      void qc.invalidateQueries({queryKey: ['projects']});
      void qc.invalidateQueries({queryKey: ['credits']});
    },
  });
}

export const useUpdateAutopilot = () =>
  useChange((body: Partial<Omit<AutopilotSettings, 'lastRunOn'>>) =>
    api<AutopilotState>('/autopilot', {method: 'PATCH', body}),
  );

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

/** L3: two weeks of topics from the language model, added to the queue (free). */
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
