import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UserIntentGate } from '../../server/tools/UserIntentGate.mjs';
import { LiveSession } from '../../src/LiveSession';

describe('Audit v0.1.34 regressions', () => {
  it('supports Hindi, Hinglish, and English routine window/app/volume/brightness commands', () => {
    const cases: Array<[string, string]> = [
      ['Brave kholo', 'open_app'],
      ['ब्रेव खोलो', 'open_app'],
      ['व्हाट्सएप खोलो', 'open_app'],
      ['कैलकुलेटर खोलो', 'open_app'],
      ['File Explorer kholo', 'open_app'],
      ['वॉल्यूम 40 कर दो', 'set_volume'],
      ['ब्राइटनेस कम करो', 'decrease_brightness'],
      ['क्रोम मैक्सिमाइज करो', 'maximize_window'],
      ['Chrome window minimize karo', 'minimize_window'],
      ['Brave aur Chrome side by side lagao', 'arrange_split_screen'],
    ];
    for (const [text, expectedTool] of cases) {
      const gate = new UserIntentGate();
      gate.recordFinalizedCommand(text);
      const plan = gate.planRoutineClauses(text);
      expect(plan.actionableClauses.map((c) => c.tool)).toContain(expectedTool);
    }
  });

  it('requests renderAudio WAV synthesis on speakOfflineLocalText for audio-synced lip movement', async () => {
    const calls: Array<{ text: string; options: Record<string, unknown> }> = [];
    const wavPayloads: number[] = [];
    const session = new LiveSession({
      createPlayer: (() => ({
        setOutputMuted: () => {},
        prime: async () => {},
        enqueueWav: async (buf: ArrayBuffer) => {
          wavPayloads.push(buf.byteLength);
        },
        readMouth: () => ({ open: 0, round: 0, wide: 0, viseme: 'rest' as const }),
        dispose: async () => {},
      })) as unknown as NonNullable<ConstructorParameters<typeof LiveSession>[0]>['createPlayer'],
      speakLocalText: async (text, options = {}) => {
        calls.push({ text, options });
        return {
          ok: true,
          spoken: false,
          available: true,
          voiceName: 'Microsoft Heera',
          audioWavBase64: Buffer.from('RIFFtest').toString('base64'),
        };
      },
    });
    const res = await session.speakOfflineLocalText('Namaste, test.', { lang: 'hinglish', requestId: 'r1' });
    expect(res.ok).toBe(true);
    expect(calls[0]?.options?.renderAudio).toBe(true);
    expect(wavPayloads.length).toBe(1);
    expect(wavPayloads[0]).toBeGreaterThan(0);
  });

  it('keeps stage-caption anchored inside voice-dock immediately above halo-controls and centered over Naina torso', () => {
    const comp = fs.readFileSync(path.resolve('src/components/Companion.tsx'), 'utf8');
    const nightCss = fs.readFileSync(path.resolve('src/night.css'), 'utf8');
    const dockIdx = comp.indexOf('<div className="voice-dock">');
    const capIdx = comp.indexOf('{stageCaption}');
    const waveIdx = comp.indexOf('<RibbonWaveform');
    expect(dockIdx).toBeGreaterThan(-1);
    expect(capIdx).toBeGreaterThan(dockIdx);
    expect(capIdx).toBeLessThan(waveIdx);
    expect(nightCss).toContain('left:36vw');
    expect(nightCss).not.toContain('.workspace.twilight.night .stage .voice-dock{transform:none!important}');
  });
});
