import crypto from 'node:crypto';
import { extractAllDurableMemoryCandidates } from '../memory/MemoryIntentClassifier.mjs';
import { PublicApiManager, stripUnsafeMarkup } from './PublicApiManager.mjs';
import { SkillCatalog } from './SkillCatalog.mjs';
import { SkillRouter } from './SkillRouter.mjs';

// Trusted, application-owned mapping from skill ID -> fixed typed handler.
// SKILL.md markdown and allowed-tools metadata NEVER grant permissions or alter endpoints.
const READONLY_ROUTINE_PREVIEWS = Object.freeze({
  coding_mode: {
    name: 'Coding Mode',
    steps: [
      'Open or focus VS Code (requires PC Control)',
      'Open approved docs URL (optional)',
      'Arrange VS Code left & Chrome right (requires PC Control)',
    ],
  },
  study_mode: {
    name: 'Study Mode',
    steps: [
      'Find subject PDF in authorized folder (requires file grant)',
      'Prepare safe PDF viewer choice (asks if multiple match)',
      'Open or focus Notepad for notes (optional, requires PC Control)',
    ],
  },
  morning_routine: {
    name: 'Morning Routine',
    steps: [
      'Read local time & date',
      'Read battery status (if available)',
      'Check authorized study folder summary (optional)',
    ],
  },
});

const OPTION_MAP = new Map([
  ['a', 0], ['option a', 0], ['pehla', 0], ['first', 0], ['1', 0], ['एक', 0],
  ['b', 1], ['option b', 1], ['dusra', 1], ['doosra', 1], ['second', 1], ['2', 1], ['दो', 1],
  ['c', 2], ['option c', 2], ['teesra', 2], ['tisra', 2], ['third', 2], ['3', 2], ['तीन', 2],
  ['d', 3], ['option d', 3], ['chautha', 3], ['fourth', 3], ['4', 3], ['चार', 3],
]);

export class SkillDispatcher {
  constructor(options = {}) {
    this.catalog = options.catalog ?? new SkillCatalog({ skillsDir: options.skillsDir, prefsPath: options.prefsPath });
    this.router = options.router ?? new SkillRouter();
    this.apiManager = options.apiManager ?? new PublicApiManager({
      fetchFn: options.fetchFn,
      nowFn: options.nowFn,
      randomFn: options.randomFn,
    });
    this.memoryService = options.memoryService ?? null;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.activeControllers = new Map(); // requestId -> AbortController
    this.quizSessions = new Map(); // sessionId -> { questions, index, score, active, lastFeedback, attribution }
    this.lastResults = new Map(); // resultId -> { result, sessionId, at }
  }

  getCatalogSnapshot() {
    const privateSession = Boolean(this.memoryService?.isPrivateSession?.());
    return {
      skills: this.catalog.listCatalog(),
      rejectedSkills: this.catalog.rejectedSkills,
      publicLookupsEnabled: this.catalog.isPublicLookupsEnabled(),
      privateSession,
      stats: this.apiManager.getStats(),
    };
  }

  setSkillEnabled(skillId, enabled) {
    return { ...this.catalog.setSkillEnabled(skillId, Boolean(enabled)), snapshot: this.getCatalogSnapshot() };
  }

  setPublicLookupsEnabled(enabled) {
    return { ...this.catalog.setPublicLookupsEnabled(Boolean(enabled)), snapshot: this.getCatalogSnapshot() };
  }

  clearCache() {
    const res = this.apiManager.clearCache();
    return { ...res, snapshot: this.getCatalogSnapshot() };
  }

  cancelRequest(requestId) {
    const ctrl = this.activeControllers.get(requestId);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(requestId);
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  cancelSession(sessionId) {
    let count = 0;
    for (const [id, ctrl] of this.activeControllers.entries()) {
      if (id.startsWith(`${sessionId}:`)) {
        ctrl.abort();
        this.activeControllers.delete(id);
        count += 1;
      }
    }
    this.router.clearSession(sessionId);
    return { ok: true, cancelledCount: count };
  }

  _rememberResult(resultId, sessionId, result) {
    if (this.memoryService?.isPrivateSession?.()) return; // Never store results during Private session!
    if (this.lastResults.size >= 32) {
      const oldest = this.lastResults.keys().next().value;
      if (oldest) this.lastResults.delete(oldest);
    }
    this.lastResults.set(resultId, { result, sessionId, at: this.nowFn() });
  }

  async handleQuery({ text, sessionId = 'typed', turnId = /** @type {string | null} */ (null), source = 'typed' }) {
    const raw = String(text ?? '').trim();
    const routed = this.router.route(raw);
    if (!routed.matched) {
      return { handled: false, reason: routed.reason };
    }
    if (routed.kind === 'open_catalog') {
      return { handled: true, kind: 'open_catalog', snapshot: this.getCatalogSnapshot() };
    }
    if (routed.kind === 'unknown_skill') {
      return { handled: true, kind: 'error', status: 'unknown_skill', summary: routed.message };
    }
    if (routed.kind === 'clarify') {
      return {
        handled: true,
        kind: 'clarify',
        skillId: routed.skillId,
        summary: routed.question,
      };
    }

    // Active quiz option intercept? handled via answerQuiz() or direct skill call
    const effectiveTurnId = turnId ?? String(this.nowFn());
    return this.executeSkill({
      skillId: routed.skillId,
      args: routed.args,
      sessionId,
      turnId: effectiveTurnId,
      source,
    });
  }

  async executeSkill({ skillId, args = {}, sessionId = 'typed', turnId = '0', source = 'typed' }) {
    const meta = this.catalog.getMetadata(skillId);
    if (!meta) {
      return { handled: true, ok: false, status: 'unknown_skill', skillId, summary: `Unknown skill "${skillId}".` };
    }
    if (!meta.enabled) {
      return {
        handled: true,
        ok: false,
        status: 'disabled',
        skillId,
        provider: meta.provider,
        summary: `Skill "${skillId}" is currently disabled in Settings → Skills & Integrations.`,
        items: [],
      };
    }

    // Coalesce duplicate Gemini + local routing retries for the SAME session/turn/skill/args
    const coalesceKey = this.router.buildCoalesceKey({ sessionId, turnId, skillId, args });
    const existing = this.router.getCoalesced(coalesceKey, this.nowFn());
    if (existing) {
      return { ...existing.value, deduplicated: true };
    }

    // Lazy-load SKILL.md instruction body ONLY now that the skill is selected (never at startup!)
    this.catalog.loadInstructions(skillId);

    const requestId = `${sessionId}:${crypto.randomUUID()}`;
    const controller = new AbortController();
    this.activeControllers.set(requestId, controller);

    try {
      let result;
      if (skillId === 'study-recall') {
        result = await this._runLocalStudyRecall(args);
      } else if (skillId === 'routine-preview') {
        result = this._runLocalRoutinePreview(args);
      } else if (skillId === 'timezone-convert') {
        result = this._runLocalTimezoneLookup(args);
      } else if (skillId === 'obsidian-second-brain') {
        result = await this._runObsidianSecondBrain(args);
      } else if (skillId === 'obsidian-agent-memory') {
        result = await this._runObsidianAgentMemory(args);
      } else if (skillId === 'personal-memory-workflow') {
        result = await this._runPersonalMemoryWorkflow(args);
      } else {
        // Online provider skill guards: Private session & independent Public Lookups consent
        if (this.memoryService?.isPrivateSession?.()) {
          return {
            handled: true,
            ok: false,
            status: 'private_session',
            skillId,
            provider: meta.provider,
            summary: 'Private session is active — external public lookups and caching are disabled.',
            items: [],
          };
        }
        if (!this.catalog.isPublicLookupsEnabled()) {
          return {
            handled: true,
            ok: false,
            status: 'consent_required',
            skillId,
            provider: meta.provider,
            summary: 'Enable "Allow public data lookups" in Settings → Skills & Integrations once to run online queries (works without PC Control).',
            items: [],
          };
        }

        result = await this._runOnlineSkill(skillId, args, sessionId, controller.signal);
      }

      if (controller.signal.aborted) {
        return {
          handled: true,
          ok: false,
          status: 'cancelled',
          skillId,
          summary: 'Request cancelled.',
          items: [],
        };
      }

      const resultId = crypto.randomUUID();
      const enriched = {
        handled: true,
        resultId,
        requestId,
        source,
        mode: meta.mode,
        canSaveToMemory: Boolean(result.ok && result.status === 'ok' && skillId !== 'study-recall' && skillId !== 'study-quiz'),
        ...result,
      };
      this.catalog.recordStatus(skillId, enriched.status, this.nowFn());
      this._rememberResult(resultId, sessionId, enriched);
      this.router.setCoalesced(coalesceKey, enriched, this.nowFn());
      return enriched;
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  async _runLocalStudyRecall(args) {
    const nowIso = new Date(this.nowFn()).toISOString();
    if (!this.memoryService) {
      return {
        ok: false,
        status: 'unavailable',
        skillId: 'study-recall',
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        sourceUrl: null,
        queryTime: nowIso,
        dataDate: null,
        units: null,
        summary: 'Local memory is only available in the Naina desktop app.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local SQLite / Obsidian memory — zero network requests.',
      };
    }
    const res =
      typeof this.memoryService.answerConversationQueryAsync === 'function'
        ? await this.memoryService.answerConversationQueryAsync(String(args.query || ''))
        : this.memoryService.answerConversationQuery(String(args.query || ''));
    if (res.blockedReason === 'private_session') {
      return {
        ok: false,
        status: 'private_session',
        skillId: 'study-recall',
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        queryTime: nowIso,
        summary: res.message || 'Private session is active — recall is paused.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local only.',
      };
    }
    if (res.blockedReason === 'memory_disabled') {
      return {
        ok: false,
        status: 'consent_required',
        skillId: 'study-recall',
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        queryTime: nowIso,
        summary: res.message || 'Enable "Save when I say remember" in Privacy & Memory to recall approved notes.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local only.',
      };
    }
    if (!res.items || res.items.length === 0) {
      return {
        ok: true,
        status: 'no_results',
        skillId: 'study-recall',
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        queryTime: nowIso,
        summary: res.message || 'Iske baare mein koi approved local memory nahi mili.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local SQLite / Obsidian memory — zero network requests.',
      };
    }
    const items = res.items.map((item) => ({
      title: `${item.category}/${item.normalizedKey}`,
      subtitle: item.relPath ? `Naina Brain/${item.relPath} · ${item.dayKey || ''}` : `Local SQLite · ${item.dayKey || ''}`,
      detail: item.displayValue,
      url: null,
    }));
    const summary = res.answerHint?.naturalText || res.answerHint?.text || res.message || items[0].detail;
    return {
      ok: true,
      status: 'ok',
      skillId: 'study-recall',
      provider: 'local-memory',
      providerLabel: 'Local Memory (Offline)',
      sourceUrl: null,
      queryTime: nowIso,
      dataDate: res.items[0].dayKey || null,
      units: `${items.length} local match${items.length === 1 ? '' : 'es'}`,
      summary,
      answerHint: res.answerHint || null,
      items,
      freshness: 'local',
      cached: false,
      cacheAgeMs: 0,
      attribution: 'Local SQLite / Obsidian memory — zero network requests.',
    };
  }

  _runLocalRoutinePreview(args) {
    const presetId = String(args.presetId || 'coding_mode');
    const tpl = READONLY_ROUTINE_PREVIEWS[presetId] || READONLY_ROUTINE_PREVIEWS.coding_mode;
    return {
      ok: true,
      status: 'ok',
      skillId: 'routine-preview',
      provider: 'local-routines',
      providerLabel: 'Local Routines (Offline)',
      sourceUrl: null,
      queryTime: new Date(this.nowFn()).toISOString(),
      dataDate: null,
      units: `${tpl.steps.length} steps`,
      summary: `${tpl.name} preview (${tpl.steps.length} steps) — read-only, nothing was launched.`,
      items: tpl.steps.map((s, idx) => ({
        title: `Step ${idx + 1}`,
        subtitle: 'Preview only (not executed)',
        detail: s,
        url: null,
      })),
      freshness: 'local',
      cached: false,
      cacheAgeMs: 0,
      attribution: 'Read-only preview from local presets — zero network requests, zero PC actions.',
    };
  }

  _guardLocalMemorySkill(skillId, nowIso) {
    if (!this.memoryService) {
      return {
        ok: false,
        status: 'unavailable',
        skillId,
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        sourceUrl: null,
        queryTime: nowIso,
        summary: 'Local memory is only available in the Naina desktop app.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local SQLite / Obsidian memory — zero network requests.',
      };
    }
    const st = this.memoryService.getPublicState();
    if (st.privateSession) {
      return {
        ok: false,
        status: 'private_session',
        skillId,
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        queryTime: nowIso,
        summary: 'Private session is active — Second Brain skill access is paused.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local only.',
      };
    }
    if (!st.rememberEnabled) {
      return {
        ok: false,
        status: 'consent_required',
        skillId,
        provider: 'local-memory',
        providerLabel: 'Local Memory (Offline)',
        queryTime: nowIso,
        summary: 'Enable "Save when I say remember" in Settings → Memory to access Second Brain workflows.',
        items: [],
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Local only.',
      };
    }
    return null;
  }

  async _runObsidianSecondBrain(args = {}) {
    const nowIso = new Date(this.nowFn()).toISOString();
    const blocked = this._guardLocalMemorySkill('obsidian-second-brain', nowIso);
    if (blocked) return blocked;

    const action = String(args.action || 'dashboard');
    const query = String(args.query || '').trim();
    const listRes = this.memoryService.listMemoriesForUi();
    const allItems = (listRes.items || []).filter((i) => !i.decryptError && !i.archived);
    const conflicts = listRes.conflicts || [];
    const projects = this.memoryService.store?.listProjectRecords?.() || [];

    if (action === 'cleanup') {
      const preview = this.memoryService.previewRepair?.() || { proposedActions: [] };
      const actions = Array.isArray(preview.proposedActions) ? preview.proposedActions : [];
      return {
        ok: true,
        status: 'ok',
        skillId: 'obsidian-second-brain',
        provider: 'local-memory',
        providerLabel: 'Obsidian Second Brain (Offline)',
        queryTime: nowIso,
        units: `${actions.length} checks`,
        summary: `Second Brain cleanup audit: ${conflicts.length} conflicts, ${preview.missingExternalItems?.length ?? 0} missing notes, ${preview.pendingSyncItems?.length ?? 0} pending sync.`,
        items: actions.map((a) => ({
          title: String(a.id || 'check'),
          subtitle: a.destructive ? 'Needs confirmation' : 'Non-destructive',
          detail: String(a.label || ''),
          url: null,
        })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Second Brain adapter — zero external scripts.',
      };
    }

    if (action === 'related' && query) {
      const relRes =
        typeof this.memoryService.retrieveRelevantAsync === 'function'
          ? await this.memoryService.retrieveRelevantAsync(query, { maxItems: 5 })
          : this.memoryService.retrieveRelevant(query, { maxItems: 5 });
      const hits = relRes.items || [];
      return {
        ok: true,
        status: hits.length > 0 ? 'ok' : 'no_results',
        skillId: 'obsidian-second-brain',
        provider: 'local-memory',
        providerLabel: 'Obsidian Second Brain (Offline)',
        queryTime: nowIso,
        units: `${hits.length} related note(s)`,
        summary:
          hits.length > 0
            ? `Found ${hits.length} related note(s): ${hits.map((h) => h.normalizedKey).join(', ')}.`
            : 'No related notes found for that query.',
        items: hits.map((h) => ({
          title: `${h.category}/${h.normalizedKey}`,
          subtitle: `Tags: ${(h.tags || []).join(', ') || 'none'}${h.related?.length ? ` · Links: ${h.related.join(', ')}` : ''}`,
          detail: h.displayValue,
          url: null,
        })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Second Brain adapter.',
      };
    }

    if (action === 'progress') {
      return {
        ok: true,
        status: projects.length > 0 ? 'ok' : 'no_results',
        skillId: 'obsidian-second-brain',
        provider: 'local-memory',
        providerLabel: 'Obsidian Second Brain (Offline)',
        queryTime: nowIso,
        units: `${projects.length} project(s)`,
        summary: `Tracked projects: ${projects.length}.`,
        items: projects.map((p) => ({
          title: p.name || p.projectSlug,
          subtitle: `Phase: ${p.currentPhase || 'active'} · Pending: ${p.pendingTasks?.length ?? 0}`,
          detail: p.lastSession || p.overview || 'Project tracked in SQLite/Obsidian.',
          url: null,
        })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Second Brain adapter.',
      };
    }

    // Default: knowledge dashboard across folders/categories
    const countsByFolder = new Map();
    for (const item of allItems) {
      const f = item.folder || item.category;
      countsByFolder.set(f, (countsByFolder.get(f) || 0) + 1);
    }
    const items = Array.from(countsByFolder.entries()).map(([folder, cnt]) => ({
      title: String(folder),
      subtitle: 'Naina Brain Folder',
      detail: `${cnt} verified note(s)`,
      url: null,
    }));
    return {
      ok: true,
      status: 'ok',
      skillId: 'obsidian-second-brain',
      provider: 'local-memory',
      providerLabel: 'Obsidian Second Brain (Offline)',
      queryTime: nowIso,
      units: `${allItems.length} notes · ${projects.length} projects`,
      summary: `Second Brain Dashboard: ${allItems.length} active memories across ${countsByFolder.size} folder(s), ${projects.length} active project(s), ${conflicts.length} conflict(s).`,
      items,
      freshness: 'local',
      cached: false,
      cacheAgeMs: 0,
      attribution: 'Trusted Naina-native Second Brain adapter — local SQLite + Obsidian.',
    };
  }

  async _runObsidianAgentMemory(args = {}) {
    const nowIso = new Date(this.nowFn()).toISOString();
    const blocked = this._guardLocalMemorySkill('obsidian-agent-memory', nowIso);
    if (blocked) return blocked;

    const action = String(args.action || 'session_context');
    const allItems = (this.memoryService.listMemoriesForUi().items || []).filter((i) => !i.decryptError && !i.archived);
    const projects = this.memoryService.store?.listProjectRecords?.() || [];

    if (action === 'decisions') {
      const decs = allItems.filter((i) => i.category === 'decisions');
      return {
        ok: true,
        status: decs.length > 0 ? 'ok' : 'no_results',
        skillId: 'obsidian-agent-memory',
        provider: 'local-memory',
        providerLabel: 'Obsidian Agent Memory (Offline)',
        queryTime: nowIso,
        units: `${decs.length} decision(s)`,
        summary: decs.length > 0 ? `${decs.length} technical decision(s) loaded.` : 'No technical decisions saved yet.',
        items: decs.map((d) => ({ title: d.normalizedKey, subtitle: d.dayKey || 'decision', detail: d.displayValue, url: null })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Agent Memory adapter.',
      };
    }

    if (action === 'errors_solutions') {
      const matches = allItems.filter((i) =>
        /\b(?:error|bug|fix|fixed|issue|solution|solved|crash|timeout)\b/i.test(`${i.normalizedKey} ${i.displayValue}`)
      );
      return {
        ok: true,
        status: matches.length > 0 ? 'ok' : 'no_results',
        skillId: 'obsidian-agent-memory',
        provider: 'local-memory',
        providerLabel: 'Obsidian Agent Memory (Offline)',
        queryTime: nowIso,
        units: `${matches.length} record(s)`,
        summary: matches.length > 0 ? `Found ${matches.length} error/solution note(s).` : 'No previous error/solution notes found.',
        items: matches.map((m) => ({ title: `${m.category}/${m.normalizedKey}`, subtitle: m.dayKey || 'log', detail: m.displayValue, url: null })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Agent Memory adapter.',
      };
    }

    if (action === 'pending_tasks') {
      const taskItems = allItems.filter((i) => i.category === 'tasks' && i.completed !== true);
      const pendingList = [
        ...taskItems.map((t) => ({ title: t.normalizedKey, subtitle: t.dueDate ? `Due ${t.dueDate}` : 'Pending task', detail: t.displayValue, url: null })),
      ];
      for (const p of projects) {
        for (const pt of p.pendingTasks || []) {
          pendingList.push({ title: p.name || p.projectSlug, subtitle: 'Project pending task', detail: String(pt), url: null });
        }
      }
      return {
        ok: true,
        status: pendingList.length > 0 ? 'ok' : 'no_results',
        skillId: 'obsidian-agent-memory',
        provider: 'local-memory',
        providerLabel: 'Obsidian Agent Memory (Offline)',
        queryTime: nowIso,
        units: `${pendingList.length} pending`,
        summary: `Found ${pendingList.length} pending task(s).`,
        items: pendingList,
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Agent Memory adapter.',
      };
    }

    if (action === 'project_graph' || action === 'project_history') {
      const graphItems = projects.map((p) => ({
        title: p.name || p.projectSlug,
        subtitle: `Decisions: ${p.decisions?.length ?? 0} · Completed: ${p.completedTasks?.length ?? 0} · Pending: ${p.pendingTasks?.length ?? 0}`,
        detail: p.lastSession || p.overview || 'Project graph node',
        url: null,
      }));
      for (const it of allItems) {
        if (Array.isArray(it.related) && it.related.length > 0) {
          graphItems.push({
            title: `${it.category}/${it.normalizedKey}`,
            subtitle: `Linked to: ${it.related.join(', ')}`,
            detail: it.displayValue,
            url: null,
          });
        }
      }
      return {
        ok: true,
        status: graphItems.length > 0 ? 'ok' : 'no_results',
        skillId: 'obsidian-agent-memory',
        provider: 'local-memory',
        providerLabel: 'Obsidian Agent Memory (Offline)',
        queryTime: nowIso,
        units: `${graphItems.length} graph node(s)`,
        summary: `Project knowledge graph loaded with ${graphItems.length} node(s)/edge(s).`,
        items: graphItems.slice(0, 12),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Agent Memory adapter.',
      };
    }

    // Default: session_context (projects + study + recent summaries + pending)
    const contextItems = [
      ...projects.slice(0, 3).map((p) => ({
        title: `Project: ${p.name || p.projectSlug}`,
        subtitle: p.currentPhase || 'active',
        detail: p.lastSession || p.overview || '',
        url: null,
      })),
      ...allItems
        .filter((i) => i.category === 'study' || i.category === 'daily' || i.category === 'weekly' || i.category === 'tasks')
        .slice(0, 6)
        .map((i) => ({
          title: `${i.category}/${i.normalizedKey}`,
          subtitle: i.dayKey || 'context',
          detail: i.displayValue,
          url: null,
        })),
    ];
    return {
      ok: true,
      status: 'ok',
      skillId: 'obsidian-agent-memory',
      provider: 'local-memory',
      providerLabel: 'Obsidian Agent Memory (Offline)',
      queryTime: nowIso,
      units: `${contextItems.length} context item(s)`,
      summary: `Session context ready: ${projects.length} project(s) and ${contextItems.length} relevant memory item(s).`,
      items: contextItems,
      freshness: 'local',
      cached: false,
      cacheAgeMs: 0,
      attribution: 'Trusted Naina-native Agent Memory adapter.',
    };
  }

  async _runPersonalMemoryWorkflow(args = {}) {
    const nowIso = new Date(this.nowFn()).toISOString();
    const blocked = this._guardLocalMemorySkill('personal-memory-workflow', nowIso);
    if (blocked) return blocked;

    const action = String(args.action || 'audit');
    const query = String(args.query || '').trim();

    if (action === 'remember' && query) {
      const multi = extractAllDurableMemoryCandidates(query, this.nowFn());
      if (multi.blockedSecret) {
        return {
          ok: false,
          status: 'blocked_secret',
          skillId: 'personal-memory-workflow',
          provider: 'local-memory',
          providerLabel: 'Personal Memory Workflow (Offline)',
          queryTime: nowIso,
          summary: multi.message || 'Sensitive secret rejected.',
          items: [],
          freshness: 'local',
          cached: false,
          cacheAgeMs: 0,
          attribution: 'Local safety policy.',
        };
      }
      if (!multi.eligible || multi.facts.length === 0) {
        return {
          ok: true,
          status: 'no_results',
          skillId: 'personal-memory-workflow',
          provider: 'local-memory',
          providerLabel: 'Personal Memory Workflow (Offline)',
          queryTime: nowIso,
          summary: 'No durable personal fact detected to save.',
          items: [],
          freshness: 'local',
          cached: false,
          cacheAgeMs: 0,
          attribution: 'Local workflow.',
        };
      }
      const res = await this.memoryService.executeExplicitRememberDirect({
        ...multi.facts[0],
        extraFacts: multi.facts.length > 1 ? multi.facts : null,
      });
      const savedList = Array.isArray(res.items) ? res.items : res.item ? [res.item] : [];
      return {
        ok: Boolean(res.ok),
        status: res.ok ? 'ok' : 'error',
        skillId: 'personal-memory-workflow',
        provider: 'local-memory',
        providerLabel: 'Personal Memory Workflow (Offline)',
        queryTime: nowIso,
        units: `${savedList.length} saved fact(s)`,
        summary: res.message || `Saved ${savedList.length} fact(s).`,
        items: savedList.map((i) => ({
          title: `${i.category}/${i.normalizedKey}`,
          subtitle: i.syncState || 'local_only',
          detail: i.displayValue,
          url: null,
        })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Personal Memory Workflow.',
      };
    }

    if (action === 'recall' && query) {
      const r =
        typeof this.memoryService.answerConversationQueryAsync === 'function'
          ? await this.memoryService.answerConversationQueryAsync(query)
          : this.memoryService.answerConversationQuery(query);
      return {
        ok: true,
        status: (r.items || []).length > 0 ? 'ok' : 'no_results',
        skillId: 'personal-memory-workflow',
        provider: 'local-memory',
        providerLabel: 'Personal Memory Workflow (Offline)',
        queryTime: nowIso,
        units: `${(r.items || []).length} match(es)`,
        summary: r.message || 'Recall complete.',
        items: (r.items || []).map((i) => ({
          title: `${i.category}/${i.normalizedKey}`,
          subtitle: i.dayKey || 'recalled',
          detail: i.displayValue,
          url: null,
        })),
        freshness: 'local',
        cached: false,
        cacheAgeMs: 0,
        attribution: 'Trusted Naina-native Personal Memory Workflow.',
      };
    }

    // Default: continuity & health audit
    const health = this.memoryService.getHealthSnapshot?.() || this.memoryService.getPublicState();
    const prefs = (this.memoryService.listMemoriesForUi().items || []).filter(
      (i) => !i.decryptError && !i.archived && (i.category === 'profile' || i.category === 'preferences' || i.category === 'study')
    );
    return {
      ok: true,
      status: 'ok',
      skillId: 'personal-memory-workflow',
      provider: 'local-memory',
      providerLabel: 'Personal Memory Workflow (Offline)',
      queryTime: nowIso,
      units: `${prefs.length} core identity/study/preference notes`,
      summary: `Personal Memory Workflow continuity verified (${prefs.length} core notes, engine: ${health.retrievalEngine || 'local'}, mode: ${health.activeMode || health.memoryMode || 'manual'}).`,
      items: prefs.slice(0, 8).map((i) => ({
        title: `${i.category}/${i.normalizedKey}`,
        subtitle: i.syncState || 'local_only',
        detail: i.displayValue,
        url: null,
      })),
      freshness: 'local',
      cached: false,
      cacheAgeMs: 0,
      attribution: 'Trusted Naina-native Personal Memory Workflow.',
    };
  }

  async _runOnlineSkill(skillId, args, sessionId, signal) {
    switch (skillId) {
      case 'weather-forecast':
        return this.apiManager.fetchWeather(args, { signal });
      case 'currency-convert':
        return this.apiManager.fetchCurrency(args, { signal });
      case 'book-search':
        return this.apiManager.fetchBooks(args, { signal });
      case 'paper-search':
        return this.apiManager.fetchPapers(args, { signal });
      case 'public-repo-search':
        return this.apiManager.fetchRepos(args, { signal });
      case 'topic-lookup':
        return this.apiManager.fetchWikipedia(args, { signal });
      case 'coding-qa':
        return this.apiManager.fetchStackOverflow(args, { signal });
      case 'dictionary-lookup':
        return this.apiManager.fetchDictionary(args, { signal });
      case 'text-translate':
        return this.apiManager.fetchTranslation(args, { signal });
      case 'public-holidays':
        return this.apiManager.fetchHolidays(args, { signal });
      case 'news-headlines':
        return this.apiManager.fetchNewsHeadlines(args, { signal });
      case 'study-quiz': {
        const batch = await this.apiManager.fetchQuizBatch(args, { signal });
        if (!batch.ok) return batch;
        const quizState = {
          questions: batch.questions,
          index: 0,
          score: 0,
          active: true,
          lastFeedback: null,
          attribution: batch.attribution,
        };
        this.quizSessions.set(sessionId, quizState);
        return this._formatQuizView(sessionId);
      }
      default:
        return { ok: false, status: 'unsupported', skillId, summary: `Unsupported skill: ${skillId}`, items: [] };
    }
  }

  _runLocalTimezoneLookup(args) {
    const ZONE_MAP = {
      ist: 'Asia/Kolkata',
      india: 'Asia/Kolkata',
      delhi: 'Asia/Kolkata',
      mumbai: 'Asia/Kolkata',
      tokyo: 'Asia/Tokyo',
      japan: 'Asia/Tokyo',
      london: 'Europe/London',
      uk: 'Europe/London',
      newyork: 'America/New_York',
      ny: 'America/New_York',
      est: 'America/New_York',
      pst: 'America/Los_Angeles',
      dubai: 'Asia/Dubai',
      singapore: 'Asia/Singapore',
      utc: 'UTC',
      gmt: 'UTC',
    };
    const rawLoc = String(args?.location || 'IST').trim();
    const key = rawLoc.toLowerCase().replace(/[^a-z]/g, '');
    const zone = ZONE_MAP[key] || (rawLoc.includes('/') ? rawLoc : 'Asia/Kolkata');
    const now = new Date(this.nowFn());
    let formatted;
    try {
      formatted = new Intl.DateTimeFormat('en-IN', {
        timeZone: zone,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(now);
    } catch {
      formatted = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'UTC',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(now);
    }
    return {
      ok: true,
      status: 'ok',
      skillId: 'timezone-convert',
      provider: 'local-intl',
      providerLabel: 'Local System Timezone (Offline)',
      sourceUrl: null,
      queryTime: now.toISOString(),
      dataDate: now.toISOString().slice(0, 10),
      units: zone,
      summary: `${zone}: ${formatted}`,
      items: [{ title: zone, subtitle: 'Local ICU clock', detail: formatted, url: null }],
      freshness: 'local',
      cached: false,
      cacheAgeMs: 0,
      reason: null,
      attribution: 'Computed locally offline via Intl.DateTimeFormat — zero network calls.',
    };
  }

  _formatQuizView(sessionId) {
    const q = this.quizSessions.get(sessionId);
    if (!q || !q.active) {
      return {
        ok: true,
        status: 'ok',
        skillId: 'study-quiz',
        provider: 'opentdb',
        providerLabel: 'Open Trivia DB',
        sourceUrl: 'https://opentdb.com/',
        queryTime: new Date(this.nowFn()).toISOString(),
        summary: q ? `Quiz finished! Score: ${q.score}/${q.questions.length}.` : 'No active quiz.',
        items: [],
        quiz: q ? { active: false, score: q.score, total: q.questions.length, lastFeedback: q.lastFeedback } : null,
        freshness: 'fresh',
        cached: false,
        cacheAgeMs: 0,
        attribution: q?.attribution || 'General practice material via Open Trivia DB — NOT official BCA/AMCAT questions.',
      };
    }
    const cur = q.questions[q.index];
    return {
      ok: true,
      status: 'ok',
      skillId: 'study-quiz',
      provider: 'opentdb',
      providerLabel: 'Open Trivia DB',
      sourceUrl: 'https://opentdb.com/',
      queryTime: new Date(this.nowFn()).toISOString(),
      dataDate: new Date(this.nowFn()).toISOString().slice(0, 10),
      units: `Q${q.index + 1}/${q.questions.length}`,
      summary: `Q${q.index + 1}/${q.questions.length} (General practice — NOT official BCA/AMCAT): ${cur.prompt}`,
      items: cur.choices.map((c, idx) => ({
        title: `${['A', 'B', 'C', 'D'][idx]}) ${c}`,
        subtitle: '',
        detail: '',
        url: null,
      })),
      quiz: {
        active: true,
        index: q.index,
        total: q.questions.length,
        score: q.score,
        difficulty: cur.difficulty,
        prompt: cur.prompt,
        choices: cur.choices,
        lastFeedback: q.lastFeedback,
      },
      freshness: 'fresh',
      cached: false,
      cacheAgeMs: 0,
      attribution: q.attribution,
    };
  }

  answerQuiz({ sessionId = 'typed', answer = '', action = 'answer' }) {
    const q = this.quizSessions.get(sessionId);
    if (!q) {
      return { ok: false, status: 'no_results', summary: 'No active quiz session. Start one first.' };
    }
    if (action === 'stop') {
      q.active = false;
      q.lastFeedback = `Stopped early. Final score: ${q.score}/${q.index}.`;
      return this._formatQuizView(sessionId);
    }
    if (!q.active) {
      return this._formatQuizView(sessionId);
    }
    const norm = String(answer ?? '').trim().toLowerCase();
    const chosenIdx = OPTION_MAP.get(norm);
    const cur = q.questions[q.index];
    if (chosenIdx === undefined || chosenIdx >= cur.choices.length) {
      return {
        ok: false,
        status: 'missing_input',
        summary: 'Reply with A, B, C, or D (ya pehla/dusra/teesra/chautha).',
        quiz: this._formatQuizView(sessionId).quiz,
      };
    }
    const isCorrect = chosenIdx === cur.correctIndex;
    if (isCorrect) q.score += 1;
    q.lastFeedback = isCorrect
      ? `Sahi jawab! (${cur.correctLabel}: ${cur.choices[cur.correctIndex]})`
      : `Galat — sahi jawab tha ${cur.correctLabel}: ${cur.choices[cur.correctIndex]}`;
    q.index += 1;
    if (q.index >= q.questions.length) {
      q.active = false;
    }
    return this._formatQuizView(sessionId);
  }

  previewSaveResultToMemory(resultId) {
    const entry = this.lastResults.get(resultId);
    if (!entry) return { ok: false, error: 'Result expired or unavailable.' };
    if (this.memoryService?.isPrivateSession?.()) {
      return { ok: false, code: 'private_session', error: 'Cannot save during Private session.' };
    }
    const r = entry.result;
    const category = r.skillId === 'book-search' || r.skillId === 'paper-search' ? 'study' : 'projects';
    const key = stripUnsafeMarkup(`${r.skillId}_${r.dataDate || 'ref'}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 48);
    const value = stripUnsafeMarkup(
      `${r.providerLabel} (${r.dataDate || 'ref'}): ${r.summary}${r.sourceUrl ? ` [${r.sourceUrl}]` : ''}`,
      220
    );
    return {
      ok: true,
      preview: { resultId, category, normalizedKey: key, displayValue: value, sourceUrl: r.sourceUrl || null, dataDate: r.dataDate || null },
    };
  }

  async confirmSaveResultToMemory(resultId) {
    const prev = this.previewSaveResultToMemory(resultId);
    if (!prev.ok) return prev;
    if (!this.memoryService) {
      return { ok: false, code: 'desktop_only', error: 'Local memory is only available in Naina desktop app.' };
    }
    const state = this.memoryService.getPublicState();
    if (state.privateSession) {
      return { ok: false, code: 'private_session', error: 'Private session is active; nothing was saved.' };
    }
    if (!state.rememberEnabled) {
      return { ok: false, code: 'memory_disabled', error: 'Enable "Save when I say remember" in Privacy & Memory first.' };
    }
    return this.memoryService.executeExplicitRememberDirect({
      category: prev.preview.category,
      normalizedKey: prev.preview.normalizedKey,
      displayValue: prev.preview.displayValue,
    });
  }
}
