import {Thumbnail} from '@remotion/player';
import {cleanup, render, screen} from '@testing-library/react';
import {describe, expect, it} from 'vitest';
import {SceneView} from './Scene';
import {END_SECONDS, endCardFrom, NAME_SECONDS} from './Signature';
import type {QuizPart, SignaturePart, TimelineScene} from './types';

// The channel's visual signature (docs/AUTOPILOT_IDENTITY.md, I-4), drawn by the renderer's own
// files (the preview uses the same ones, see sync.test.ts). Each test draws one scene at one frame
// with Remotion's Thumbnail and reads what a viewer would see on that frame.
// Added by the Tester (autopilot identity, I-4).

const FPS = 30;
const FOLLOW = 'Follow for a new legend every day';

function scene(durationInFrames: number, signature?: SignaturePart, over: Partial<TimelineScene> = {}): TimelineScene {
  return {
    id: 's1',
    startFrame: 0,
    durationInFrames,
    mood: 'calm',
    onScreenText: 'THE RECORD',
    visual: {kind: 'image', src: '', durationSeconds: null, motion: 'zoom-in'},
    voice: {src: '', durationSeconds: null},
    words: [],
    ...(signature ? {signature} : {}),
    ...over,
  };
}

const NAME: SignaturePart = {kind: 'name', name: 'Lionel Messi', year: '2012', channel: 'Legends Daily'};
const END: SignaturePart = {kind: 'end', channel: 'Legends Daily'};

function at(s: TimelineScene, frame: number) {
  const Drawn = () => <SceneView scene={s} fps={FPS} voiceVolume={1} showCaptions={false} captionStyle="bold-pop" />;
  return render(
    <Thumbnail
      component={Drawn}
      compositionWidth={1080}
      compositionHeight={1920}
      durationInFrames={s.durationInFrames}
      fps={FPS}
      frameToDisplay={frame}
      style={{width: 270, height: 480}}
    />,
  );
}

describe('the name card (scene 1)', () => {
  it('is there on the very first frame (the thumbnail) with the name, year and channel', () => {
    at(scene(150, NAME), 0);
    expect(screen.getByText('Lionel Messi')).toBeInTheDocument();
    expect(screen.getByText('2012 · LEGENDS DAILY')).toBeInTheDocument();
    // The name card does not hide the scene's own on-screen text.
    expect(screen.getByText('THE RECORD')).toBeInTheDocument();
  });

  it('is gone after 4 seconds on a long scene, and the on-screen text stays', () => {
    const s = scene(300, NAME);
    at(s, NAME_SECONDS * FPS - 1);
    expect(screen.getByText('Lionel Messi')).toBeInTheDocument();
    cleanup();
    at(s, NAME_SECONDS * FPS);
    expect(screen.queryByText('Lionel Messi')).toBeNull();
    expect(screen.getByText('THE RECORD')).toBeInTheDocument();
  });

  it('on a scene shorter than 4 seconds, stays until the last frame of the scene', () => {
    const s = scene(60, NAME);
    at(s, 59);
    expect(screen.getByText('Lionel Messi')).toBeInTheDocument();
  });

  it('shows only what it has: no year, no channel, or neither', () => {
    at(scene(150, {...NAME, year: ''}), 0);
    expect(screen.getByText('LEGENDS DAILY')).toBeInTheDocument();
    cleanup();
    at(scene(150, {...NAME, channel: ''}), 0);
    expect(screen.getByText('2012')).toBeInTheDocument();
    cleanup();
    const {container} = at(scene(150, {...NAME, year: '', channel: ''}), 0);
    expect(screen.getByText('Lionel Messi')).toBeInTheDocument();
    expect(container.textContent).not.toContain('·');
  });

  it('shows a channel name with special characters as text, upper-cased', () => {
    at(scene(150, {...NAME, channel: '<b>Tom & Jerry’s</b> "Légendes" ⚽'}), 0);
    expect(screen.getByText('2012 · <B>TOM & JERRY’S</B> "LÉGENDES" ⚽')).toBeInTheDocument();
    expect(document.querySelector('b')).toBeNull();
  });

  it('draws a one-scene Reel with only the name card, and keeps its on-screen text', () => {
    at(scene(90, NAME), 89);
    expect(screen.getByText('Lionel Messi')).toBeInTheDocument();
    expect(screen.getByText('THE RECORD')).toBeInTheDocument();
    expect(screen.queryByText(FOLLOW)).toBeNull();
  });
});

describe('the end card (last scene)', () => {
  it('starts 3 seconds before the end and takes the on-screen text’s place only then', () => {
    const s = scene(240, END);
    const from = endCardFrom(FPS, 240);
    expect(from).toBe(240 - END_SECONDS * FPS);
    at(s, from - 1);
    expect(screen.getByText('THE RECORD')).toBeInTheDocument();
    expect(screen.queryByText(FOLLOW)).toBeNull();
    cleanup();
    at(s, from);
    expect(screen.getByText(FOLLOW)).toBeInTheDocument();
    expect(screen.getByText('LEGENDS DAILY')).toBeInTheDocument();
    expect(screen.queryByText('THE RECORD')).toBeNull();
    cleanup();
    at(s, 239);
    expect(screen.getByText(FOLLOW)).toBeInTheDocument();
    expect(screen.queryByText('THE RECORD')).toBeNull();
  });

  it('on a scene shorter than 3 seconds, shows for the whole scene and the on-screen text never shows', () => {
    const s = scene(45, END);
    expect(endCardFrom(FPS, 45)).toBe(0);
    for (const frame of [0, 44]) {
      cleanup();
      at(s, frame);
      expect(screen.getByText(FOLLOW)).toBeInTheDocument();
      expect(screen.queryByText('THE RECORD')).toBeNull();
    }
  });

  it('without a channel shows only the follow line', () => {
    const {container} = at(scene(150, {kind: 'end', channel: ''}), 149);
    expect(screen.getByText(FOLLOW)).toBeInTheDocument();
    expect(container.textContent).not.toContain('HALL');
  });

  it('keeps the captions running under it', () => {
    const words = [{text: 'goodbye', start: 0, end: 5}];
    const s = scene(150, END, {words});
    const Drawn = () => <SceneView scene={s} fps={FPS} voiceVolume={1} showCaptions captionStyle="bold-pop" />;
    render(
      <Thumbnail component={Drawn} compositionWidth={1080} compositionHeight={1920} durationInFrames={150} fps={FPS} frameToDisplay={140} />,
    );
    expect(screen.getByText(FOLLOW)).toBeInTheDocument();
    expect(screen.getByText(/goodbye/i)).toBeInTheDocument();
  });
});

describe('scenes without a signature', () => {
  it('a middle scene keeps its on-screen text to the end and shows no card', () => {
    at(scene(150), 149);
    expect(screen.getByText('THE RECORD')).toBeInTheDocument();
    expect(screen.queryByText(FOLLOW)).toBeNull();
  });

  it('a quiz scene never draws a signature, even if one is sent', () => {
    const quiz: QuizPart = {kind: 'outro', title: 'Football quiz', total: 3};
    const {container} = at(scene(150, END, {quiz}), 149);
    expect(container.textContent).not.toContain(FOLLOW);
  });
});
