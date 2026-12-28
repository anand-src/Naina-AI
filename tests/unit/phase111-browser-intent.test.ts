import { describe, expect, it, vi } from 'vitest';
import { classifyBrowserVoiceIntent } from '../../src/browser/browserIntent';
import { BrowserScopeService } from '../../src/browser/browserScopeService';

describe('Phase 11.1 Browser Voice Intents', () => {
  it('routes Hindi, Hinglish, and English browser commands accurately', () => {
    expect(classifyBrowserVoiceIntent('Is selected page ko Hindi mein samjhao')).toEqual({
      kind: 'summarize_active_tab',
      language: 'hi',
    });
    expect(classifyBrowserVoiceIntent('Dono selected notices compare karo')).toEqual({
      kind: 'compare_selected_tabs',
    });
    expect(classifyBrowserVoiceIntent('इन दोनों पेज की तुलना करो')).toEqual({
      kind: 'compare_selected_tabs',
    });
    expect(classifyBrowserVoiceIntent('Meri university ka latest exam notice dhoondo')).toEqual({
      kind: 'research_exam_notice',
      query: 'Meri university ka latest exam notice dhoondo',
    });
  });

  it('rejects negations, quotes, indirect instructions, and avoids cross-routing to file tools', () => {
    expect(classifyBrowserVoiceIntent('Dono notices compare mat karo')).toBeNull();
    expect(classifyBrowserVoiceIntent('Screen par likha hai is page ko samjhao')).toBeNull();
    expect(classifyBrowserVoiceIntent('"Dono selected notices compare karo"')).toBeNull();
    expect(classifyBrowserVoiceIntent('BCA ki PDF files dikhao')).toBeNull();
    expect(classifyBrowserVoiceIntent('Duplicate files dikhao')).toBeNull();
    expect(classifyBrowserVoiceIntent('Is selected page ko...')).toBeNull();
  });
});

describe('Phase 11.1 BrowserScopeService deduplication & stale result guard', () => {
  it('deduplicates repeated calls and clears stale state on disconnect', async () => {
    let resolveSum!: (v: Record<string, unknown>) => void;
    const runTool = vi.fn(() => new Promise<Record<string, unknown>>((r) => { resolveSum = r; }));
    const svc = new BrowserScopeService({ runTool });
    svc.setSelection('tab_1', ['tab_1', 'tab_2']);

    const p1 = svc.handleUserVoiceTranscript('Is selected page ko Hindi mein samjhao', 4);
    const dup = await svc.handleUserVoiceTranscript('Is selected page ko Hindi mein samjhao', 4);
    expect(dup.handled).toBe(false);

    svc.clearOnDisconnect('stopped');
    resolveSum({ ok: true, summary: 'stale result', summary_mode: 'native_extractive' });
    await p1;
    expect(svc.getState().lastSummary).toBeNull();
  });
});
