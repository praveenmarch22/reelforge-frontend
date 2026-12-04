import {act, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {AutopilotSettings, AutopilotState, AutopilotTopic, QuizState} from '@/api/autopilot';
import {apiError, installFakeApi, user, withBasics, type FakeApi} from '@/test/fakeApi';
import {CHANNEL, openAt, polyfillDialog, visited} from '@/test/f7';
import {AutopilotPage} from './AutopilotPage';

// The Quiz tab of the Autopilot page (backend docs/AUTOPILOT_QUIZ.md, L9-L11, with L5-L7 on quiz
// runs): keyboard use of the tabs, and what the creator sees when the quiz endpoints refuse or fail.
// The backend is the fake `fetch` from src/test/fakeApi.ts.

let api: FakeApi;
let legends: AutopilotState;
let quiz: QuizState;
let confirm: ReturnType<typeof vi.fn>;

const LEGENDS_SETTINGS: AutopilotSettings = {
  enabled: false,
  mode: 'approve',
  runHoursUtc: [17],
  mix: {football: 75, f1: 10, cricket: 15},
  autoRefill: true,
  tone: 'storytelling',
  targetSeconds: 30,
  visibility: 'public',
  lastSlotAt: null,
  playlistTitle: 'Sports Legends',
  playlist: null,
  playlistAllowed: true,
};
const QUIZ_SETTINGS: AutopilotSettings = {
  ...LEGENDS_SETTINGS,
  runHoursUtc: [14],
  mix: {football: 100, f1: 0, cricket: 0},
  autoRefill: false,
  targetSeconds: 60,
  playlistTitle: 'Sports Quiz',
};

function quizRun(n: number, status: AutopilotTopic['status'], over: Partial<AutopilotTopic> = {}): AutopilotTopic {
  return {
    id: `q${n}`,
    category: 'football',
    subject: 'Football quiz',
    angle: `Which football legend set record number ${n}?`,
    status,
    projectId: `p${n}`,
    error: null,
    runOn: `2026-12-0${n}`,
    video: null,
    url: null,
    title: null,
    ...over,
  };
}

const waitingQuiz = (n = 3) =>
  quizRun(n, 'awaiting_approval', {
    title: 'Football legends quiz: can you get all 3?',
    video: {url: `/media/r${n}.mp4`, downloadUrl: '', durationSeconds: 62, sizeBytes: 1000},
  });

function setup(over: {quiz?: Partial<AutopilotSettings>; runs?: AutopilotTopic[]; connected?: boolean} = {}) {
  api = installFakeApi();
  withBasics(api, {me: user({connections: {youtube: over.connected === false ? null : CHANNEL, instagram: null}})});
  legends = {settings: LEGENDS_SETTINGS, queue: [], runs: []};
  quiz = {settings: {...QUIZ_SETTINGS, ...over.quiz}, runs: over.runs ?? []};
  api.on('GET /autopilot', () => ({body: legends}));
  api.on('GET /autopilot/quiz', () => ({body: quiz}));
  api.on('PATCH /autopilot/quiz', (req) => {
    quiz = {...quiz, settings: {...quiz.settings, ...req.body}};
    return {body: quiz};
  });
}

const openQuiz = () => openAt('/app/autopilot?tab=quiz', [{path: '/app/autopilot', element: <AutopilotPage />}]);
const openLegends = () => openAt('/app/autopilot', [{path: '/app/autopilot', element: <AutopilotPage />}]);
const quizLoaded = () => screen.findByRole('complementary', {name: 'Quiz autopilot settings'});
const quizPanel = () => screen.getByRole('complementary', {name: 'Quiz autopilot settings'});
const legendsLoaded = () => screen.findByRole('complementary', {name: 'Autopilot settings'});
const tab = (name: 'Legends' | 'Quiz') => screen.getByRole('tab', {name});
const runsSection = () => screen.getByRole('region', {name: 'Runs'});
const waitingSection = () => screen.getByRole('region', {name: 'Waiting for you'});
const makeQuiz = () => within(quizPanel()).getByRole('button', {name: /Make a quiz now/});

beforeEach(() => {
  polyfillDialog();
  confirm = vi.fn(() => true);
  vi.stubGlobal('confirm', confirm);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- the tabs from the keyboard

describe('autopilot tabs: the keyboard', () => {
  it('the tab list is one Tab stop: only the chosen tab can be reached with Tab', async () => {
    setup();
    openLegends();
    await legendsLoaded();
    expect(tab('Legends')).toHaveAttribute('tabindex', '0');
    expect(tab('Quiz')).toHaveAttribute('tabindex', '-1');

    // Tab through the page header until focus reaches the tab list: it lands on the chosen tab.
    const tablist = screen.getByRole('tablist', {name: 'Autopilots'});
    for (let i = 0; i < 10 && !tablist.contains(document.activeElement); i++) await userEvent.tab();
    expect(tab('Legends')).toHaveFocus();
    await userEvent.tab();
    // Tab leaves the tab list (into the Legends tab's content), never onto the Quiz tab.
    expect(tab('Quiz')).not.toHaveFocus();
    expect(tab('Legends')).not.toHaveFocus();
  });

  it('Arrow Right chooses and focuses the Quiz tab, shows its panel and keeps it in the address', async () => {
    setup();
    openLegends();
    await legendsLoaded();
    tab('Legends').focus();

    await userEvent.keyboard('{ArrowRight}');

    expect(tab('Quiz')).toHaveFocus();
    expect(tab('Quiz')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Legends')).toHaveAttribute('aria-selected', 'false');
    expect(tab('Quiz')).toHaveAttribute('tabindex', '0');
    expect(tab('Legends')).toHaveAttribute('tabindex', '-1');
    await quizLoaded();
    expect(screen.getByRole('tabpanel', {name: 'Quiz'})).toContainElement(quizPanel());
    expect(screen.queryByRole('complementary', {name: 'Autopilot settings'})).not.toBeInTheDocument();
    expect(visited[visited.length - 1]).toMatch(/[?&]tab=quiz\b/);
  });

  it('the arrows wrap round both ways, and Home and End go to the first and last tab', async () => {
    setup();
    openLegends();
    await legendsLoaded();
    tab('Legends').focus();

    await userEvent.keyboard('{ArrowLeft}'); // from the first: wraps to the last
    expect(tab('Quiz')).toHaveFocus();
    expect(tab('Quiz')).toHaveAttribute('aria-selected', 'true');

    await userEvent.keyboard('{ArrowRight}'); // from the last: wraps to the first
    expect(tab('Legends')).toHaveFocus();
    expect(tab('Legends')).toHaveAttribute('aria-selected', 'true');

    await userEvent.keyboard('{End}');
    expect(tab('Quiz')).toHaveFocus();
    expect(tab('Quiz')).toHaveAttribute('aria-selected', 'true');

    await userEvent.keyboard('{Home}');
    expect(tab('Legends')).toHaveFocus();
    expect(tab('Legends')).toHaveAttribute('aria-selected', 'true');
    expect(await legendsLoaded()).toBeInTheDocument();
  });

  it('Arrow Down and Up move between tabs too; other keys do nothing', async () => {
    setup();
    openQuiz();
    await quizLoaded();
    tab('Quiz').focus();

    await userEvent.keyboard('{ArrowUp}');
    expect(tab('Legends')).toHaveFocus();
    expect(tab('Legends')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(tab('Quiz')).toHaveFocus();

    await userEvent.keyboard('a{PageDown}');
    expect(tab('Quiz')).toHaveFocus();
    expect(tab('Quiz')).toHaveAttribute('aria-selected', 'true');
  });

  it('Enter or Space on a focused tab chooses it', async () => {
    setup();
    openLegends();
    await legendsLoaded();
    tab('Quiz').focus();
    await userEvent.keyboard('{Enter}');
    expect(tab('Quiz')).toHaveAttribute('aria-selected', 'true');
    await quizLoaded();

    tab('Legends').focus();
    await userEvent.keyboard(' ');
    expect(tab('Legends')).toHaveAttribute('aria-selected', 'true');
    await legendsLoaded();
  });

  it('an unknown ?tab= opens on Legends', async () => {
    setup();
    openAt('/app/autopilot?tab=nonsense', [{path: '/app/autopilot', element: <AutopilotPage />}]);
    await legendsLoaded();
    expect(tab('Legends')).toHaveAttribute('aria-selected', 'true');
    expect(api.calls('GET /autopilot/quiz')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- the quiz tab's error states

describe('quiz tab: when things go wrong', () => {
  it('the quiz autopilot can’t be loaded: says why, shows no settings, and Legends still works', async () => {
    setup();
    api.on('GET /autopilot/quiz', () => apiError(500, 'internal_error', 'Something went wrong on our side. Please try again.'));
    openQuiz();

    expect(await screen.findByText('Something went wrong on our side. Please try again.')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', {name: 'Quiz autopilot settings'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Make a quiz now/})).not.toBeInTheDocument();

    await userEvent.click(tab('Legends'));
    expect(await legendsLoaded()).toBeInTheDocument();
  });

  it('the server can’t be reached: a plain message, not a blank tab', async () => {
    setup();
    api.on('GET /autopilot/quiz', () => {
      throw new TypeError('Failed to fetch');
    });
    openQuiz();
    expect(await screen.findByText(/Can.t reach ReelForge/)).toBeInTheDocument();
  });

  it('Turn on without a channel (409 not_connected): the reason shows and the quiz stays off', async () => {
    setup({connected: false});
    api.on('PATCH /autopilot/quiz', () => apiError(409, 'not_connected', 'Connect your YouTube channel before turning the autopilot on.'));
    openQuiz();
    await quizLoaded();
    expect(within(quizPanel()).getByText(/Connect your YouTube channel first/)).toBeInTheDocument();

    await userEvent.click(within(quizPanel()).getByRole('button', {name: 'Turn on'}));

    expect(await within(quizPanel()).findByText('Connect your YouTube channel before turning the autopilot on.')).toBeInTheDocument();
    expect(within(quizPanel()).getByRole('heading', {name: 'Quiz autopilot is off'})).toBeInTheDocument();
    expect(api.calls('PATCH /autopilot')).toHaveLength(0);
  });

  it('a playlist name the server refuses shows that field’s message and keeps the saved name', async () => {
    setup();
    api.on('PATCH /autopilot/quiz', () =>
      apiError(400, 'validation_error', 'Check the highlighted fields.', {fields: {playlistTitle: 'Remove line breaks and other special characters'}}),
    );
    openQuiz();
    await quizLoaded();
    const name = within(quizPanel()).getByLabelText('Playlist name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Quiz Night');
    await userEvent.click(within(quizPanel()).getByRole('button', {name: 'Save'}));

    expect(await within(quizPanel()).findByText('Remove line breaks and other special characters')).toBeInTheDocument();
    expect(api.calls('PATCH /autopilot/quiz').map((r) => r.body)).toEqual([{playlistTitle: 'Quiz Night'}]);
    expect(quiz.settings.playlistTitle).toBe('Sports Quiz');
  });

  it('Make a quiz now refused for credits: the reason shows and the failed run appears without waiting for a poll', async () => {
    setup({runs: [quizRun(1, 'published', {url: 'https://youtube.com/shorts/a1', title: 'Football legends quiz: can you get all 3?'})]});
    api.on('POST /autopilot/quiz/run', () => {
      quiz = {...quiz, runs: [quizRun(2, 'failed', {projectId: null, error: 'This needs 1 credits; you have 0.'}), ...quiz.runs]};
      return apiError(409, 'not_started', 'This needs 1 credits; you have 0.');
    });
    openQuiz();
    await quizLoaded();

    await userEvent.click(makeQuiz());

    expect(await within(quizPanel()).findByText('This needs 1 credits; you have 0.')).toBeInTheDocument();
    const runs = await screen.findByRole('region', {name: 'Runs'});
    await waitFor(() => expect(within(runs).getByText('Failed')).toBeInTheDocument());
    expect(within(runs).getAllByText('This needs 1 credits; you have 0.')).toHaveLength(1);
    expect(makeQuiz()).toBeEnabled(); // nothing is being made: it can be tried again
    expect(api.calls('POST /autopilot/quiz/run')).toHaveLength(1);
  });

  it('Make a quiz now while one is being made elsewhere (409): says so and shows the running quiz', async () => {
    setup();
    api.on('POST /autopilot/quiz/run', () => {
      quiz = {...quiz, runs: [quizRun(4, 'running')]};
      return apiError(409, 'not_started', 'A quiz is already being made, or no sport has a share.');
    });
    openQuiz();
    await quizLoaded();
    await userEvent.click(makeQuiz());

    expect(await within(quizPanel()).findByText('A quiz is already being made, or no sport has a share.')).toBeInTheDocument();
    await waitFor(() => expect(makeQuiz()).toBeDisabled());
    expect(within(runsSection()).getByText('Being made')).toBeInTheDocument();
  });

  it('a failed quiz says why in the runs list', async () => {
    setup({runs: [quizRun(2, 'failed', {error: 'Not enough quiz questions could be checked. The next run asks again.'})]});
    openQuiz();
    await quizLoaded();
    expect(within(runsSection()).getByText('Not enough quiz questions could be checked. The next run asks again.')).toBeInTheDocument();
    expect(within(runsSection()).getByText('Failed')).toBeInTheDocument();
    expect(screen.queryByText(/No quizzes yet/)).not.toBeInTheDocument();
  });

  it('a published quiz not added to the playlist says why, and links to the Short', async () => {
    setup({
      runs: [
        quizRun(1, 'published', {
          url: 'https://youtube.com/shorts/a1',
          title: 'Football legends quiz: can you get all 3?',
          error: 'Not added to the playlist: reconnect YouTube to allow playlists.',
        }),
      ],
    });
    openQuiz();
    await quizLoaded();
    expect(within(runsSection()).getByText('Not added to the playlist: reconnect YouTube to allow playlists.')).toBeInTheDocument();
    expect(within(runsSection()).getByText('Published')).toBeInTheDocument();
    expect(within(runsSection()).getByRole('link', {name: /Open Football legends quiz: can you get all 3\? on YouTube/})).toHaveAttribute(
      'href',
      'https://youtube.com/shorts/a1',
    );
  });

  it('Publish refused (409 reconnect_required) on a waiting quiz: the reason shows and it still waits', async () => {
    setup({runs: [waitingQuiz()]});
    api.on('POST /autopilot/topics/:id/approve', () =>
      apiError(409, 'reconnect_required', 'Your YouTube connection has expired. Connect YouTube again, then try again.'),
    );
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(waitingSection()).getByRole('button', {name: 'Publish'}));

    expect(await within(waitingSection()).findByText('Your YouTube connection has expired. Connect YouTube again, then try again.')).toBeInTheDocument();
    expect(within(waitingSection()).getByText('Football legends quiz: can you get all 3?')).toBeInTheDocument();
    expect(api.calls('POST /autopilot/topics/:id/approve').map((r) => r.path)).toEqual(['/autopilot/topics/q3/approve']);
  });
});

// ---------------------------------------------------------------- L5 and L7 on quiz runs (QAQ-010, frontend)

describe('quiz tab: Skip, Stop and Remove', () => {
  function withDeleting() {
    api.on('DELETE /autopilot/topics/:id', (_req, {id}) => {
      quiz = {...quiz, runs: quiz.runs.filter((r) => r.id !== id)};
      return {status: 204};
    });
  }

  it('Skip on a waiting quiz: the quiz list is read again and shows it skipped', async () => {
    setup({runs: [waitingQuiz()]});
    api.on('POST /autopilot/topics/:id/skip', () => {
      quiz = {...quiz, runs: quiz.runs.map((r) => ({...r, status: 'skipped' as const, video: null}))};
      return {body: legends}; // L7 answers with the legends state, whichever kind the run is
    });
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(waitingSection()).getByRole('button', {name: 'Skip'}));

    await waitFor(() => expect(screen.queryByRole('region', {name: 'Waiting for you'})).not.toBeInTheDocument());
    expect(await within(await screen.findByRole('region', {name: 'Runs'})).findByText('Skipped')).toBeInTheDocument();
    expect(api.calls('POST /autopilot/topics/:id/skip').map((r) => r.path)).toEqual(['/autopilot/topics/q3/skip']);
    expect(api.calls('POST /autopilot/topics/:id/approve')).toHaveLength(0);
  });

  it('a Skip that fails says so and the quiz still waits', async () => {
    setup({runs: [waitingQuiz()]});
    api.on('POST /autopilot/topics/:id/skip', () => apiError(409, 'not_waiting', 'This Reel isn’t waiting to be published.'));
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(waitingSection()).getByRole('button', {name: 'Skip'}));

    expect(await within(waitingSection()).findByText('This Reel isn’t waiting to be published.')).toBeInTheDocument();
    expect(within(waitingSection()).getByRole('button', {name: 'Publish'})).toBeInTheDocument();
  });

  it('Stop on a quiz being made asks first, then removes it and Make a quiz now is free again', async () => {
    setup({runs: [quizRun(4, 'running')]});
    withDeleting();
    openQuiz();
    await quizLoaded();
    expect(makeQuiz()).toBeDisabled();

    await userEvent.click(within(runsSection()).getByRole('button', {name: 'Stop'}));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/Stop this run\?/);
    await waitFor(() => expect(screen.queryByRole('region', {name: 'Runs'})).not.toBeInTheDocument());
    expect(screen.getByText(/No quizzes yet/)).toBeInTheDocument();
    expect(makeQuiz()).toBeEnabled();
    expect(api.calls('DELETE /autopilot/topics/:id').map((r) => r.path)).toEqual(['/autopilot/topics/q4']);
  });

  it('declining the Stop question stops nothing', async () => {
    setup({runs: [quizRun(4, 'running')]});
    withDeleting();
    confirm.mockReturnValue(false);
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(runsSection()).getByRole('button', {name: 'Stop'}));
    expect(api.calls('DELETE /autopilot/topics/:id')).toHaveLength(0);
    expect(within(runsSection()).getByText('Being made')).toBeInTheDocument();
  });

  it('a failed quiz can be removed from the list without a question', async () => {
    setup({runs: [quizRun(2, 'failed', {error: 'Not enough quiz questions could be checked.'})]});
    withDeleting();
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(runsSection()).getByRole('button', {name: /Remove .* from the list/}));
    await waitFor(() => expect(screen.queryByRole('region', {name: 'Runs'})).not.toBeInTheDocument());
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a Stop that fails says so and the quiz stays listed', async () => {
    setup({runs: [quizRun(4, 'running')]});
    api.on('DELETE /autopilot/topics/:id', () => apiError(500, 'internal_error', 'Something went wrong on our side. Please try again.'));
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(runsSection()).getByRole('button', {name: 'Stop'}));
    expect(await within(runsSection()).findByRole('alert')).toHaveTextContent('Something went wrong on our side. Please try again.');
    expect(within(runsSection()).getByText('Being made')).toBeInTheDocument();
  });

  it('with two failed quizzes, each Remove button says which run it removes', async () => {
    // Every quiz run has the same subject ("Football quiz"), so a label built from the subject
    // alone gives a screen-reader user two identical buttons.
    setup({
      runs: [
        quizRun(2, 'failed', {error: 'Not enough quiz questions could be checked.'}),
        quizRun(1, 'failed', {error: 'This needs 1 credits; you have 0.'}),
      ],
    });
    withDeleting();
    openQuiz();
    await quizLoaded();
    const names = within(runsSection())
      .getAllByRole('button', {name: /Remove/})
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toHaveLength(2);
    expect(new Set(names).size, `labels: ${JSON.stringify(names)}`).toBe(2);
  });
});

// ---------------------------------------------------------------- polling the quiz tab

describe('quiz tab: reading the state again', () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('every 5 seconds while a quiz is being made, then once a minute when it waits', async () => {
    setup({runs: [quizRun(4, 'running')]});
    vi.useFakeTimers({shouldAdvanceTime: true});
    openQuiz();
    await quizLoaded();
    const reads = () => api.calls('GET /autopilot/quiz').length;
    expect(reads()).toBe(1);

    quiz = {...quiz, runs: [waitingQuiz(4)]};
    await pass(5500);
    expect(reads()).toBe(2);
    expect(within(waitingSection()).getByText('Football legends quiz: can you get all 3?')).toBeInTheDocument();
    await pass(20_000);
    expect(reads()).toBe(2);
    // The Legends tab isn't shown, so its state isn't polled.
    expect(api.calls('GET /autopilot')).toHaveLength(0);
  });
});
