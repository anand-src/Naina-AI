import { classifyBrowserVoiceIntent, type BrowserVoiceAction } from './browserIntent';

export interface BrowserBackend {
  runTool: (tool: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface BrowserScopeState {
  activeTabId: string | null;
  selectedCompareIds: string[];
  lastSummary: string | null;
  lastSummaryMode: string | null;
  lastCompare: Record<string, unknown> | null;
  lastResearch: Record<string, unknown> | null;
  lastVoiceAction: BrowserVoiceAction['kind'] | null;
  statusMsg: string | null;
  panelRevealNonce: number;
  generation: number;
}

/**
 * Single session-scoped service coordinating browser research voice commands
 * with BrowserResearchPanel (deduplicates turns, discards stale generation results).
 */
export class BrowserScopeService {
  private state: BrowserScopeState = {
    activeTabId: null,
    selectedCompareIds: [],
    lastSummary: null,
    lastSummaryMode: null,
    lastCompare: null,
    lastResearch: null,
    lastVoiceAction: null,
    statusMsg: null,
    panelRevealNonce: 0,
    generation: 0,
  };
  private listeners = new Set<(state: BrowserScopeState) => void>();
  private seenVoiceKeys = new Set<string>();
  private backend: BrowserBackend;

  constructor(backend: BrowserBackend) {
    this.backend = backend;
  }

  getState(): BrowserScopeState {
    return this.state;
  }

  subscribe(listener: (state: BrowserScopeState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<BrowserScopeState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) {
      try {
        l(this.state);
      } catch {
        // ignore
      }
    }
  }

  setSelection(activeTabId: string | null, compareIds: string[]): void {
    this.update({ activeTabId, selectedCompareIds: [...compareIds] });
  }

  clearOnDisconnect(reason = 'Browser workspace disconnected.'): void {
    this.seenVoiceKeys.clear();
    this.update({
      activeTabId: null,
      selectedCompareIds: [],
      lastSummary: null,
      lastSummaryMode: null,
      lastCompare: null,
      lastResearch: null,
      lastVoiceAction: null,
      statusMsg: reason,
      generation: this.state.generation + 1,
    });
  }

  async handleUserVoiceTranscript(
    rawText: string,
    turnId: number
  ): Promise<{ handled: boolean; action: BrowserVoiceAction | null }> {
    const intent = classifyBrowserVoiceIntent(rawText);
    if (!intent) return { handled: false, action: null };

    const key = `${turnId}:${intent.kind}:${rawText.trim().toLowerCase()}`;
    if (this.seenVoiceKeys.has(key)) {
      return { handled: false, action: null };
    }
    this.seenVoiceKeys.add(key);
    if (this.seenVoiceKeys.size > 60) {
      const first = this.seenVoiceKeys.values().next().value;
      if (first) this.seenVoiceKeys.delete(first);
    }

    const gen = this.state.generation;
    this.update({
      lastVoiceAction: intent.kind,
      panelRevealNonce: this.state.panelRevealNonce + 1,
    });

    if (intent.kind === 'summarize_active_tab') {
      if (!this.state.activeTabId) {
        this.update({ statusMsg: 'Pehle Browser Workspace mein ek tab open ya select karein.' });
        return { handled: true, action: intent };
      }
      const res = await this.backend.runTool('p11_summarize_tab', {
        tab_id: this.state.activeTabId,
        language: intent.language,
      });
      if (this.state.generation !== gen) return { handled: true, action: intent };
      this.update({
        lastSummary: res.ok ? String(res.summary || '') : null,
        lastSummaryMode: res.ok ? String(res.summary_mode || '') : null,
        statusMsg: res.ok
          ? `Summary ready (${String(res.summary_mode || intent.language)}).`
          : String(res.error || 'Could not summarize tab.'),
      });
      return { handled: true, action: intent };
    }

    if (intent.kind === 'compare_selected_tabs') {
      if (this.state.selectedCompareIds.length < 2) {
        this.update({ statusMsg: 'Compare karne ke liye kam se kam 2 tabs select karein.' });
        return { handled: true, action: intent };
      }
      const res = await this.backend.runTool('p11_compare_tabs', {
        tab_ids: this.state.selectedCompareIds.slice(0, 3),
      });
      if (this.state.generation !== gen) return { handled: true, action: intent };
      this.update({
        lastCompare: res.ok ? res : null,
        statusMsg: res.ok
          ? `Compared ${String(res.count || 0)} selected tab(s).`
          : String(res.error || 'Compare failed.'),
      });
      return { handled: true, action: intent };
    }

    // Exam notice research -> clears stale citations immediately and asks for missing university/URLs
    this.update({ lastResearch: null });
    const res = await this.backend.runTool('p11_research_sources', {
      query: intent.query,
      category: 'exam_notice',
      urls: [],
    });
    if (this.state.generation !== gen) return { handled: true, action: intent };
    this.update({
      lastResearch: res,
      statusMsg: String(res.error || (res.ok ? 'Research complete.' : 'Source URLs required.')),
    });
    return { handled: true, action: intent };
  }
}
