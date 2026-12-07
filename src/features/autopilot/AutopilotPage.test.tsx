import {act, fireEvent, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {AutopilotSettings, AutopilotState, AutopilotTopic, QuizState} from '@/api/autopilot';
import {AppShell} from '@/components/layout/AppShell';
import {apiError, installFakeApi, job, user, withBasics, type FakeApi} from '@/test/fakeApi';
import {CHANNEL, EXPIRED, openAt, polyfillDialog} from '@/test/f7';
import {AutopilotPage, localHour, localHours, nextFreeHour} from './AutopilotPage';

// The daily autopilot's screen (backend docs/AUTOPILOT.md: "Screen: /app/autopilot", API L1-L8).
// The backend is the fake `fetch` from src/test/fakeApi.ts.

let api: FakeApi;
let server: AutopilotState;
let confirm: ReturnType<typeof vi.fn>;

const SETTINGS: AutopilotSettings = {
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
  narrator: '',
  statsAllowed: true,
};

function topic(n: number, over: Partial<AutopilotTopic> = {}): AutopilotTopic {
  return {
    id: `t${n}`,
    category: 'football',
    subject: `Legend ${n}`,
    angle: `The story of legend ${n}`,
    status: 'queued',
    projectId: null,
    error: null,
    runOn: null,
    video: null,
    url: null,
    title: null,
    stats: null,
    ...over,
  };
}

const PELE = topic(1, {subject: 'Pelé', angle: 'Three World Cups by the age of 29'});
const SENNA = topic(2, {category: 'f1', subject: 'Ayrton Senna', angle: 'The opening lap at Donington in 1993'});
const SACHIN = topic(3, {category: 'cricket', subject: 'Sachin Tendulkar', angle: 'A hundred international hundreds'});

const aRun = (n: number, status: AutopilotTopic['status'], over: Partial<AutopilotTopic> = {}) =>
  topic(n, {status, projectId: `p${n}`, runOn: `2026-11-${String(20 + n).padStart(2, '0')}`, ...over});

const waitingRun = (over: Partial<AutopilotTopic> = {}) =>
  aRun(7, 'awaiting_approval', {
    subject: 'Pelé',
    angle: 'Three World Cups by the age of 29',
    title: 'Pelé: three World Cups',
    video: {url: '/media/r7.mp4', downloadUrl: '/media/r7.mp4?download', durationSeconds: 29, sizeBytes: 1000},
    ...over,
  });

function setup(over: {settings?: Partial<AutopilotSettings>; queue?: AutopilotTopic[]; runs?: AutopilotTopic[]; connected?: boolean | 'expired'} = {}) {
  api = installFakeApi();
  server = {settings: {...SETTINGS, ...over.settings}, queue: over.queue ?? [], runs: over.runs ?? []};
  const youtube = over.connected === 'expired' ? EXPIRED : over.connected === false ? null : CHANNEL;
  withBasics(api, {me: user({connections: {youtube, instagram: null}})});
  api.on('GET /autopilot', () => ({body: server}));
  api.on('PATCH /autopilot', (req) => {
    const {runHoursUtc, ...rest} = req.body;
    const hours = runHoursUtc ? [...runHoursUtc].sort((a: number, b: number) => a - b) : server.settings.runHoursUtc;
    server = {...server, settings: {...server.settings, ...rest, runHoursUtc: hours}};
    return {body: server};
  });
}

const open = () => openAt('/app/autopilot', [{path: '/app/autopilot', element: <AutopilotPage />}]);
const loaded = () => screen.findByRole('complementary', {name: 'Autopilot settings'});
const panel = () => screen.getByRole('complementary', {name: 'Autopilot settings'});
const queueSection = () => screen.getByRole('region', {name: /Topic queue/});
const runsSection = () => screen.getByRole('region', {name: 'Runs'});
const waitingSection = () => screen.getByRole('region', {name: 'Waiting for you'});
const patches = () => api.calls('PATCH /autopilot').map((r) => r.body);
const reads = () => api.calls('GET /autopilot').length;
const chip = (name: string | RegExp) => within(panel()).getByRole('button', {name});
const runNow = () => within(panel()).getByRole('button', {name: /Make the next one now/});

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

// ---------------------------------------------------------------- the page's states

describe('autopilot: what the page shows', () => {
  it('off, connected, with an empty queue and no runs', async () => {
    setup();
    open();
    await loaded();

    expect(screen.getByText(/Reels about sports legends, made from your topic queue/)).toBeInTheDocument();
    expect(within(panel()).getByRole('heading', {name: 'Autopilot is off'})).toBeInTheDocument();
    expect(within(panel()).getByText('Nothing is made until you turn it on')).toBeInTheDocument();
    expect(within(panel()).getByRole('button', {name: 'Turn on'})).toBeEnabled();
    expect(within(panel()).queryByText(/Connect your YouTube channel first/)).not.toBeInTheDocument();

    expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (0)'})).toBeInTheDocument();
    expect(within(queueSection()).getByText(/The queue is empty\. Let the AI suggest a week of legends, or add your own below\./)).toBeInTheDocument();
    expect(within(queueSection()).queryByRole('list')).not.toBeInTheDocument();

    expect(screen.queryByRole('region', {name: 'Runs'})).not.toBeInTheDocument();
    expect(screen.queryByRole('region', {name: 'Waiting for you'})).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('on: says so, with the daily time in the viewer’s own time zone', async () => {
    setup({settings: {enabled: true, runHoursUtc: [9]}});
    open();
    await loaded();

    expect(within(panel()).getByRole('heading', {name: 'Autopilot is on'})).toBeInTheDocument();
    expect(within(panel()).getByText(`One Reel a day, at ${localHour(9)} your time`)).toBeInTheDocument();
    expect(within(panel()).getByRole('button', {name: 'Turn off'})).toBeInTheDocument();
    expect(within(panel()).queryByText('Nothing is made until you turn it on')).not.toBeInTheDocument();
  });

  it.each([
    ['no channel', false as const],
    ['a channel that needs reconnecting', 'expired' as const],
  ])('with %s: points to the YouTube settings', async (_name, connected) => {
    setup({connected});
    open();
    await loaded();

    const notice = await within(panel()).findByText(/Connect your YouTube channel first/);
    expect(within(notice).getByRole('link', {name: 'Settings'})).toHaveAttribute('href', '/app/settings?tab=youtube');
  });

  it('shows the saved settings on the controls', async () => {
    setup({settings: {mode: 'auto', runHoursUtc: [3, 11, 17], targetSeconds: 60, visibility: 'unlisted', mix: {football: 50, f1: 30, cricket: 20}, autoRefill: false}});
    open();
    await loaded();

    expect(chip('Fully automatic')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('I approve each one')).toHaveAttribute('aria-pressed', 'false');
    expect(within(panel()).getByText('Each Reel is published as soon as it is made.')).toBeInTheDocument();
    expect([1, 2, 3].map((n) => (within(panel()).getByLabelText(`Daily time ${n}`) as HTMLSelectElement).value)).toEqual(['3', '11', '17']);
    expect(within(panel()).queryByLabelText('Daily time 4')).not.toBeInTheDocument();
    expect(within(panel()).getByLabelText('Football')).toHaveValue(50);
    expect(within(panel()).getByLabelText('Formula 1')).toHaveValue(30);
    expect(within(panel()).getByLabelText('Cricket')).toHaveValue(20);
    expect(within(panel()).getByRole('checkbox', {name: /Refill the queue automatically/})).not.toBeChecked();
    expect(chip('60 s')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('30 s')).toHaveAttribute('aria-pressed', 'false');
    expect(chip('unlisted')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('public')).toHaveAttribute('aria-pressed', 'false');
  });

  it('approve mode explains why; the defaults are one daily time and the 75/15/10 mix', async () => {
    setup();
    open();
    await loaded();

    expect(chip('I approve each one')).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel()).getByText(/Each Reel waits here until you press Publish\. Best while facts about real people need a check\./)).toBeInTheDocument();
    expect(within(panel()).getByRole('group', {name: 'Daily times'})).toBeInTheDocument();
    const mix = within(panel()).getByRole('group', {name: 'Sport mix (%)'});
    expect(['Football', 'Formula 1', 'Cricket'].map((name) => (within(mix).getByLabelText(name) as HTMLInputElement).value)).toEqual(['75', '10', '15']);
    expect(within(mix).getByRole('status')).toHaveTextContent('Adds up to 100.');
    expect(within(mix).queryByRole('button', {name: 'Save the mix'})).not.toBeInTheDocument();
    expect(within(panel()).getByRole('checkbox', {name: /Refill the queue automatically/})).toBeChecked();
    expect(within(panel()).getByText(/One a day uses about 150 to 210\s+credits a month\./)).toBeInTheDocument();
    const hours = within(within(panel()).getByLabelText('Daily time 1')).getAllByRole('option');
    expect(hours).toHaveLength(24);
    expect(hours[17]).toHaveTextContent(`${localHour(17)} (17:00 UTC)`);
    expect(hours[0]).toHaveTextContent('(00:00 UTC)');
    // The only time can't be removed.
    expect(within(panel()).queryByRole('button', {name: /^Remove the .* time$/})).not.toBeInTheDocument();
  });

  it('several times a day: the heading names them all, and a used hour can’t be chosen twice', async () => {
    setup({settings: {enabled: true, runHoursUtc: [3, 11, 17]}});
    open();
    await loaded();

    expect(within(panel()).getByText(`3 Reels a day, at ${localHour(3)}, ${localHour(11)} and ${localHour(17)} your time`)).toBeInTheDocument();
    expect(within(panel()).getByText(/3 a day uses about 450 to 630\s+credits a month\./)).toBeInTheDocument();
    const options = within(within(panel()).getByLabelText('Daily time 1')).getAllByRole('option') as HTMLOptionElement[];
    expect(options.filter((o) => o.disabled).map((o) => o.value)).toEqual(['11', '17']);
    expect(within(panel()).getAllByRole('button', {name: /^Remove the .* time$/})).toHaveLength(3);
  });

  it('lists the queue in order, with each topic’s sport and story', async () => {
    setup({queue: [PELE, SENNA, SACHIN]});
    open();
    await loaded();

    expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (3)'})).toBeInTheDocument();
    const rows = within(within(queueSection()).getByRole('list')).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^1Pelé · FootballThree World Cups by the age of 29/),
      expect.stringMatching(/^2Ayrton Senna · Formula 1The opening lap at Donington in 1993/),
      expect.stringMatching(/^3Sachin Tendulkar · CricketA hundred international hundreds/),
    ]);
    expect(within(queueSection()).queryByText(/The queue is empty/)).not.toBeInTheDocument();
    expect(within(rows[1]).getByRole('button', {name: 'Remove Ayrton Senna'})).toBeInTheDocument();
  });

  it('a waiting Reel: its video, title, story, Publish, Skip and the way to edit it', async () => {
    setup({runs: [waitingRun()]});
    open();
    await loaded();

    const card = within(waitingSection()).getByRole('listitem');
    const video = within(card).getByLabelText('Video about Pelé');
    expect(video.tagName).toBe('VIDEO');
    expect(video).toHaveAttribute('src', '/media/r7.mp4');
    expect(video).toHaveAttribute('controls');
    expect(within(card).getByText('Pelé: three World Cups')).toBeInTheDocument();
    expect(within(card).getByText('Pelé · Three World Cups by the age of 29')).toBeInTheDocument();
    expect(within(card).getByText('Watch it and check the facts before publishing.')).toBeInTheDocument();
    expect(within(card).getByRole('button', {name: 'Publish'})).toBeEnabled();
    expect(within(card).getByRole('button', {name: 'Skip'})).toBeEnabled();
    expect(within(card).getByRole('link', {name: 'Edit the Reel'})).toHaveAttribute('href', '/app/p/p7/edit');
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument();
    // A waiting Reel is not repeated in the runs list.
    expect(screen.queryByRole('region', {name: 'Runs'})).not.toBeInTheDocument();
  });

  it('a waiting Reel that could not be published says why (AP-3)', async () => {
    setup({runs: [waitingRun({error: 'Your YouTube connection has expired. Connect YouTube again, then try again.'})]});
    open();
    await loaded();

    expect(within(waitingSection()).getByRole('alert')).toHaveTextContent('Your YouTube connection has expired. Connect YouTube again, then try again.');
    expect(within(waitingSection()).getByRole('button', {name: 'Publish'})).toBeEnabled();
  });

  it('a waiting Reel with no title or video yet shows the legend’s name and no player', async () => {
    setup({runs: [waitingRun({title: null, video: null, projectId: null})]});
    open();
    await loaded();

    const card = within(waitingSection()).getByRole('listitem');
    expect(within(card).getByText('Pelé')).toBeInTheDocument();
    expect(within(card).queryByLabelText('Video about Pelé')).not.toBeInTheDocument();
    expect(within(card).queryByRole('link', {name: 'Edit the Reel'})).not.toBeInTheDocument();
  });

  it('several Reels can wait at once (AP-5)', async () => {
    setup({runs: [waitingRun(), waitingRun({id: 't8', subject: 'Ayrton Senna', title: 'Senna in the rain', projectId: 'p8'})]});
    open();
    await loaded();

    expect(within(waitingSection()).getAllByRole('button', {name: 'Publish'})).toHaveLength(2);
    expect(within(waitingSection()).getByLabelText('Video about Ayrton Senna')).toBeInTheDocument();
  });

  it('the runs list: each status, its date, its reason and its link', async () => {
    setup({
      runs: [
        aRun(5, 'running', {subject: 'Zico'}),
        aRun(4, 'publishing', {subject: 'Garrincha', title: 'Garrincha, the little bird'}),
        aRun(3, 'published', {subject: 'Jim Clark', title: 'Clark at Indianapolis', url: 'https://youtube.com/shorts/abc'}),
        aRun(2, 'skipped', {subject: 'Shane Warne', title: 'The ball of the century'}),
        aRun(1, 'failed', {subject: 'Niki Lauda', error: 'This needs 2 credits; you have 1.'}),
        aRun(0, 'failed', {subject: 'No project', projectId: null, runOn: null, error: 'This needs 1 credits; you have 0.'}),
      ],
    });
    open();
    await loaded();

    const rows = within(runsSection()).getAllByRole('listitem');
    expect(rows).toHaveLength(6);
    const [running, publishing, published, skipped, failed, noProject] = rows;

    expect(running).toHaveTextContent('2026-11-25');
    expect(running).toHaveTextContent('Zico');
    expect(running).toHaveTextContent('The story of legend 5');
    expect(running).toHaveTextContent('Being made');
    expect(within(running).getByRole('link', {name: 'Open'})).toHaveAttribute('href', '/app/p/p5/edit');
    expect(within(running).getByRole('button', {name: 'Stop'})).toBeInTheDocument();

    expect(publishing).toHaveTextContent('Garrincha, the little bird');
    expect(publishing).toHaveTextContent('Publishing');

    expect(published).toHaveTextContent('Clark at Indianapolis');
    expect(published).toHaveTextContent('Published');
    const link = within(published).getByRole('link', {name: 'Open Clark at Indianapolis on YouTube'});
    expect(link).toHaveAttribute('href', 'https://youtube.com/shorts/abc');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
    expect(within(published).queryByRole('button')).not.toBeInTheDocument();

    expect(skipped).toHaveTextContent('Skipped');
    expect(within(skipped).getByRole('link', {name: 'Open'})).toHaveAttribute('href', '/app/p/p2/edit');
    expect(within(skipped).getByRole('button', {name: /^Remove Shane Warne( (.*))? from the list$/})).toBeInTheDocument();

    expect(failed).toHaveTextContent('Failed');
    expect(failed).toHaveTextContent('This needs 2 credits; you have 1.');
    expect(failed).not.toHaveTextContent('The story of legend 1');
    expect(within(failed).getByRole('link', {name: 'Open'})).toHaveAttribute('href', '/app/p/p1/edit');
    expect(within(failed).getByRole('button', {name: /^Remove Niki Lauda( (.*))? from the list$/})).toBeInTheDocument();

    // Failed before a project existed: the reason, and nothing to open.
    expect(noProject).toHaveTextContent('This needs 1 credits; you have 0.');
    expect(within(noProject).queryByRole('link')).not.toBeInTheDocument();

    // Only a run still being made can be stopped.
    expect(within(runsSection()).getAllByRole('button', {name: 'Stop'})).toHaveLength(1);
  });

  it('when the autopilot can’t be loaded, says why and shows nothing else', async () => {
    api = installFakeApi();
    withBasics(api);
    api.on('GET /autopilot', () => apiError(500, 'internal_error', 'Something went wrong on our side. Please try again.'));
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side. Please try again.');
    expect(screen.queryByRole('button', {name: 'Turn on'})).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- on and off

describe('autopilot: turning it on and off', () => {
  it('Turn on sends enabled: true and the page says it is on', async () => {
    setup();
    open();
    await loaded();

    await userEvent.click(within(panel()).getByRole('button', {name: 'Turn on'}));

    expect(await within(panel()).findByRole('heading', {name: 'Autopilot is on'})).toBeInTheDocument();
    expect(patches()).toEqual([{enabled: true}]);
    expect(within(panel()).getByRole('button', {name: 'Turn off'})).toBeInTheDocument();
  });

  it('Turn off sends enabled: false', async () => {
    setup({settings: {enabled: true}});
    open();
    await loaded();

    await userEvent.click(within(panel()).getByRole('button', {name: 'Turn off'}));

    expect(await within(panel()).findByRole('heading', {name: 'Autopilot is off'})).toBeInTheDocument();
    expect(patches()).toEqual([{enabled: false}]);
  });

  it('without a channel the server refuses (409 not_connected): the reason shows and it stays off', async () => {
    setup({connected: false});
    api.on('PATCH /autopilot', () => apiError(409, 'not_connected', 'Connect your YouTube channel before turning the autopilot on.'));
    open();
    await loaded();

    await userEvent.click(within(panel()).getByRole('button', {name: 'Turn on'}));

    expect(await within(panel()).findByRole('alert')).toHaveTextContent('Connect your YouTube channel before turning the autopilot on.');
    expect(within(panel()).getByRole('heading', {name: 'Autopilot is off'})).toBeInTheDocument();
    expect(within(panel()).getByRole('button', {name: 'Turn on'})).toBeEnabled();
    expect(patches()).toEqual([{enabled: true}]);
  });

  it('the button is busy while the change is being saved, so it can’t be sent twice', async () => {
    setup();
    let answer: () => void = () => {};
    api.on('PATCH /autopilot', () => new Promise((resolve) => (answer = () => resolve({body: {...server, settings: {...server.settings, enabled: true}}}))));
    open();
    await loaded();

    await userEvent.click(within(panel()).getByRole('button', {name: 'Turn on'}));
    const busy = within(panel()).getByRole('button', {name: 'Turn on'});
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(busy);
    expect(patches()).toHaveLength(1);

    await act(async () => answer());
    expect(await within(panel()).findByRole('button', {name: 'Turn off'})).toBeEnabled();
  });
});

// ---------------------------------------------------------------- settings

describe('autopilot: each setting sends its own PATCH', () => {
  it('Fully automatic asks first, then sends mode: auto', async () => {
    setup();
    open();
    await loaded();

    await userEvent.click(chip('Fully automatic'));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/without your check/i);
    await waitFor(() => expect(chip('Fully automatic')).toHaveAttribute('aria-pressed', 'true'));
    expect(patches()).toEqual([{mode: 'auto'}]);
    expect(within(panel()).getByText('Each Reel is published as soon as it is made.')).toBeInTheDocument();
  });

  it('declining the question leaves it on approve and sends nothing', async () => {
    setup();
    confirm.mockReturnValue(false);
    open();
    await loaded();

    await userEvent.click(chip('Fully automatic'));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(patches()).toEqual([]);
    expect(chip('I approve each one')).toHaveAttribute('aria-pressed', 'true');
  });

  it('already automatic: pressing it again neither asks nor sends', async () => {
    setup({settings: {mode: 'auto'}});
    open();
    await loaded();

    await userEvent.click(chip('Fully automatic'));

    expect(confirm).not.toHaveBeenCalled();
    expect(patches()).toEqual([]);
  });

  it('back to approving needs no question', async () => {
    setup({settings: {mode: 'auto'}});
    open();
    await loaded();

    await userEvent.click(chip('I approve each one'));

    await waitFor(() => expect(chip('I approve each one')).toHaveAttribute('aria-pressed', 'true'));
    expect(confirm).not.toHaveBeenCalled();
    expect(patches()).toEqual([{mode: 'approve'}]);
  });

  it('changing a daily time sends the whole list of UTC hours as numbers', async () => {
    setup();
    open();
    await loaded();

    await userEvent.selectOptions(within(panel()).getByLabelText('Daily time 1'), '6');

    await waitFor(() => expect(within(panel()).getByLabelText('Daily time 1')).toHaveValue('6'));
    expect(patches()).toEqual([{runHoursUtc: [6]}]);
    await userEvent.selectOptions(within(panel()).getByLabelText('Daily time 1'), '0');
    await waitFor(() => expect(patches()).toEqual([{runHoursUtc: [6]}, {runHoursUtc: [0]}]));
  });

  it('Add a time adds one six hours later, up to four; a time can be removed', async () => {
    setup({settings: {runHoursUtc: [3, 11]}});
    open();
    await loaded();

    await userEvent.click(within(panel()).getByRole('button', {name: 'Add a time'}));
    await waitFor(() => expect(within(panel()).getByLabelText('Daily time 3')).toHaveValue('17'));
    await userEvent.click(within(panel()).getByRole('button', {name: 'Add a time'}));
    await waitFor(() => expect(within(panel()).getByLabelText('Daily time 4')).toHaveValue('23'));
    expect(patches()).toEqual([{runHoursUtc: [3, 11, 17]}, {runHoursUtc: [3, 11, 17, 23]}]);
    expect(within(panel()).queryByRole('button', {name: 'Add a time'})).not.toBeInTheDocument();

    await userEvent.click(within(panel()).getByRole('button', {name: `Remove the ${localHour(11)} time`}));
    await waitFor(() => expect(within(panel()).queryByLabelText('Daily time 4')).not.toBeInTheDocument());
    expect(patches()[2]).toEqual({runHoursUtc: [3, 17, 23]});
    expect(within(panel()).getByRole('button', {name: 'Add a time'})).toBeInTheDocument();
  });

  it('a new time that lands on a used hour takes the next free one, and times are shown sorted', async () => {
    expect(nextFreeHour([17])).toBe(23);
    expect(nextFreeHour([11, 17])).toBe(23);
    expect(nextFreeHour([5, 23])).toBe(6);
    expect(nextFreeHour([17, 23])).toBe(5);
    expect(localHours([3])).toBe(localHour(3));
    expect(localHours([3, 11])).toBe(`${localHour(3)} and ${localHour(11)}`);

    setup({settings: {runHoursUtc: [5, 23]}});
    open();
    await loaded();
    await userEvent.click(within(panel()).getByRole('button', {name: 'Add a time'}));
    await waitFor(() => expect(patches()).toEqual([{runHoursUtc: [5, 23, 6]}]));
    // The server answers with the hours sorted.
    await waitFor(() => expect([1, 2, 3].map((n) => (within(panel()).getByLabelText(`Daily time ${n}`) as HTMLSelectElement).value)).toEqual(['5', '6', '23']));
  });

  it('the sport mix is saved only when it adds up to 100', async () => {
    setup();
    open();
    await loaded();
    const mix = within(panel()).getByRole('group', {name: 'Sport mix (%)'});
    const share = (name: string) => within(mix).getByLabelText(name);
    const set = async (name: string, value: string) => {
      await userEvent.clear(share(name));
      await userEvent.type(share(name), value);
    };

    await set('Football', '60');
    expect(within(mix).getByRole('status')).toHaveTextContent('Adds up to 85; it must be 100.');
    expect(within(mix).getByRole('button', {name: 'Save the mix'})).toBeDisabled();
    expect(patches()).toEqual([]);

    await set('Formula 1', '25');
    expect(within(mix).getByRole('status')).toHaveTextContent('Adds up to 100.');
    await userEvent.click(within(mix).getByRole('button', {name: 'Save the mix'}));

    await waitFor(() => expect(patches()).toEqual([{mix: {football: 60, f1: 25, cricket: 15}}]));
    await waitFor(() => expect(within(panel()).queryByRole('button', {name: 'Save the mix'})).not.toBeInTheDocument());
    expect(within(panel()).getByLabelText('Football')).toHaveValue(60);
  });

  it('a share is kept between 0 and 100, and a sport can be left out with 0', async () => {
    setup();
    open();
    await loaded();
    const mix = within(panel()).getByRole('group', {name: 'Sport mix (%)'});

    await userEvent.clear(within(mix).getByLabelText('Football'));
    await userEvent.type(within(mix).getByLabelText('Football'), '250');
    expect(within(mix).getByLabelText('Football')).toHaveValue(100);
    await userEvent.clear(within(mix).getByLabelText('Formula 1'));
    await userEvent.clear(within(mix).getByLabelText('Cricket'));
    expect(within(mix).getByRole('status')).toHaveTextContent('Adds up to 100.');
    await userEvent.click(within(mix).getByRole('button', {name: 'Save the mix'}));

    await waitFor(() => expect(patches()).toEqual([{mix: {football: 100, f1: 0, cricket: 0}}]));
  });

  it('the automatic refill is a switch, and warns in fully automatic mode', async () => {
    setup({settings: {mode: 'auto'}});
    open();
    await loaded();

    expect(within(panel()).getByText(/In fully automatic mode nobody checks them first\./)).toBeInTheDocument();
    await userEvent.click(within(panel()).getByRole('checkbox', {name: /Refill the queue automatically/}));

    await waitFor(() => expect(within(panel()).getByRole('checkbox', {name: /Refill the queue automatically/})).not.toBeChecked());
    expect(patches()).toEqual([{autoRefill: false}]);
  });

  it.each([15, 60])('the length chip sends targetSeconds: %i', async (seconds) => {
    setup();
    open();
    await loaded();

    await userEvent.click(chip(`${seconds} s`));

    await waitFor(() => expect(chip(`${seconds} s`)).toHaveAttribute('aria-pressed', 'true'));
    expect(patches()).toEqual([{targetSeconds: seconds}]);
  });

  it.each(['unlisted', 'private'] as const)('the visibility chip sends visibility: %s', async (visibility) => {
    setup();
    open();
    await loaded();

    await userEvent.click(chip(visibility));

    await waitFor(() => expect(chip(visibility)).toHaveAttribute('aria-pressed', 'true'));
    expect(patches()).toEqual([{visibility}]);
  });

  it('a setting the server refuses shows the reason and keeps the saved value', async () => {
    setup();
    api.on('PATCH /autopilot', () => apiError(400, 'validation_error', 'Some details need another look.', {fields: {runHoursUtc: 'Choose an hour from 0 to 23'}}));
    open();
    await loaded();

    await userEvent.selectOptions(within(panel()).getByLabelText('Daily time 1'), '6');

    expect(await within(panel()).findByRole('alert')).toHaveTextContent('Choose an hour from 0 to 23');
    expect(within(panel()).getByLabelText('Daily time 1')).toHaveValue('17');
  });
});

// ---------------------------------------------------------------- suggestions

describe('autopilot: Suggest topics', () => {
  const suggestButton = () => within(queueSection()).getByRole('button', {name: /Suggest topics/});

  it('starts the job, polls it, then says how many topics were added and shows them', async () => {
    setup();
    let polls = 0;
    api.on('POST /autopilot/topics/suggest', () => ({status: 202, body: {job: job({id: 'j-topics', type: 'autopilot_topics' as never})}}));
    api.on('GET /jobs/:id', () => {
      polls += 1;
      if (polls < 2) return {body: {job: job({id: 'j-topics', state: 'running', progress: 10})}};
      server = {...server, queue: [PELE, SENNA, SACHIN]};
      return {body: {job: job({id: 'j-topics', state: 'succeeded', progress: 100, output: {added: 3}})}};
    });
    vi.useFakeTimers({shouldAdvanceTime: true});
    const press = userEvent.setup({advanceTimers: vi.advanceTimersByTime});
    open();
    await loaded();

    await press.click(suggestButton());
    await waitFor(() => expect(api.calls('GET /jobs/:id')).toHaveLength(1));
    expect(suggestButton()).toBeDisabled();
    expect(suggestButton()).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(/topics added/)).not.toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(2500));

    expect(await within(queueSection()).findByRole('status')).toHaveTextContent('3 topics added. Remove any you don\'t want.');
    expect(api.calls('POST /autopilot/topics/suggest')).toHaveLength(1);
    expect(api.calls('POST /autopilot/topics/suggest')[0].body).toBeUndefined();
    expect(api.calls('GET /jobs/:id').map((r) => r.path)).toEqual(['/jobs/j-topics', '/jobs/j-topics']);
    // The queue is read again and lists the new topics.
    expect(await within(queueSection()).findByText('Ayrton Senna')).toBeInTheDocument();
    expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (3)'})).toBeInTheDocument();
    expect(suggestButton()).toBeEnabled();
  });

  it.each([
    [1, '1 topic added. Remove any you don\'t want.'],
    [14, '14 topics added. Remove any you don\'t want.'],
  ])('%i added reads "%s"', async (added, sentence) => {
    setup();
    api.on('POST /autopilot/topics/suggest', () => ({status: 202, body: {job: job({id: 'j-topics'})}}));
    api.on('GET /jobs/:id', () => ({body: {job: job({id: 'j-topics', state: 'succeeded', output: {added}})}}));
    open();
    await loaded();

    await userEvent.click(suggestButton());

    expect(await within(queueSection()).findByRole('status')).toHaveTextContent(sentence);
  });

  it('nothing new came back: does not invite the creator to remove topics that were not added', async () => {
    setup({queue: [PELE]});
    api.on('POST /autopilot/topics/suggest', () => ({status: 202, body: {job: job({id: 'j-topics'})}}));
    api.on('GET /jobs/:id', () => ({body: {job: job({id: 'j-topics', state: 'succeeded', output: {added: 0}})}}));
    open();
    await loaded();

    await userEvent.click(suggestButton());

    const said = await within(queueSection()).findByRole('status');
    expect(said).not.toHaveTextContent('Remove any you don\'t want');
  });

  it('a failed job shows the job’s reason and adds nothing', async () => {
    setup({queue: [PELE]});
    api.on('POST /autopilot/topics/suggest', () => ({status: 202, body: {job: job({id: 'j-topics'})}}));
    api.on('GET /jobs/:id', () => ({
      body: {job: job({id: 'j-topics', state: 'failed', error: {code: 'provider_failed', message: 'The AI service didn’t answer properly. Please try again.'}})},
    }));
    open();
    await loaded();

    await userEvent.click(suggestButton());

    expect(await within(queueSection()).findByRole('alert')).toHaveTextContent('The AI service didn’t answer properly. Please try again.');
    expect(within(queueSection()).queryByRole('status')).not.toBeInTheDocument();
    expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (1)'})).toBeInTheDocument();
    expect(suggestButton()).toBeEnabled();
  });

  it('a failed job with no message gets a plain one', async () => {
    setup();
    api.on('POST /autopilot/topics/suggest', () => ({status: 202, body: {job: job({id: 'j-topics'})}}));
    api.on('GET /jobs/:id', () => ({body: {job: job({id: 'j-topics', state: 'failed'})}}));
    open();
    await loaded();

    await userEvent.click(suggestButton());

    expect(await within(queueSection()).findByRole('alert')).toHaveTextContent('No topics came back. Please try again.');
  });

  it('a refusal to start (no language model) shows the server’s reason and polls nothing', async () => {
    setup();
    api.on('POST /autopilot/topics/suggest', () => apiError(503, 'provider_unavailable', 'The AI service is not available right now. Please try again later.'));
    open();
    await loaded();

    await userEvent.click(suggestButton());

    expect(await within(queueSection()).findByRole('alert')).toHaveTextContent('The AI service is not available right now. Please try again later.');
    expect(api.calls('GET /jobs/:id')).toHaveLength(0);
  });

  it('pressing it again after an error clears the error', async () => {
    setup();
    let fail = true;
    api.on('POST /autopilot/topics/suggest', () => ({status: 202, body: {job: job({id: 'j-topics'})}}));
    api.on('GET /jobs/:id', () => ({body: {job: fail ? job({id: 'j-topics', state: 'failed'}) : job({id: 'j-topics', state: 'succeeded', output: {added: 2}})}}));
    open();
    await loaded();

    await userEvent.click(suggestButton());
    await within(queueSection()).findByRole('alert');
    fail = false;
    await userEvent.click(suggestButton());

    expect(await within(queueSection()).findByRole('status')).toHaveTextContent('2 topics added');
    expect(within(queueSection()).queryByRole('alert')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- add and remove

describe('autopilot: adding and removing topics', () => {
  const legend = () => within(queueSection()).getByLabelText('Legend');
  const story = () => within(queueSection()).getByLabelText('The story and your take, in one line');
  const sport = () => within(queueSection()).getByLabelText('Sport');
  const addButton = () => within(queueSection()).getByRole('button', {name: 'Add to the queue'});
  const adds = () => api.calls('POST /autopilot/topics').map((r) => r.body);

  function withAdding() {
    api.on('POST /autopilot/topics', (req) => {
      server = {...server, queue: [...server.queue, topic(90 + server.queue.length, req.body)]};
      return {status: 201, body: server};
    });
  }

  it('needs both the legend and the story: until then nothing can be sent', async () => {
    setup();
    withAdding();
    open();
    await loaded();

    expect(addButton()).toBeDisabled();
    await userEvent.type(legend(), 'Ayrton Senna');
    expect(addButton()).toBeDisabled();
    await userEvent.clear(legend());
    await userEvent.type(story(), 'Donington 1993');
    expect(addButton()).toBeDisabled();
    await userEvent.type(legend(), '   ');
    expect(addButton()).toBeDisabled();
    // Enter in a field doesn't get round it.
    await userEvent.type(story(), '{Enter}');
    expect(adds()).toEqual([]);
  });

  it('the fields stop at the lengths the API accepts', async () => {
    setup();
    open();
    await loaded();

    expect(legend()).toHaveAttribute('maxLength', '80');
    expect(story()).toHaveAttribute('maxLength', '160');
    expect(within(sport()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Football', 'Formula 1', 'Cricket']);
    expect(sport()).toHaveValue('football');
  });

  it('adds the trimmed topic with the chosen sport, lists it and empties the form', async () => {
    setup({queue: [PELE]});
    withAdding();
    open();
    await loaded();

    await userEvent.selectOptions(sport(), 'f1');
    await userEvent.type(legend(), '  Ayrton Senna ');
    await userEvent.type(story(), ' The opening lap at Donington in 1993  ');
    await userEvent.click(addButton());

    expect(await within(queueSection()).findByRole('heading', {name: 'Topic queue (2)'})).toBeInTheDocument();
    expect(adds()).toEqual([{category: 'f1', subject: 'Ayrton Senna', angle: 'The opening lap at Donington in 1993'}]);
    expect(within(queueSection()).getByText('Ayrton Senna')).toBeInTheDocument();
    await waitFor(() => expect(legend()).toHaveValue(''));
    expect(story()).toHaveValue('');
    expect(sport()).toHaveValue('f1');
    expect(reads()).toBe(1); // the answer is the new state; nothing is read again
  });

  it('Enter in the story field adds it too', async () => {
    setup();
    withAdding();
    open();
    await loaded();

    await userEvent.type(legend(), 'Pelé');
    await userEvent.type(story(), 'Three World Cups{Enter}');

    await waitFor(() => expect(adds()).toEqual([{category: 'football', subject: 'Pelé', angle: 'Three World Cups'}]));
  });

  it('a repeat or a full queue (409 not_added): the reason is announced and what was typed stays', async () => {
    setup({queue: [PELE]});
    api.on('POST /autopilot/topics', () => apiError(409, 'not_added', 'That topic is already in the queue, or the queue is full.'));
    open();
    await loaded();

    await userEvent.type(legend(), 'Pelé');
    await userEvent.type(story(), 'Three World Cups by the age of 29');
    await userEvent.click(addButton());

    expect(await within(queueSection()).findByRole('alert')).toHaveTextContent('That topic is already in the queue, or the queue is full.');
    expect(legend()).toHaveValue('Pelé');
    expect(story()).toHaveValue('Three World Cups by the age of 29');
    expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (1)'})).toBeInTheDocument();
  });

  it('a field the server refuses shows that field’s message', async () => {
    setup();
    api.on('POST /autopilot/topics', () => apiError(400, 'validation_error', 'Some details need another look.', {fields: {subject: 'Remove line breaks and other special characters'}}));
    open();
    await loaded();

    await userEvent.type(legend(), 'Pelé');
    await userEvent.type(story(), 'A story');
    await userEvent.click(addButton());

    expect(await within(queueSection()).findByRole('alert')).toHaveTextContent('Remove line breaks and other special characters');
  });

  it('Remove deletes that topic and the queue is read again', async () => {
    setup({queue: [PELE, SENNA, SACHIN]});
    api.on('DELETE /autopilot/topics/:id', (_req, {id}) => {
      server = {...server, queue: server.queue.filter((t) => t.id !== id)};
      return {status: 204};
    });
    open();
    await loaded();

    await userEvent.click(within(queueSection()).getByRole('button', {name: 'Remove Ayrton Senna'}));

    expect(await within(queueSection()).findByRole('heading', {name: 'Topic queue (2)'})).toBeInTheDocument();
    expect(api.calls('DELETE /autopilot/topics/:id').map((r) => r.path)).toEqual(['/autopilot/topics/t2']);
    expect(within(queueSection()).queryByText('Ayrton Senna')).not.toBeInTheDocument();
    expect(within(queueSection()).getByText('Pelé')).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a removal that fails says so and the topic stays', async () => {
    setup({queue: [PELE]});
    api.on('DELETE /autopilot/topics/:id', () => apiError(404, 'not_found', "We couldn't find that."));
    open();
    await loaded();

    await userEvent.click(within(queueSection()).getByRole('button', {name: 'Remove Pelé'}));

    expect(await within(queueSection()).findByRole('alert')).toHaveTextContent("We couldn't find that.");
    expect(within(queueSection()).getByText('Pelé')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- run now

describe('autopilot: Make the next one now', () => {
  it('is disabled while the queue is empty', async () => {
    setup();
    open();
    await loaded();

    expect(runNow()).toBeDisabled();
    await userEvent.click(runNow());
    expect(api.calls('POST /autopilot/run')).toHaveLength(0);
    expect(within(panel()).getByText('Uses credits like any Reel: about 5 to 7 for 30 seconds.')).toBeInTheDocument();
  });

  it('starts the next topic: it leaves the queue and shows as being made', async () => {
    setup({queue: [PELE, SENNA]});
    api.on('POST /autopilot/run', () => {
      server = {...server, queue: [SENNA], runs: [{...PELE, status: 'running', projectId: 'p1', runOn: '2026-11-28'}]};
      return {status: 202, body: server};
    });
    open();
    await loaded();

    expect(runNow()).toBeEnabled();
    await userEvent.click(runNow());

    const row = await within(await screen.findByRole('region', {name: 'Runs'})).findByRole('listitem');
    expect(row).toHaveTextContent('Pelé');
    expect(row).toHaveTextContent('Being made');
    expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (1)'})).toBeInTheDocument();
    expect(api.calls('POST /autopilot/run')).toHaveLength(1);
    expect(api.calls('POST /autopilot/run')[0].body).toBeUndefined();
  });

  it.each([
    ['one is already being made', apiError(409, 'not_started', 'A Reel is already being made. Wait for it to finish.'), 'A Reel is already being made. Wait for it to finish.'],
    ['the topic failed at the start', apiError(409, 'not_started', 'This needs 1 credits; you have 0.'), 'This needs 1 credits; you have 0.'],
    ['the queue emptied meanwhile', apiError(409, 'queue_empty', 'The queue is empty. Add or suggest topics first.'), 'The queue is empty. Add or suggest topics first.'],
    ['the email is not verified', apiError(403, 'email_not_verified', 'Verify your email address to do this.'), 'Verify your email address to do this.'],
    [
      'there are not enough credits',
      apiError(402, 'insufficient_credits', 'This needs 1 credits; you have 0.', {needed: 1, balance: 0, resetsAt: '2026-12-01T00:00:00Z'}),
      /^This needs 1 credit and you have 0\. Your credits renew on /,
    ],
  ])('when %s, the reason shows under the button', async (_name, refusal, text) => {
    setup({queue: [PELE]});
    api.on('POST /autopilot/run', () => refusal);
    open();
    await loaded();

    await userEvent.click(runNow());

    expect(await within(panel()).findByRole('alert')).toHaveTextContent(text);
    expect(runNow()).toBeEnabled();
  });

  it('a start that failed puts the failed topic on the screen without waiting for the next poll', async () => {
    setup({queue: [PELE]});
    api.on('POST /autopilot/run', () => {
      server = {...server, queue: [], runs: [{...PELE, status: 'failed', runOn: '2026-11-28', error: 'This needs 1 credits; you have 0.'}]};
      return apiError(409, 'not_started', 'This needs 1 credits; you have 0.');
    });
    open();
    await loaded();

    await userEvent.click(runNow());
    await within(panel()).findByRole('alert');

    // The topic is no longer queued on the server: the page must not go on showing it as next.
    await waitFor(() => expect(within(queueSection()).getByRole('heading', {name: 'Topic queue (0)'})).toBeInTheDocument());
    expect(within(runsSection()).getByRole('listitem')).toHaveTextContent('Failed');
  });
});

// ---------------------------------------------------------------- publish, skip, stop, remove

describe('autopilot: Publish and Skip on a waiting Reel', () => {
  const card = () => within(waitingSection()).getByRole('listitem');

  it('Publish approves that topic; the Reel moves to the runs as Publishing', async () => {
    setup({runs: [waitingRun()]});
    api.on('POST /autopilot/topics/:id/approve', (_req, {id}) => {
      server = {...server, runs: server.runs.map((r) => (r.id === id ? {...r, status: 'publishing', video: null} : r))};
      return {status: 202, body: server};
    });
    open();
    await loaded();

    await userEvent.click(within(card()).getByRole('button', {name: 'Publish'}));

    const row = await within(await screen.findByRole('region', {name: 'Runs'})).findByRole('listitem');
    expect(row).toHaveTextContent('Pelé: three World Cups');
    expect(row).toHaveTextContent('Publishing');
    expect(api.calls('POST /autopilot/topics/:id/approve').map((r) => [r.path, r.body])).toEqual([['/autopilot/topics/t7/approve', undefined]]);
    expect(screen.queryByRole('region', {name: 'Waiting for you'})).not.toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ['not connected', apiError(409, 'not_connected', 'Connect your YouTube channel first.')],
    ['publishing paused', apiError(503, 'provider_unavailable', 'Publishing to YouTube is paused for now. Try again later.')],
    ['text YouTube refuses', apiError(409, 'post_text_invalid', "The title or description can't be published as it is.")],
  ])('Publish refused (%s): the reason shows on the card and the Reel still waits', async (_name, refusal) => {
    setup({runs: [waitingRun()]});
    api.on('POST /autopilot/topics/:id/approve', () => refusal);
    open();
    await loaded();

    await userEvent.click(within(card()).getByRole('button', {name: 'Publish'}));

    expect(await within(card()).findByRole('alert')).toHaveTextContent((refusal.body as {error: {message: string}}).error.message);
    expect(within(card()).getByRole('button', {name: 'Publish'})).toBeEnabled();
    expect(within(card()).getByRole('button', {name: 'Skip'})).toBeEnabled();
  });

  it('Publish after an edit (409 render_outdated): says a new video is being made and stops offering the old one', async () => {
    setup({runs: [waitingRun()]});
    api.on('POST /autopilot/topics/:id/approve', (_req, {id}) => {
      // L6 puts the topic back to running, so the autopilot renders it again.
      server = {...server, runs: server.runs.map((r) => (r.id === id ? {...r, status: 'running', video: null} : r))};
      return apiError(409, 'render_outdated', 'You edited the Reel after this video was made. A new one is being made and will wait here.');
    });
    open();
    await loaded();

    await userEvent.click(within(card()).getByRole('button', {name: 'Publish'}));

    expect(await screen.findByText('You edited the Reel after this video was made. A new one is being made and will wait here.')).toBeInTheDocument();
    // The old video and its Publish button must go once the server has said it is being remade.
    await waitFor(() => expect(screen.queryByLabelText('Video about Pelé')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', {name: 'Publish'})).not.toBeInTheDocument();
    expect(within(runsSection()).getByRole('listitem')).toHaveTextContent('Being made');
    // And the creator is still told why.
    expect(screen.getByText('You edited the Reel after this video was made. A new one is being made and will wait here.')).toBeInTheDocument();
  });

  it('Skip skips that topic and publishes nothing', async () => {
    setup({runs: [waitingRun()]});
    api.on('POST /autopilot/topics/:id/skip', (_req, {id}) => {
      server = {...server, runs: server.runs.map((r) => (r.id === id ? {...r, status: 'skipped', video: null} : r))};
      return {body: server};
    });
    open();
    await loaded();

    await userEvent.click(within(card()).getByRole('button', {name: 'Skip'}));

    const row = await within(await screen.findByRole('region', {name: 'Runs'})).findByRole('listitem');
    expect(row).toHaveTextContent('Skipped');
    expect(api.calls('POST /autopilot/topics/:id/skip').map((r) => r.path)).toEqual(['/autopilot/topics/t7/skip']);
    expect(api.calls('POST /autopilot/topics/:id/approve')).toHaveLength(0);
    expect(screen.queryByRole('region', {name: 'Waiting for you'})).not.toBeInTheDocument();
  });

  it('a Skip that fails says so and the Reel still waits', async () => {
    setup({runs: [waitingRun()]});
    api.on('POST /autopilot/topics/:id/skip', () => apiError(409, 'not_waiting', "This Reel isn't waiting to be published."));
    open();
    await loaded();

    await userEvent.click(within(card()).getByRole('button', {name: 'Skip'}));

    expect(await within(card()).findByRole('alert')).toHaveTextContent("This Reel isn't waiting to be published.");
    expect(within(card()).getByRole('button', {name: 'Publish'})).toBeInTheDocument();
  });

  it('with two waiting, Publish acts on the one pressed', async () => {
    setup({runs: [waitingRun(), waitingRun({id: 't8', subject: 'Ayrton Senna', title: 'Senna in the rain', projectId: 'p8'})]});
    api.on('POST /autopilot/topics/:id/approve', () => ({status: 202, body: server}));
    open();
    await loaded();

    const second = within(waitingSection()).getAllByRole('listitem')[1];
    await userEvent.click(within(second).getByRole('button', {name: 'Publish'}));

    await waitFor(() => expect(api.calls('POST /autopilot/topics/:id/approve').map((r) => r.path)).toEqual(['/autopilot/topics/t8/approve']));
  });
});

describe('autopilot: Stop and remove in the runs list', () => {
  function withDeleting() {
    api.on('DELETE /autopilot/topics/:id', (_req, {id}) => {
      server = {...server, runs: server.runs.filter((r) => r.id !== id)};
      return {status: 204};
    });
  }
  const deletes = () => api.calls('DELETE /autopilot/topics/:id').map((r) => r.path);

  it('Stop asks first, then deletes the run', async () => {
    setup({runs: [aRun(5, 'running', {subject: 'Zico'}), aRun(1, 'failed', {error: 'Old'})]});
    withDeleting();
    open();
    await loaded();

    await userEvent.click(within(runsSection()).getByRole('button', {name: 'Stop'}));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/Stop this run\? The Reel stays in your library/);
    await waitFor(() => expect(within(runsSection()).queryByText('Zico')).not.toBeInTheDocument());
    expect(deletes()).toEqual(['/autopilot/topics/t5']);
  });

  it('declining the question stops nothing', async () => {
    setup({runs: [aRun(5, 'running', {subject: 'Zico'})]});
    withDeleting();
    confirm.mockReturnValue(false);
    open();
    await loaded();

    await userEvent.click(within(runsSection()).getByRole('button', {name: 'Stop'}));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deletes()).toEqual([]);
    expect(within(runsSection()).getByText('Zico')).toBeInTheDocument();
  });

  it('removing a failed or skipped run from the list needs no question', async () => {
    setup({runs: [aRun(2, 'skipped', {subject: 'Shane Warne'}), aRun(1, 'failed', {subject: 'Niki Lauda', error: 'No credits'})]});
    withDeleting();
    open();
    await loaded();

    await userEvent.click(within(runsSection()).getByRole('button', {name: /^Remove Niki Lauda( (.*))? from the list$/}));
    await waitFor(() => expect(within(runsSection()).queryByText('Niki Lauda')).not.toBeInTheDocument());
    await userEvent.click(within(runsSection()).getByRole('button', {name: /^Remove Shane Warne( (.*))? from the list$/}));

    await waitFor(() => expect(screen.queryByRole('region', {name: 'Runs'})).not.toBeInTheDocument());
    expect(deletes()).toEqual(['/autopilot/topics/t1', '/autopilot/topics/t2']);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a Stop or removal that fails says so', async () => {
    setup({runs: [aRun(5, 'running', {subject: 'Zico'})]});
    api.on('DELETE /autopilot/topics/:id', () => apiError(500, 'internal_error', 'Something went wrong on our side. Please try again.'));
    open();
    await loaded();

    await userEvent.click(within(runsSection()).getByRole('button', {name: 'Stop'}));

    expect(await within(runsSection()).findByRole('alert')).toHaveTextContent('Something went wrong on our side. Please try again.');
    expect(within(runsSection()).getByText('Zico')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- polling

describe('autopilot: reading the state again', () => {
  async function openWithFakeClock() {
    vi.useFakeTimers({shouldAdvanceTime: true});
    open();
    await loaded();
    expect(reads()).toBe(1);
  }
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it.each(['running', 'publishing'] as const)('every 5 seconds while a run is %s', async (status) => {
    setup({runs: [aRun(5, status)]});
    await openWithFakeClock();

    await pass(4000);
    expect(reads()).toBe(1);
    await pass(1500);
    expect(reads()).toBe(2);
    await pass(5000);
    expect(reads()).toBe(3);
  });

  it.each([
    ['nothing has run', [] as AutopilotTopic[]],
    ['a Reel waits for approval', [waitingRun()]],
    ['every run has ended', [aRun(3, 'published', {url: 'https://youtube.com/shorts/abc'}), aRun(2, 'skipped'), aRun(1, 'failed', {error: 'x'})]],
  ])('only once a minute when %s', async (_name, runs) => {
    setup({runs, queue: [PELE]});
    await openWithFakeClock();

    await pass(31_000);
    expect(reads()).toBe(1);
    await pass(30_000);
    expect(reads()).toBe(2);
  });

  it('slows down when the run ends, and shows where it ended', async () => {
    setup({runs: [aRun(5, 'running', {subject: 'Zico'})]});
    await openWithFakeClock();

    server = {...server, runs: [aRun(5, 'awaiting_approval', {subject: 'Zico', title: 'Zico, the white Pelé', video: {url: '/media/r5.mp4', downloadUrl: '', durationSeconds: 30, sizeBytes: 1}})]};
    await pass(5500);
    expect(reads()).toBe(2);
    expect(within(waitingSection()).getByLabelText('Video about Zico')).toBeInTheDocument();

    await pass(20_000);
    expect(reads()).toBe(2);
  });

  it('speeds up when the daily run starts while the page is open', async () => {
    setup({settings: {enabled: true}, queue: [PELE]});
    await openWithFakeClock();

    server = {...server, queue: [], runs: [{...PELE, status: 'running', projectId: 'p1', runOn: '2026-11-28'}]};
    await pass(61_000);
    expect(reads()).toBe(2);
    expect(within(runsSection()).getByRole('listitem')).toHaveTextContent('Being made');
    await pass(5500);
    expect(reads()).toBe(3);
  });

  it('stops when the page is left', async () => {
    setup({runs: [aRun(5, 'running')]});
    vi.useFakeTimers({shouldAdvanceTime: true});
    const view = open();
    await loaded();
    view.unmount();

    await pass(20_000);
    expect(reads()).toBe(1);
  });
});

// ---------------------------------------------------------------- localHour

describe('localHour', () => {
  // The time zone of the test process (Node reads TZ again whenever it changes).
  const env = (globalThis as unknown as {process: {env: Record<string, string | undefined>}}).process.env;
  const zone = env.TZ;
  afterEach(() => {
    if (zone === undefined) delete env.TZ;
    else env.TZ = zone;
  });

  // Digits only, so the test doesn't depend on the machine's 12- or 24-hour habit.
  const clock = (text: string) => text.match(/\d{1,2}[:.]\d{2}/)?.[0];
  const hourOf = (text: string) => Number(clock(text)?.split(/[:.]/)[0]) % 12;
  const minutesOf = (text: string) => clock(text)?.split(/[:.]/)[1];

  it.each([
    ['UTC', 17, 5, '00'],
    ['UTC', 0, 0, '00'],
    ['Asia/Kolkata', 17, 10, '30'], // UTC+5:30, all year
    ['Asia/Kolkata', 20, 1, '30'], // past midnight there
    ['Asia/Tokyo', 17, 2, '00'], // UTC+9: the next morning
    ['Asia/Tokyo', 0, 9, '00'],
    ['America/Phoenix', 17, 10, '00'], // UTC-7, no summer time
    ['America/Phoenix', 3, 8, '00'], // the evening before
  ])('in %s, %i:00 UTC is shown as the local hour', (tz, utcHour, hour, minutes) => {
    env.TZ = tz;
    const shown = localHour(utcHour);
    expect(hourOf(shown), shown).toBe(hour % 12);
    expect(minutesOf(shown), shown).toBe(minutes);
  });

  it('gives a time for every hour of the day, each one different', () => {
    env.TZ = 'UTC';
    const all = Array.from({length: 24}, (_, h) => localHour(h));
    expect(all.every((t) => /\d{1,2}[:.]\d{2}/.test(t))).toBe(true);
    expect(new Set(all).size).toBe(24);
  });
});

// ---------------------------------------------------------------- the nav item

describe('autopilot: in the app shell', () => {
  it('the main navigation has Autopilot, between Projects and Settings, linking to the screen', async () => {
    api = installFakeApi();
    withBasics(api, {me: user({isAdmin: false})});
    openAt('/app', [{path: '/app', element: <AppShell />}]);

    const nav = await screen.findByRole('navigation', {name: 'Main'});
    const link = within(nav).getByRole('link', {name: 'Autopilot'});
    expect(link).toHaveAttribute('href', '/app/autopilot');
    expect(within(nav).getAllByRole('link').map((a) => a.textContent?.trim())).toEqual(['Home', 'Projects', 'Autopilot', 'Settings']);
    expect(link).not.toHaveAttribute('aria-current');
  });

  it('opening it from the navigation shows the page inside the shell, with the item marked current', async () => {
    setup({queue: [PELE]});
    openAt('/app', [
      {
        path: '/app/*',
        element: <AppShell />,
      },
    ]);
    const nav = await screen.findByRole('navigation', {name: 'Main'});
    fireEvent.click(within(nav).getByRole('link', {name: 'Autopilot'}));

    await waitFor(() => expect(within(nav).getByRole('link', {name: 'Autopilot'})).toHaveAttribute('aria-current', 'page'));
    expect(within(nav).getByRole('link', {name: 'Home'})).not.toHaveAttribute('aria-current');
  });
});

// ---------------------------------------------------------------- the quiz tab (docs/AUTOPILOT_QUIZ.md, L9-L11)

const QUIZ_SETTINGS: AutopilotSettings = {
  ...SETTINGS,
  runHoursUtc: [14],
  mix: {football: 100, f1: 0, cricket: 0},
  autoRefill: false,
  targetSeconds: 60,
  playlistTitle: 'Sports Quiz',
};

let quizServer: QuizState;

function setupQuiz(over: {settings?: Partial<AutopilotSettings>; runs?: AutopilotTopic[]; connected?: boolean} = {}) {
  setup({connected: over.connected});
  quizServer = {settings: {...QUIZ_SETTINGS, ...over.settings}, runs: over.runs ?? []};
  api.on('GET /autopilot/quiz', () => ({body: quizServer}));
  api.on('PATCH /autopilot/quiz', (req) => {
    quizServer = {...quizServer, settings: {...quizServer.settings, ...req.body}};
    return {body: quizServer};
  });
  api.on('POST /autopilot/quiz/run', () => {
    quizServer = {...quizServer, runs: [aRun(9, 'running', {subject: 'Football quiz', angle: 'The questions are being written.'}), ...quizServer.runs]};
    return {status: 202, body: quizServer};
  });
}

const openQuiz = () => openAt('/app/autopilot?tab=quiz', [{path: '/app/autopilot', element: <AutopilotPage />}]);
const quizPanel = () => screen.getByRole('complementary', {name: 'Quiz autopilot settings'});
const quizLoaded = () => screen.findByRole('complementary', {name: 'Quiz autopilot settings'});

describe('autopilot: the Legends and Quiz tabs', () => {
  it('opens on Legends; the Quiz tab shows the quiz settings without the queue', async () => {
    setupQuiz();
    open();
    await loaded();
    expect(screen.getByRole('tab', {name: 'Legends'})).toHaveAttribute('aria-selected', 'true');
    expect(api.calls('GET /autopilot/quiz')).toHaveLength(0);

    await userEvent.click(screen.getByRole('tab', {name: 'Quiz'}));
    await quizLoaded();
    expect(screen.getByRole('tab', {name: 'Quiz'})).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/three questions about legends, each with three options, a five-second countdown/)).toBeInTheDocument();
    expect(screen.queryByRole('region', {name: /Topic queue/})).not.toBeInTheDocument();
    expect(within(quizPanel()).getByRole('heading', {name: 'Quiz autopilot is off'})).toBeInTheDocument();
    expect(within(quizPanel()).getByLabelText('Daily time 1')).toHaveValue('14');
    expect(within(quizPanel()).getByRole('spinbutton', {name: 'Football'})).toHaveValue(100);
    expect(within(quizPanel()).getByLabelText('Playlist name')).toHaveValue('Sports Quiz');
    // Only the legends autopilot has the refill and the length.
    expect(within(quizPanel()).queryByText('Refill the queue automatically')).not.toBeInTheDocument();
    expect(within(quizPanel()).queryByRole('button', {name: '30 s'})).not.toBeInTheDocument();
    expect(screen.getByText(/No quizzes yet/)).toBeInTheDocument();
  });

  it('the quiz settings go to their own endpoint', async () => {
    setupQuiz();
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(quizPanel()).getByRole('button', {name: 'Turn on'}));
    await within(quizPanel()).findByRole('heading', {name: 'Quiz autopilot is on'});
    expect(within(quizPanel()).getByText(`One quiz a day, at ${localHour(14)} your time`)).toBeInTheDocument();
    await userEvent.click(within(quizPanel()).getByRole('button', {name: 'Fully automatic'}));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/a second AI checks each answer/i));
    expect(api.calls('PATCH /autopilot/quiz').map((r) => r.body)).toEqual([{enabled: true}, {mode: 'auto'}]);
    expect(patches()).toEqual([]);
  });

  it('Make a quiz now starts one and shows it; it can’t be pressed again while one is being made', async () => {
    setupQuiz();
    openQuiz();
    await quizLoaded();
    await userEvent.click(within(quizPanel()).getByRole('button', {name: /Make a quiz now/}));
    const runs = await screen.findByRole('region', {name: 'Runs'});
    expect(within(runs).getByText('Football quiz')).toBeInTheDocument();
    expect(within(runs).getByText('Being made')).toBeInTheDocument();
    expect(within(quizPanel()).getByRole('button', {name: /Make a quiz now/})).toBeDisabled();
    expect(within(quizPanel()).getByText('A quiz is being made.')).toBeInTheDocument();
    expect(api.calls('POST /autopilot/quiz/run')).toHaveLength(1);
  });

  it('a quiz waiting for approval can be published from the Quiz tab', async () => {
    setupQuiz({runs: [waitingRun({subject: 'Football quiz', title: 'Football legends quiz'})]});
    api.on('POST /autopilot/topics/:id/approve', () => {
      quizServer = {...quizServer, runs: quizServer.runs.map((r) => ({...r, status: 'publishing' as const}))};
      return {status: 202, body: server};
    });
    openQuiz();
    await quizLoaded();
    const waiting = waitingSection();
    expect(within(waiting).getByText('Football legends quiz')).toBeInTheDocument();
    await userEvent.click(within(waiting).getByRole('button', {name: 'Publish'}));
    // The answer is the legends state, so the quiz list is fetched again.
    await waitFor(() => expect(screen.queryByRole('region', {name: 'Waiting for you'})).not.toBeInTheDocument());
    expect(await within(await screen.findByRole('region', {name: 'Runs'})).findByText('Publishing')).toBeInTheDocument();
  });
});

describe('autopilot: the playlist', () => {
  it('renaming the playlist sends playlistTitle; an existing playlist has a link', async () => {
    setup({settings: {playlist: {id: 'PL1', url: 'https://www.youtube.com/playlist?list=PL1'}}});
    open();
    await loaded();
    expect(within(panel()).getByRole('link', {name: 'Open the playlist'})).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=PL1');
    const name = within(panel()).getByLabelText('Playlist name');
    expect(name).toHaveValue('Sports Legends');
    expect(within(panel()).queryByRole('button', {name: 'Save'})).not.toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, '  Legends of Sport ');
    await userEvent.click(within(panel()).getByRole('button', {name: 'Save'}));
    await waitFor(() => expect(patches()).toEqual([{playlistTitle: 'Legends of Sport'}]));
  });

  it('an empty name means no playlist', async () => {
    setup();
    open();
    await loaded();
    const name = within(panel()).getByLabelText('Playlist name');
    await userEvent.clear(name);
    await userEvent.click(within(panel()).getByRole('button', {name: 'Save'}));
    await waitFor(() => expect(patches()).toEqual([{playlistTitle: ''}]));
    expect(await within(panel()).findByText(/Empty: Shorts are added to no playlist/)).toBeInTheDocument();
  });

  it('a connection without the playlist permission is asked to reconnect, on both tabs', async () => {
    setupQuiz({settings: {playlistAllowed: false}});
    server = {...server, settings: {...server.settings, playlistAllowed: false}};
    open();
    await loaded();
    expect(within(panel()).getByText(/YouTube needs one more permission/)).toBeInTheDocument();
    expect(within(panel()).getByRole('link', {name: 'Reconnect YouTube'})).toHaveAttribute('href', '/app/settings?tab=youtube');
    await userEvent.click(screen.getByRole('tab', {name: 'Quiz'}));
    await quizLoaded();
    expect(within(quizPanel()).getByText(/YouTube needs one more permission/)).toBeInTheDocument();
  });

  it('with the permission, or with no channel, no reconnect notice', async () => {
    setup({connected: false, settings: {playlistAllowed: false}});
    open();
    await loaded();
    expect(within(panel()).queryByText(/YouTube needs one more permission/)).not.toBeInTheDocument();
  });
});

describe('the narrator (docs/AUTOPILOT_IDENTITY.md, I-1)', () => {
  it('is shown, saved trimmed with its line breaks, and only offers Save when changed', async () => {
    setup({settings: {narrator: 'A warm storyteller.'}});
    open();
    await loaded();
    const box = within(panel()).getByLabelText('Narrator');
    expect(box).toHaveValue('A warm storyteller.');
    expect(box).toHaveAttribute('maxLength', '500');
    expect(within(panel()).queryByRole('button', {name: 'Save'})).not.toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, '  Calm and proud.{enter}Signs off: see you at the next legend.  ');
    await userEvent.click(within(panel()).getByRole('button', {name: 'Save'}));
    await waitFor(() => expect(patches()).toEqual([{narrator: 'Calm and proud.\nSigns off: see you at the next legend.'}]));
    await waitFor(() => expect(within(panel()).queryByRole('button', {name: 'Save'})).not.toBeInTheDocument());
  });

  it('the quiz tab has no narrator', async () => {
    setupQuiz();
    openQuiz();
    await quizLoaded();
    expect(within(quizPanel()).queryByLabelText('Narrator')).not.toBeInTheDocument();
  });
});

describe('the narrator: edge cases (added by the Tester)', () => {
  const box = () => within(panel()).getByLabelText('Narrator');
  const saveButton = () => within(panel()).queryByRole('button', {name: 'Save'});

  it('spaces added around the saved text are not a change; emptying the box is, and clears it', async () => {
    setup({settings: {narrator: 'A warm storyteller.'}});
    open();
    await loaded();

    await userEvent.type(box(), '   ');
    await userEvent.type(box(), '{Home}  ');
    expect(saveButton()).not.toBeInTheDocument();

    await userEvent.clear(box());
    await userEvent.click(saveButton()!);
    await waitFor(() => expect(patches()).toEqual([{narrator: ''}]));
    await waitFor(() => expect(saveButton()).not.toBeInTheDocument());
    expect(box()).toHaveValue('');
  });

  it('an empty narrator, or a server that sends none, shows an empty box and no Save', async () => {
    setup({settings: {narrator: undefined}});
    open();
    await loaded();
    expect(box()).toHaveValue('');
    expect(box()).toHaveAttribute('placeholder', expect.stringMatching(/catchphrase/));
    expect(saveButton()).not.toBeInTheDocument();
  });

  it('a narrator the server refuses shows the reason and keeps what was typed', async () => {
    setup();
    api.on('PATCH /autopilot', () =>
      apiError(400, 'validation_error', 'Some details need another look.', {fields: {narrator: 'Use 500 characters or fewer'}}),
    );
    open();
    await loaded();

    await userEvent.type(box(), 'Calm and proud.');
    await userEvent.click(saveButton()!);

    expect(await within(panel()).findByRole('alert')).toHaveTextContent('Use 500 characters or fewer');
    expect(box()).toHaveValue('Calm and proud.');
    expect(saveButton()).toBeInTheDocument();
  });

  it('a narrator changed elsewhere is shown when the page reads the state again', async () => {
    setup({settings: {narrator: 'Old voice.'}, runs: [aRun(5, 'running')]});
    vi.useFakeTimers({shouldAdvanceTime: true});
    open();
    await loaded();
    expect(box()).toHaveValue('Old voice.');

    server = {...server, settings: {...server.settings, narrator: 'New voice, saved on another device.'}};
    await act(() => vi.advanceTimersByTimeAsync(5500));
    await waitFor(() => expect(reads()).toBe(2));

    // Like the playlist name: the box follows the saved text, and offers no Save that would put
    // the old text back.
    await waitFor(() => expect(box()).toHaveValue('New voice, saved on another device.'));
    expect(saveButton()).not.toBeInTheDocument();
  });
});


describe('autopilot: the watch numbers of published Shorts (I-7)', () => {
  const STATS = {
    views: 12345,
    likes: 410,
    comments: 37,
    engagedPercent: 68,
    watchedPercent: 74,
    watchedSeconds: 22,
    shares: 9,
    subscribersGained: 4,
    through: '2026-12-06',
    refreshedAt: '2026-12-07T06:35:00Z',
  };

  it('shows views, likes, comments and how much people watched', async () => {
    setup({runs: [aRun(1, 'published', {subject: 'Zico', url: 'https://youtu.be/x', stats: STATS})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText('12,345 views · 410 likes · 37 comments')).toBeInTheDocument();
    expect(runs.getByText('68% engaged · 74% watched on average (22 s) · 9 shares · 4 new subscribers')).toBeInTheDocument();
    expect(screen.queryByText(/one more permission/)).not.toBeInTheDocument();
  });

  it('says when the numbers will come', async () => {
    const early = {...STATS, engagedPercent: null, watchedPercent: null, watchedSeconds: null, shares: null, subscribersGained: null, through: null};
    setup({runs: [aRun(1, 'published', {stats: null}), aRun(2, 'published', {stats: early})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText('No numbers yet: they are read from YouTube every 6 hours.')).toBeInTheDocument();
    expect(runs.getByText('Watch numbers come 2 to 3 days after posting.')).toBeInTheDocument();
  });

  it('asks an older connection to reconnect, and shows the numbers it has', async () => {
    const basic = {...STATS, engagedPercent: null, watchedPercent: null, watchedSeconds: null, shares: null, subscribersGained: null, through: null};
    setup({settings: {statsAllowed: false}, runs: [aRun(1, 'published', {stats: basic})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText(/To see how much of each Short people watch, YouTube needs one more permission/)).toBeInTheDocument();
    expect(runs.getByRole('link', {name: 'Reconnect YouTube'})).toHaveAttribute('href', '/app/settings?tab=youtube');
    expect(runs.getByText('12,345 views · 410 likes · 37 comments')).toBeInTheDocument();
    expect(runs.queryByText(/2 to 3 days/)).not.toBeInTheDocument();
  });

  it('runs that are not published show no numbers', async () => {
    setup({runs: [aRun(1, 'failed', {error: 'Old'}), aRun(2, 'skipped')]});
    open();
    await loaded();
    expect(within(runsSection()).queryByText(/views|No numbers yet/)).not.toBeInTheDocument();
    expect(screen.queryByText(/one more permission/)).not.toBeInTheDocument();
  });

  it('hidden likes are left out', async () => {
    setup({runs: [aRun(1, 'published', {stats: {...STATS, likes: null}})]});
    open();
    await loaded();
    expect(within(runsSection()).getByText('12,345 views · 37 comments')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- added by the Tester: the watch numbers (I-7)

describe('autopilot: the watch numbers, edge cases (added by the Tester)', () => {
  const FULL = {
    views: 1234567,
    likes: 0,
    comments: 1000,
    engagedPercent: 0,
    watchedPercent: 112,
    watchedSeconds: null,
    shares: 0,
    subscribersGained: 0,
    through: '2026-12-06',
    refreshedAt: '2026-12-07T06:35:00Z',
  };
  const BASIC = {...FULL, views: 5, likes: 3, comments: 0, engagedPercent: null, watchedPercent: null, watchedSeconds: null, shares: null, subscribersGained: null, through: null};
  const notice = () => screen.queryByText(/YouTube needs one more permission/);

  it('formats large numbers with separators and keeps zeros for views, likes and comments', async () => {
    setup({runs: [aRun(1, 'published', {stats: FULL})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText('1,234,567 views · 0 likes · 1,000 comments')).toBeInTheDocument();
    // No seconds: no "(… s)"; zero shares and subscribers are left out.
    expect(runs.getByText('0% engaged · 112% watched on average')).toBeInTheDocument();
    expect(runs.queryByText(/shares|new subscribers/)).not.toBeInTheDocument();
    expect(runs.queryByText(/2 to 3 days/)).not.toBeInTheDocument();
  });

  it('only the views known: the other counts are left out, with the 2 to 3 days line', async () => {
    setup({runs: [aRun(1, 'published', {stats: {...BASIC, likes: null, comments: null}})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText('5 views')).toBeInTheDocument();
    expect(runs.getByText('Watch numbers come 2 to 3 days after posting.')).toBeInTheDocument();
  });

  it('a backend without statsAllowed is treated as allowed: no reconnect notice', async () => {
    setup({settings: {statsAllowed: undefined}, runs: [aRun(1, 'published', {stats: BASIC})]});
    open();
    await loaded();
    expect(within(runsSection()).getByText('Watch numbers come 2 to 3 days after posting.')).toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
  });

  it.each([
    ['no channel', false as const],
    ['a channel that needs reconnecting', 'expired' as const],
  ])('with %s: no reconnect notice and no "2 to 3 days" promise, the numbers it has still show', async (_name, connected) => {
    setup({connected, settings: {statsAllowed: false}, runs: [aRun(1, 'published', {stats: BASIC})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText('5 views · 3 likes · 0 comments')).toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
    expect(runs.queryByText(/2 to 3 days/)).not.toBeInTheDocument();
  });

  it('without the permission but nothing published yet: no reconnect notice', async () => {
    setup({settings: {statsAllowed: false}, runs: [aRun(1, 'failed', {error: 'Old'}), aRun(2, 'skipped'), aRun(3, 'running')]});
    open();
    await loaded();
    expect(screen.getByRole('region', {name: 'Runs'})).toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
  });

  it('the reconnect notice shows once, above the runs, however many are published', async () => {
    setup({settings: {statsAllowed: false}, runs: [aRun(1, 'published', {stats: BASIC}), aRun(2, 'published', {stats: null}), aRun(3, 'failed', {error: 'Old'})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getAllByText(/YouTube needs one more permission/)).toHaveLength(1);
    expect(runs.getByText(/No numbers yet/)).toBeInTheDocument(); // the run not fetched yet
    const list = runs.getByRole('list');
    const text = runs.getByText(/YouTube needs one more permission/);
    expect(text.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the quiz tab shows its runs’ numbers and the reconnect notice too', async () => {
    setupQuiz({settings: {statsAllowed: false}, runs: [aRun(4, 'published', {subject: 'Football quiz', stats: {...BASIC, views: 2500}})]});
    openQuiz();
    await quizLoaded();
    const runs = within(runsSection());
    expect(runs.getByText('2,500 views · 3 likes · 0 comments')).toBeInTheDocument();
    expect(runs.getByRole('link', {name: 'Reconnect YouTube'})).toHaveAttribute('href', '/app/settings?tab=youtube');
  });

  it('the quiz tab with the permission shows the watch numbers and no notice', async () => {
    setupQuiz({runs: [aRun(4, 'published', {subject: 'Football quiz', stats: {...FULL, watchedSeconds: 41, shares: 2, subscribersGained: 3}})]});
    openQuiz();
    await quizLoaded();
    expect(within(runsSection()).getByText('0% engaged · 112% watched on average (41 s) · 2 shares · 3 new subscribers')).toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
  });
});

describe('autopilot: the watch numbers, wording (added by the Tester)', () => {
  it('one of a thing is written in the singular', async () => {
    const one = {views: 1, likes: 1, comments: 1, engagedPercent: 50, watchedPercent: 60, watchedSeconds: 1, shares: 1, subscribersGained: 1, through: '2026-12-06', refreshedAt: '2026-12-07T06:35:00Z'};
    setup({runs: [aRun(1, 'published', {stats: one})]});
    open();
    await loaded();
    const runs = within(runsSection());
    expect(runs.getByText('1 view · 1 like · 1 comment')).toBeInTheDocument();
    expect(runs.getByText('50% engaged · 60% watched on average (1 s) · 1 share · 1 new subscriber')).toBeInTheDocument();
  });
});
