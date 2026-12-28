import { describe, expect, it, vi } from 'vitest';
import { LiveSession } from '../../src/LiveSession';
import type { ServerRelayMessage } from '../../src/types';

function setup() {
  const speak = vi.fn(async () => ({ available: true, ok: true, spoken: true, voiceName: 'test' }));
  const pcm = vi.fn();
  const session = new LiveSession({ wsUrl: 'ws://localhost', speakLocalText: speak, stopLocalSpeech: () => true });
  const player = { enqueuePcm16: pcm, interrupt: vi.fn() };
  Object.assign(session, { player, setupConfirmed: true });
  session.state.setOnlineFirst(true);
  const send = (msg: ServerRelayMessage) => session['handleRelayMessage'](msg, session.state.getGeneration());
  const caption = { type: 'caption', speaker: 'naina', turnKey: 'a', text: 'Namaste', final: true } as const;
  return { session, send, speak, pcm, caption };
}
describe('Online speaker playback', () => {
  it('speaks completed ordinary replies once with memory speech disabled', () => {
    const { send, speak, caption } = setup();
    send({ ...caption, speakLocal: true, final: false });
    expect(speak).not.toHaveBeenCalled();
    send({ ...caption, speakLocal: true });
    send({ ...caption, speakLocal: true });
    expect(speak).toHaveBeenCalledTimes(1);
  });
  it('waits for the audio stream before using Windows voice', () => {
    const { send, speak, caption } = setup();
    send({ ...caption, liveTranscript: true });
    expect(speak).not.toHaveBeenCalled();
    send({ type: 'turn_complete' });
    send({ type: 'turn_complete' });
    expect(speak).toHaveBeenCalledTimes(1);
  });
  it('never echoes a Gemini audio reply', () => {
    const { send, speak, caption, pcm } = setup();
    send({ ...caption, liveTranscript: true });
    send({ type: 'audio', data: 'AAAAAA==', mimeType: 'audio/pcm;rate=24000' });
    send({ type: 'turn_complete' });
    expect(pcm).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();
  });
  it('discards interrupted speech', () => {
    const { send, speak, caption } = setup();
    send({ ...caption, liveTranscript: true });
    send({ type: 'interrupted' });
    send({ type: 'turn_complete' });
    expect(speak).not.toHaveBeenCalled();
  });
  it('silences both the live and the standalone voice player', () => {
    const { session } = setup();
    const local = { setOutputMuted: vi.fn(), interrupt: vi.fn() };
    Object.assign(session, { localPlayer: local });
    session.setOutputMuted(true);
    expect(local.setOutputMuted).toHaveBeenCalledWith(true);
    expect(local.interrupt).toHaveBeenCalledOnce();
    session.setOutputMuted(false);
    expect(local.setOutputMuted).toHaveBeenLastCalledWith(false);
  });
  it('respects speaker mute and opt-in memory speech', () => {
    const { send, speak, caption, session } = setup();
    send({ ...caption, kind: 'memory_recall', speakLocal: true });
    session.state.setOutputMuted(true);
    send({ ...caption, turnKey: 'b', speakLocal: true });
    expect(speak).not.toHaveBeenCalled();
  });
});
