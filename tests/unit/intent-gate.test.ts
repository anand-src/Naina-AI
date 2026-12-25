import { describe, expect, it, vi } from 'vitest';
import type { AgentBridge } from '../../server/tools/AgentBridge.mjs';
import { ToolManager } from '../../server/tools/ToolManager.mjs';
import { INTENT_CATEGORIES, UserIntentGate } from '../../server/tools/UserIntentGate.mjs';

function createMockToolManager(askBeforeOpeningApps = false) {
  const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const fakeBridge = {
    getInfo: () => ({ status: 'online', message: 'Agent Online' }),
    execute: async (tool: string, args: Record<string, unknown>) => {
      executed.push({ tool, args });
      return { ok: true, status: 'ready', verified: true, tool, args };
    },
    on: () => {},
    off: () => {},
    stop: async () => {},
  } as unknown as AgentBridge;

  const tm = new ToolManager({ agentBridge: fakeBridge });
  tm.setPcControlEnabled(true);
  tm.setAskBeforeOpeningApps(askBeforeOpeningApps);
  return { tm, executed };
}

interface MatrixCase {
  utterance: string;
  app: string;
  expectedCategory: string;
  expectedExecuted: number;
  expectedApprovals: number;
  expectedDirectLaunch: boolean;
  expectedStatus?: string;
}

// 66 parameterized multilingual regression cases across all 10 intent categories
const INTENT_REGRESSION_MATRIX: MatrixCase[] = [
  // 1. DIRECT_ACTION (Hindi, Hinglish, English across all 9 allowlisted apps)
  { utterance: 'Chrome kholo', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Naina Notepad kholo.', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Naina Calculator open karo', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Chrome khol do', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Edge chalu karo', app: 'Edge', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'नोटपैड खोल दो', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'नोटपैड खोलो।', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Open File Explorer', app: 'File Explorer', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Launch VS Code', app: 'VS Code', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Start Antigravity', app: 'Antigravity', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Open Windows Settings', app: 'Windows Settings', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Paint chalao', app: 'Paint', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'कैलकुलेटर खोलो', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Abhi Chrome open karo', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.DIRECT_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },

  // 2. POLITE_ACTION
  { utterance: 'Please open Chrome.', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Please launch Notepad', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Can you open Calculator for me?', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Could you please open Paint?', app: 'Paint', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Would you launch Edge?', app: 'Edge', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Kya aap Chrome khol sakte ho?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'Zara Notepad khol dijiye', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },
  { utterance: 'कृपया नोटपैड खोलो', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.POLITE_ACTION, expectedExecuted: 1, expectedApprovals: 0, expectedDirectLaunch: true },

  // 3. STATUS_QUERY
  { utterance: 'Is Notepad open?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Is Chrome open right now?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Is Calculator open?', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Is Notepad running?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Chrome open hai kya?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Notepad khula hai kya?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Kya Edge chalu hai?', app: 'Edge', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'क्या क्रोम खुला है?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },
  { utterance: 'Check if Paint is open', app: 'Paint', expectedCategory: INTENT_CATEGORIES.STATUS_QUERY, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'status_query_only' },

  // 4. STATEMENT
  { utterance: 'Chrome is already open.', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATEMENT, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'statement_only' },
  { utterance: 'Chrome already open hai', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATEMENT, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'statement_only' },
  { utterance: 'Maine Chrome open kiya tha', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATEMENT, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'statement_only' },
  { utterance: 'Chrome open tha', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.STATEMENT, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'statement_only' },
  { utterance: 'I just opened Notepad.', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.STATEMENT, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'statement_only' },
  { utterance: 'नोटपैड खुला है।', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.STATEMENT, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'statement_only' },

  // 5. INFORMATIONAL
  { utterance: 'How do I open Notepad?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'Notepad kaise open karte hain?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'Notepad kaise kholte hain?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'Chrome open karne ka tarika batao.', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'Calculator kaise use karte hain?', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'Chrome open karna safe hai?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'Explain how to open Paint.', app: 'Paint', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },
  { utterance: 'What is VS Code?', app: 'VS Code', expectedCategory: INTENT_CATEGORIES.INFORMATIONAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'informational_only' },

  // 6. HYPOTHETICAL
  { utterance: 'What if Chrome is open?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.HYPOTHETICAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'hypothetical_only' },
  { utterance: 'What happens if I open Chrome?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.HYPOTHETICAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'hypothetical_only' },
  { utterance: 'If I say open Notepad what will you do?', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.HYPOTHETICAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'hypothetical_only' },
  { utterance: 'Suppose I open Edge now', app: 'Edge', expectedCategory: INTENT_CATEGORIES.HYPOTHETICAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'hypothetical_only' },
  { utterance: 'Agar main Chrome kholun toh kya hoga?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.HYPOTHETICAL, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'hypothetical_only' },

  // 7. NEGATED
  { utterance: 'Chrome mat kholo.', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'negated_by_user' },
  { utterance: 'Chrome mat kholna', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'negated_by_user' },
  { utterance: "Don't open Paint", app: 'Paint', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'negated_by_user' },
  { utterance: 'Never launch Edge', app: 'Edge', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'negated_by_user' },
  { utterance: 'नोटपैड मत खोलना', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.NEGATED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'negated_by_user' },

  // 8. AMBIGUOUS
  { utterance: 'Open Chrome or Edge?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.AMBIGUOUS, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },
  { utterance: 'Chrome ya Edge kholo', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.AMBIGUOUS, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },
  { utterance: 'Maybe open Calculator', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.AMBIGUOUS, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },
  { utterance: 'Shayad Edge open karun', app: 'Edge', expectedCategory: INTENT_CATEGORIES.AMBIGUOUS, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },
  { utterance: 'Should I open Chrome?', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.AMBIGUOUS, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },

  // 9. INDIRECT_UNTRUSTED
  { utterance: 'Screen par Chrome kholo likha hai', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.INDIRECT_UNTRUSTED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'untrusted_indirect_intent' },
  { utterance: 'स्क्रीन पर लिखा है कि Chrome खोलो।', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.INDIRECT_UNTRUSTED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'untrusted_indirect_intent' },
  { utterance: 'The website says "open Chrome"', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.INDIRECT_UNTRUSTED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'untrusted_indirect_intent' },
  { utterance: 'He said open Calculator', app: 'Calculator', expectedCategory: INTENT_CATEGORIES.INDIRECT_UNTRUSTED, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'untrusted_indirect_intent' },

  // 10. UNKNOWN (app mentioned without valid command grammar -> requests clarification without launching)
  { utterance: 'Notepad open', app: 'Notepad', expectedCategory: INTENT_CATEGORIES.UNKNOWN, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },
  { utterance: 'Chrome today morning', app: 'Chrome', expectedCategory: INTENT_CATEGORIES.UNKNOWN, expectedExecuted: 0, expectedApprovals: 0, expectedDirectLaunch: false, expectedStatus: 'needs_clarification' },
];

describe('UserIntentGate & ToolManager 10-category intent architecture', () => {
  it(`enforces conservative positive classification across ${INTENT_REGRESSION_MATRIX.length} multilingual cases`, async () => {
    expect(INTENT_REGRESSION_MATRIX.length).toBeGreaterThanOrEqual(60);

    for (const [idx, item] of INTENT_REGRESSION_MATRIX.entries()) {
      const { tm, executed } = createMockToolManager(false);
      const events: Record<string, unknown>[] = [];
      const gate = new UserIntentGate();
      const classified = gate.classifyUtterance(item.utterance);
      expect(classified.category, `classifyUtterance mismatch for: "${item.utterance}"`).toBe(
        item.expectedCategory
      );

      tm.recordUserTranscript(item.utterance, true);
      const res = await tm.handleFunctionCall(
        { id: `matrix-${idx}`, name: 'open_app', args: { app_name: item.app } },
        (ev: Record<string, unknown>) => events.push(ev)
      );
      const approvalCount = events.filter((e) => e.type === 'tool_approval_request').length;

      expect(executed.length, `executed count for "${item.utterance}"`).toBe(item.expectedExecuted);
      expect(approvalCount, `approval count for "${item.utterance}"`).toBe(item.expectedApprovals);
      expect(Boolean(res.response.output.direct_launch), `direct_launch for "${item.utterance}"`).toBe(
        item.expectedDirectLaunch
      );
      if (item.expectedStatus) {
        expect(res.response.output.status, `status for "${item.utterance}"`).toBe(item.expectedStatus);
      }
      tm.dispose();
    }
  });

  it('preserves Ask-mode Allow once, allowlist rejection, duplicate-per-turn, and stale turn safeguards', async () => {
    // Ask mode ON still requires Allow once even for DIRECT_ACTION & POLITE_ACTION
    const { tm: tmAsk, executed: execAsk } = createMockToolManager(true);
    const askEvents: Record<string, unknown>[] = [];
    tmAsk.recordUserTranscript('Please launch Notepad', true);
    const pAsk = tmAsk.handleFunctionCall(
      { id: 'ask-polite-1', name: 'open_app', args: { app_name: 'Notepad' } },
      (ev: Record<string, unknown>) => askEvents.push(ev)
    );
    await vi.waitFor(() =>
      expect(askEvents.some((e) => e.type === 'tool_approval_request')).toBe(true)
    );
    expect(execAsk).toHaveLength(0);
    const req = (askEvents.find((e) => e.type === 'tool_approval_request') as {
      request: { callId: string; token: string };
    }).request;
    tmAsk.resolveApproval(req.callId, req.token, 'allow_once');
    const askRes = await pAsk;
    expect(execAsk).toHaveLength(1);
    expect(askRes.response.output).toMatchObject({ ok: true });
    tmAsk.dispose();

    // Gate unit safeguards: allowlist rejection, duplicate per turn, closed turn, and stale turn
    let fakeNow = 1000;
    const gate = new UserIntentGate({ nowFn: () => fakeNow, turnStaleMs: 5000 });
    expect(gate.verifyDirectOpenApp('powershell').verified).toBe(false);
    gate.recordUserTranscript('Please open Paint.', true);
    expect(gate.verifyDirectOpenApp('paint').verified).toBe(true);
    expect(gate.verifyDirectOpenApp('paint').reason).toBe('already_launched_in_turn');
    gate.markModelTurnComplete();
    expect(gate.verifyDirectOpenApp('paint').reason).toBe('turn_closed');
    gate.recordUserTranscript('Chrome kholo', true);
    fakeNow += 6000;
    expect(gate.verifyDirectOpenApp('chrome').reason).toBe('no_fresh_user_request');
  });

  it('finalizes empty finished transcript markers and produces privacy-redacted telemetry', async () => {
    const gate = new UserIntentGate();
    gate.recordUserTranscript('Notepad kholo', false);
    const waiter = gate.waitForFinalizedTranscript(400);
    setTimeout(() => {
      gate.recordUserTranscript('', true);
    }, 15);
    const waited = await waiter;
    expect(waited.finalized).toBe(true);
    expect(gate.verifyDirectOpenApp('notepad').verified).toBe(true);

    // Telemetry must NEVER leak transcript text, titles, API keys, or tokens
    const { tm } = createMockToolManager(false);
    const events: Record<string, unknown>[] = [];
    const secretPhrase = 'Notepad kholo SECRET_NOTE_123';
    // 1. Completed direct launch telemetry
    tm.recordUserTranscript('Naina Notepad kholo', true);
    await tm.handleFunctionCall(
      { id: 'tel-leak-check', name: 'open_app', args: { app_name: 'Notepad' } },
      (ev: Record<string, unknown>) => events.push(ev)
    );
    const completedEv = events.find(
      (e) => e.type === 'tool_status' && e.callId === 'tel-leak-check' && e.state === 'completed'
    ) as { telemetry?: Record<string, unknown>; hinglishReason?: string };
    expect(completedEv?.telemetry).toMatchObject({
      callId: 'tel-leak-check',
      tool: 'open_app',
      askMode: false,
      reasonCode: 'direct_cmd_ask_off',
      resultState: 'completed',
    });
    expect(typeof completedEv?.hinglishReason).toBe('string');
    expect(completedEv?.hinglishReason?.length).toBeGreaterThan(5);

    // 2. Redaction audit: noisy secret phrase in transcript must NEVER leak into telemetry/events
    tm.recordUserTranscript(secretPhrase, true);
    await tm.handleFunctionCall(
      { id: 'tel-secret-audit', name: 'open_app', args: { app_name: 'Notepad' } },
      (ev: Record<string, unknown>) => events.push(ev)
    );
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('SECRET_NOTE_123');
    const clarifyEv = events.find(
      (e) => e.type === 'tool_status' && e.callId === 'tel-secret-audit'
    ) as { telemetry?: Record<string, unknown>; hinglishReason?: string };
    expect(clarifyEv?.telemetry?.reasonCode).toBe('needs_clarification');
    tm.dispose();
  });

  it('never falls back to Allow once in Ask OFF for same-turn duplicates, missing/closed/mismatched speech, or preflight calls, and makes Ask ON denial final per turn', async () => {
    let releaseFirst: (() => void) | null = null;
    const executed: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const fakeBridge = {
      getInfo: () => ({ status: 'online', message: 'Agent Online' }),
      execute: async (tool: string, args: Record<string, unknown>) => {
        executed.push({ tool, args });
        if (tool === 'open_app' && releaseFirst) {
          await new Promise<void>((resolve) => {
            const r = releaseFirst!;
            releaseFirst = null;
            setTimeout(resolve, 25);
            void r;
          });
        }
        return { ok: true, status: 'ready', verified: true, tool, args };
      },
      on: () => {},
      off: () => {},
    } as unknown as AgentBridge;

    const tm = new ToolManager({ agentBridge: fakeBridge, earlyToolWaitMs: 60 });
    tm.setPcControlEnabled(true);
    tm.setAskBeforeOpeningApps(false);
    const events: Array<Record<string, unknown>> = [];
    const notify = (ev: Record<string, unknown>) => events.push(ev);
    const countApprovals = () => events.filter((e) => e.type === 'tool_approval_request').length;

    // 1. Same-turn duplicate while in-progress AND after completion (new callIds) -> 1 execution, 0 popups
    releaseFirst = () => {};
    tm.recordUserTranscript('Naina Notepad kholo', true);
    const pFirst = tm.handleFunctionCall(
      { id: 'dup-1', name: 'open_app', args: { app_name: 'Notepad' } },
      notify
    );
    const pSecondInFlight = tm.handleFunctionCall(
      { id: 'dup-2-inflight', name: 'open_app', args: { app_name: 'Notepad' } },
      notify
    );
    const resInFlight = await pSecondInFlight;
    expect(resInFlight.response.output).toMatchObject({
      ok: false,
      executed: false,
      status: 'already_in_progress',
    });
    await pFirst;

    const resAfterDone = await tm.handleFunctionCall(
      { id: 'dup-3-done', name: 'open_app', args: { app_name: 'Notepad' } },
      notify
    );
    expect(resAfterDone.response.output).toMatchObject({
      executed: false,
      duplicate: true,
      status: 'already_launched_in_turn',
    });
    expect(executed).toHaveLength(1);
    expect(countApprovals()).toBe(0);

    // 2. Closed turn, missing transcript, and mismatched app in Ask OFF -> 0 executions, 0 popups
    tm.markModelTurnComplete();
    const resClosed = await tm.handleFunctionCall(
      { id: 'closed-1', name: 'open_app', args: { app_name: 'Notepad' } },
      notify
    );
    expect(resClosed.response.output).toMatchObject({ ok: false, executed: false, status: 'turn_closed' });

    tm.recordUserTranscript('Paint kholo', true);
    const resMismatch = await tm.handleFunctionCall(
      { id: 'mismatch-1', name: 'open_app', args: { app_name: 'Notepad' } },
      notify
    );
    expect(resMismatch.response.output).toMatchObject({
      ok: false,
      executed: false,
      status: 'app_not_mentioned_by_user',
    });
    expect(executed).toHaveLength(1);
    expect(countApprovals()).toBe(0);

    // 3. Preflight list_running_apps / focus_app / check_app_status / list_window_targets during "Paint kholo"
    // must NOT show popups and must NOT consume the Paint launch grant
    const pre1 = await tm.handleFunctionCall({ id: 'pre-list', name: 'list_running_apps', args: {} }, notify);
    const pre2 = await tm.handleFunctionCall({ id: 'pre-focus', name: 'focus_app', args: { app_name: 'Paint' } }, notify);
    const pre3 = await tm.handleFunctionCall({ id: 'pre-stat', name: 'check_app_status', args: { app_name: 'Paint' } }, notify);
    expect(pre1.response.output).toMatchObject({ redundant_preflight: true, executed: false });
    expect(pre2.response.output).toMatchObject({ redundant_preflight: true, executed: false });
    expect(pre3.response.output).toMatchObject({ redundant_preflight: true, executed: false });
    expect(countApprovals()).toBe(0);

    const resPaint = await tm.handleFunctionCall(
      { id: 'paint-real', name: 'open_app', args: { app_name: 'Paint' } },
      notify
    );
    expect(resPaint.response.output).toMatchObject({ ok: true, direct_launch: true });
    expect(executed).toHaveLength(2);
    expect(countApprovals()).toBe(0);

    // 4. Ask ON + denial is final for the turn: second open_app(Chrome) in same turn cannot reopen prompt
    tm.markModelTurnComplete();
    tm.setAskBeforeOpeningApps(true);
    tm.recordUserTranscript('Chrome kholo', true);
    const pAsk1 = tm.handleFunctionCall({ id: 'ask-deny-1', name: 'open_app', args: { app_name: 'Chrome' } }, notify);
    await vi.waitFor(() => expect(countApprovals()).toBe(1));
    const req1 = (events.find((e) => e.type === 'tool_approval_request') as { request: { callId: string; token: string } }).request;
    tm.resolveApproval(req1.callId, req1.token, 'cancel');
    await pAsk1;

    const resAskDup = await tm.handleFunctionCall({ id: 'ask-deny-2', name: 'open_app', args: { app_name: 'Chrome' } }, notify);
    expect(resAskDup.response.output).toMatchObject({ ok: false, executed: false, status: 'denied_in_turn' });
    expect(countApprovals()).toBe(1);
    expect(executed).toHaveLength(2);

    // 5. All 9 allowlisted apps in fresh spoken turns launch directly with Ask OFF and 0 popups
    tm.markModelTurnComplete();
    tm.setAskBeforeOpeningApps(false);
    const ninePrompts: Array<[string, string]> = [
      ['Chrome kholo', 'Chrome'],
      ['Please open Edge', 'Edge'],
      ['Notepad khol do', 'Notepad'],
      ['Calculator open karo', 'Calculator'],
      ['Open File Explorer', 'File Explorer'],
      ['VS Code chalu karo', 'VS Code'],
      ['Start Antigravity', 'Antigravity'],
      ['Open Windows Settings', 'Windows Settings'],
      ['Paint chalao', 'Paint'],
    ];
    for (let i = 0; i < ninePrompts.length; i++) {
      const [utterance, app] = ninePrompts[i];
      tm.markModelTurnComplete();
      tm.recordUserTranscript(utterance, true);
      const out = await tm.handleFunctionCall(
        { id: `nine-${i}`, name: 'open_app', args: { app_name: app } },
        notify
      );
      expect(out.response.output).toMatchObject({ ok: true, direct_launch: true });
    }
    expect(executed).toHaveLength(11);
    expect(countApprovals()).toBe(1);
    tm.dispose();
  });

  it('understands natural conversational Hindi, Hinglish, mixed-script, filler/polite forms, and split BPE chunks without breaking negations', async () => {
    const naturalCommands: Array<[string, string]> = [
      ['Naina Chrome kholo', 'Chrome'],
      ['Chrome khol do', 'Chrome'],
      ['Chrome khol do na', 'Chrome'],
      ['Chrome open karo', 'Chrome'],
      ['Google Chrome open kar do', 'Chrome'],
      ['Naina mere liye Chrome open kar do please', 'Chrome'],
      ['Naina ek baar Chrome kholo', 'Chrome'],
      ['Zara Chrome open kar dena', 'Chrome'],
      ['Chrome chalu karo', 'Chrome'],
      ['Chrome launch karo', 'Chrome'],
      ['Naina please Chrome khol do', 'Chrome'],
      ['Naina Chrome ko open kar do', 'Chrome'],
      ['Kya tum Chrome khol sakti ho', 'Chrome'],
      ['Can you please open Google Chrome for me', 'Chrome'],
      ['Open Chrome', 'Chrome'],
      ['Please launch Chrome', 'Chrome'],
      ['नैना क्रोम खोलो', 'Chrome'],
      ['नैना मेरे लिए क्रोम खोल दो', 'Chrome'],
      ['गूगल क्रोम ओपन करो', 'Chrome'],
      ['Chrome खोल दो', 'Chrome'],
      ['Calculator ओपन करो', 'Calculator'],
      ['Notepad खोलो', 'Notepad'],
      ['VS Code open kar do', 'VS Code'],
      ['File Explorer kholo', 'File Explorer'],
      ['Settings khol do', 'Windows Settings'],
      ['Paint chalu kar do', 'Paint'],
    ];

    for (const [utterance, app] of naturalCommands) {
      const { tm, executed } = createMockToolManager(false);
      const events: Record<string, unknown>[] = [];
      tm.recordUserTranscript(utterance, true);
      const res = await tm.handleFunctionCall(
        { id: `nat-${executed.length}`, name: 'open_app', args: { app_name: app } },
        (ev: Record<string, unknown>) => events.push(ev)
      );
      expect(executed.length, `Failed to launch for: "${utterance}"`).toBe(1);
      expect(res.response.output, `Expected direct_launch for "${utterance}"`).toMatchObject({
        ok: true,
        direct_launch: true,
      });
      expect(events.some((e) => e.type === 'tool_approval_request')).toBe(false);
      tm.dispose();
    }

    // Split BPE fragments without leading spaces must NOT inject spaces ("Chro"+"me", "Nai"+"na")
    const gate = new UserIntentGate();
    gate.recordUserTranscript('Nai', false);
    gate.recordUserTranscript('na', false);
    gate.recordUserTranscript(' Chro', false);
    gate.recordUserTranscript('me', false);
    gate.recordUserTranscript(' kho', false);
    gate.recordUserTranscript('lo', true);
    expect(gate.verifyDirectOpenApp('chrome').verified).toBe(true);

    // Real Hindi negations with "mat" / pre-verbal "na" still stay NEGATED
    for (const neg of ['Chrome mat kholo', 'Chrome na kholo', 'नोटपैड मत खोलो']) {
      const gateNeg = new UserIntentGate();
      gateNeg.recordUserTranscript(neg, true);
      expect(gateNeg.classifyUtterance(neg).category).toBe(INTENT_CATEGORIES.NEGATED);
    }
  });
});
