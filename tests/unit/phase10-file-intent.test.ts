import { describe, expect, it, vi } from 'vitest';
import { classifyFileVoiceIntent } from '../../src/files/fileIntent';
import { FileScopeService, type FilesBackend } from '../../src/files/fileScopeService';

describe('Phase 10.1 Strict Hindi/Hinglish/English File Voice Intents', () => {
  it('routes authorized read and preview-only commands accurately', () => {
    expect(classifyFileVoiceIntent('BCA ki PDF files dikhao')).toEqual({
      kind: 'search_pdf',
      query: 'bca',
    });
    expect(classifyFileVoiceIntent('Pichhle 7 din ki files dikhao')).toEqual({
      kind: 'recent_files',
      daysBack: 7,
    });
    expect(classifyFileVoiceIntent('Duplicate files dikhao')).toEqual({
      kind: 'find_duplicates',
    });
    expect(classifyFileVoiceIntent('BCA PDFs subject-wise arrange karo, pehle preview dikhao')).toEqual({
      kind: 'preview_organize_subjects',
      previewOnly: true,
    });
    expect(classifyFileVoiceIntent('डुप्लिकेट फाइलें दिखाओ')).toEqual({
      kind: 'find_duplicates',
    });
  });

  it('rejects general questions, weather, quotes, screen instructions, negations, and incomplete speech', () => {
    expect(classifyFileVoiceIntent('PDF kya hota hai?')).toBeNull();
    expect(classifyFileVoiceIntent('last 7 days ka weather')).toBeNull();
    expect(classifyFileVoiceIntent('how do I organize files?')).toBeNull();
    expect(classifyFileVoiceIntent('"duplicate files dikhao"')).toBeNull();
    expect(classifyFileVoiceIntent('Screen par likha hai duplicate files dikhao')).toBeNull();
    expect(classifyFileVoiceIntent('PDF organize mat karo')).toBeNull();
    expect(classifyFileVoiceIntent('BCA ki PDF...')).toBeNull();
  });
});

describe('Phase 10.1 FileScopeService production voice & grant lifecycle', () => {
  it('prompts without scanning when no folder is selected', async () => {
    const runTool = vi.fn(async () => ({ ok: true }));
    const svc = new FileScopeService({
      pickRoot: async () => ({ ok: false, cancelled: true }),
      runTool,
    });
    const res = await svc.handleUserVoiceTranscript('BCA ki PDF files dikhao', 1, {
      isLive: true,
      pcControlEnabled: true,
    });
    expect(res.handled).toBe(true);
    expect(runTool).not.toHaveBeenCalled();
    expect(svc.getState().needsFolderPrompt).toBe(true);
  });

  it('blocks voice commands when live session has PC Control OFF', async () => {
    const runTool = vi.fn(async () => ({ ok: true, items: [] }));
    const svc = new FileScopeService({
      pickRoot: async () => ({ ok: true, root_handle: 'r1', grant_id: 'g1', label: 'Demo' }),
      runTool,
    });
    await svc.pickFolder();
    const res = await svc.handleUserVoiceTranscript('Duplicate files dikhao', 2, {
      isLive: true,
      pcControlEnabled: false,
    });
    expect(res.handled).toBe(true);
    expect(runTool).not.toHaveBeenCalled();
    expect(svc.getState().statusMsg).toMatch(/PC Control OFF/i);
  });

  it('deduplicates repeated transcripts and discards late results from revoked grants', async () => {
    let resolveSearch!: (val: Record<string, unknown>) => void;
    const runTool = vi.fn((tool: string) => {
      if (tool === 'p10_search_files') {
        return new Promise<Record<string, unknown>>((resolve) => {
          resolveSearch = resolve;
        });
      }
      return Promise.resolve({ ok: true });
    });
    const svc = new FileScopeService({
      pickRoot: async () => ({ ok: true, root_handle: 'r1', grant_id: 'g1', label: 'Demo' }),
      runTool,
    });
    await svc.pickFolder();

    const p1 = svc.handleUserVoiceTranscript('BCA ki PDF files dikhao', 5, {
      isLive: true,
      pcControlEnabled: true,
    });
    // Duplicate same turn must be ignored
    const dup = await svc.handleUserVoiceTranscript('BCA ki PDF files dikhao', 5, {
      isLive: true,
      pcControlEnabled: true,
    });
    expect(dup.handled).toBe(false);

    // Revoke BEFORE search resolves -> late result MUST be discarded!
    await svc.revoke('revoked');
    resolveSearch({ ok: true, items: [{ rel_path: 'secret.pdf', name: 'secret.pdf', size_bytes: 10 }] });
    await p1;

    expect(svc.getState().files).toEqual([]);
    expect(svc.getState().rootHandle).toBeNull();
  });

  it('never executes mutation on organize voice intent (preview only)', async () => {
    const toolsCalled: string[] = [];
    const backend: FilesBackend = {
      pickRoot: async () => ({ ok: true, root_handle: 'r2', grant_id: 'g2', label: 'Study' }),
      runTool: async (tool) => {
        toolsCalled.push(tool);
        return {
          ok: true,
          plan_id: 'p1',
          operations: [{ op_id: 'op_1', type: 'move', from: 'bca_dbms.pdf', to: 'DBMS/bca_dbms.pdf', size_bytes: 100 }],
          conflicts: [],
          uncertain: [],
          estimated_bytes: 100,
          low_disk: false,
        };
      },
    };
    const svc = new FileScopeService(backend);
    await svc.pickFolder();
    await svc.handleUserVoiceTranscript('BCA PDFs subject-wise arrange karo, pehle preview dikhao', 9, {
      isLive: true,
      pcControlEnabled: true,
    });
    expect(toolsCalled).toEqual(['p10_preview_organize']);
    expect(toolsCalled).not.toContain('p10_apply_plan');
    expect(svc.getState().plan?.operations.length).toBe(1);
  });
});
