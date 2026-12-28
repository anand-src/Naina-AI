import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../memory/MemoryIntentClassifier.mjs';
import { formatKolkataDayKey } from '../memory/MemoryRetriever.mjs';

const DEFAULT_CONTEXT_TTL_MS = 180_000;

export class BrowserContextManager {
  constructor(options = {}) {
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.ttlMs = options.ttlMs ?? DEFAULT_CONTEXT_TTL_MS;
    this.activeBrowser = null;
    this.activeTabTitle = null;
    this.activeTabIndex = null;
    this.activeWorkspaceTabId = null;
    this.currentResearchTask = null;
    this.selectedResult = null;
    this.lastPageSummary = null;
    this.recentActions = [];
    this.updatedAt = 0;
  }

  isFresh() {
    return this.updatedAt > 0 && this.nowFn() - this.updatedAt <= this.ttlMs;
  }

  invalidate(reason = 'topic_changed') {
    this.activeTabTitle = null;
    this.activeTabIndex = null;
    this.activeWorkspaceTabId = null;
    this.currentResearchTask = null;
    this.selectedResult = null;
    this.lastPageSummary = null;
    if (reason === 'private_session' || reason === 'disconnect' || reason === 'end') {
      this.activeBrowser = null;
      this.recentActions = [];
    }
    this.updatedAt = 0;
  }

  invalidateOnTabClose(closedTitle = '') {
    if (!closedTitle || (this.activeTabTitle && this.activeTabTitle.toLowerCase().includes(closedTitle.toLowerCase()))) {
      this.activeTabTitle = null;
      this.activeTabIndex = null;
      this.selectedResult = null;
    }
    this.updatedAt = this.nowFn();
  }

  recordToolResult(toolName, args = {}, result = {}) {
    const now = this.nowFn();
    if (result?.browser) {
      this.activeBrowser = String(result.browser);
    } else if (args?.browser) {
      this.activeBrowser = String(args.browser);
    }

    if (toolName === 'close_browser_window' && result?.ok) {
      this.invalidateOnTabClose();
    } else if (toolName === 'browser_tab_action' && args?.action === 'close_tab' && result?.ok) {
      this.invalidateOnTabClose(result?.tab_title || '');
    } else if (toolName === 'disconnect_browser_bridge') {
      this.invalidate('disconnect');
      return;
    }

    if (result?.tab_title) {
      this.activeTabTitle = String(result.tab_title);
    }
    if (typeof result?.tab_index === 'number') {
      this.activeTabIndex = result.tab_index;
    }

    if (toolName === 'web_search' && result?.ok && Array.isArray(result.results)) {
      this.currentResearchTask = {
        query: result.query || args.query || '',
        category: result.category || args.category || 'general',
        results: result.results.slice(0, 8),
        updatedAt: now,
      };
      this.selectedResult = null;
    }

    if (toolName === 'open_search_result' && result?.ok && result?.selected_result) {
      this.selectedResult = result.selected_result;
      this.activeTabTitle = result.selected_result.title || this.activeTabTitle;
    }

    if (toolName === 'open_website' && result?.ok && result?.url) {
      this.selectedResult = {
        index: 1,
        title: result.site_name || result.tab_title || result.url,
        url: result.url,
      };
    }

    if (toolName === 'understand_webpage' && result?.ok) {
      this.lastPageSummary = {
        title: result.title || '',
        url: result.url || this.selectedResult?.url || '',
        summary: result.summary || '',
        findings: [
          ...(Array.isArray(result.answer_points) ? result.answer_points : []),
          ...(Array.isArray(result.headings) ? result.headings.slice(0, 8) : []),
        ].slice(0, 20),
        sources: (result.url || this.selectedResult?.url)
          ? [{ url: result.url || this.selectedResult?.url, title: result.title || '' }]
          : [],
        dates: Array.isArray(result.dates_found) ? result.dates_found : [],
        sourceScope: result.source_scope || 'isolated_workspace',
        updatedAt: now,
      };
    }

    if (toolName === 'compare_research_pages' && result?.ok) {
      const urls = Array.isArray(result.source_urls) ? result.source_urls : [];
      this.lastPageSummary = {
        title: result.topic || result.title || 'Multi-Tab Comparison',
        url: urls[0] || '',
        summary: result.summary || result.comparison_summary || '',
        findings: [
          ...(Array.isArray(result.common_points) ? result.common_points : []),
          ...(Array.isArray(result.differences) ? result.differences : []),
          ...(Array.isArray(result.recommendations) ? result.recommendations : []),
        ].slice(0, 25),
        sources: urls.map((u) => ({ url: String(u), title: String(u) })),
        dates: [],
        sourceScope: result.source_scope || 'public_research',
        updatedAt: now,
      };
    }

    this.recentActions.unshift({ tool: toolName, at: now, ok: Boolean(result?.ok) });
    if (this.recentActions.length > 10) this.recentActions.pop();
    this.updatedAt = now;
  }

  /**
   * Resolves natural follow-up phrases ("Doosra result kholo", "Isko Hindi mein explain karo",
   * "Important points note kar lo", "Ab previous tab par jao") strictly when context is fresh.
   */
  resolveFollowUp(rawText) {
    const text = String(rawText ?? '').trim();
    if (!text) return null;
    const lower = text.toLowerCase();

    // Topic reset clears context immediately
    const memCls = classifyMemoryOrQuietUtterance(text);
    if (memCls.topicReset || memCls.intent === MEMORY_INTENTS.MEMORY_TOPIC_RESET) {
      this.invalidate('topic_reset');
      return null;
    }

    if (!this.isFresh()) return null;

    // 1. "Doosra result kholo" / "Open result 2" / "Pehla result kholo"
    const ordinalMap = new Map([
      ['pehla', 1], ['first', 1], ['1st', 1], ['1', 1], ['पहला', 1],
      ['doosra', 2], ['dusra', 2], ['second', 2], ['2nd', 2], ['2', 2], ['दूसरा', 2],
      ['teesra', 3], ['tisra', 3], ['third', 3], ['3rd', 3], ['3', 3], ['तीसरा', 3],
      ['chautha', 4], ['fourth', 4], ['4th', 4], ['4', 4], ['चौथा', 4],
      ['paanchva', 5], ['fifth', 5], ['5th', 5], ['5', 5], ['पांचवा', 5],
    ]);
    const resMatch = text.match(
      /\b(pehla|first|1st|doosra|dusra|second|2nd|teesra|tisra|third|3rd|chautha|fourth|4th|paanchva|fifth|5th|[1-5]|पहला|दूसरा|तीसरा|चौथा|पांचवा)\b.*\b(?:result|link|risult|रिजल्ट|लिंक)\b/iu
    );
    if (resMatch && this.currentResearchTask?.results?.length) {
      const idx = ordinalMap.get(resMatch[1].toLowerCase());
      if (idx) {
        return {
          kind: 'tool',
          tool: 'open_search_result',
          args: { index: idx, ...(this.activeBrowser ? { browser: this.activeBrowser } : {}) },
        };
      }
    }

    // 2. "Isko Hindi mein explain karo" / "Is article ko Hindi mein samjhao"
    if (
      /(?:isko|is\s+article|is\s+page|is\s+website|this\s+page|this\s+article|इसको|इस\s+आर्टिकल|इस\s+पेज)/iu.test(lower) &&
      /(?:explain|samjhao|summary|summarize|batao|समझाओ|सारांश)/iu.test(lower)
    ) {
      const targetUrl = this.selectedResult?.url || this.lastPageSummary?.url || null;
      const lang = /\bhindi\b|हिंदी/iu.test(lower) ? 'hi' : /\benglish\b/iu.test(lower) ? 'en' : 'hinglish';
      return {
        kind: 'tool',
        tool: 'understand_webpage',
        args: {
          ...(targetUrl ? { url: targetUrl } : {}),
          language: lang,
          question: text,
        },
      };
    }

    // 3. "Ab previous tab par jao" / "Next tab par jao"
    if (/\b(?:previous|pichhle|pichhla|last)\s+tab\b|पिछले\s+टैब/iu.test(lower)) {
      return {
        kind: 'tool',
        tool: 'browser_tab_action',
        args: { action: 'prev_tab', ...(this.activeBrowser ? { browser: this.activeBrowser } : {}) },
      };
    }
    if (/\b(?:next|agla|agle)\s+tab\b|अगले\s+टैब/iu.test(lower)) {
      return {
        kind: 'tool',
        tool: 'browser_tab_action',
        args: { action: 'next_tab', ...(this.activeBrowser ? { browser: this.activeBrowser } : {}) },
      };
    }

    // 4. "Important points note kar lo" / "Is article ko meri memory mein save karo" / "Is website ka summary save kar lo" / "Is research ko mere BCA project se link karo"
    if (
      /(?:important\s+points\s+(?:note|save)|is\s+article\s+ko\s+meri\s+memory|is\s+website\s+ka\s+summary\s+save|research\s+ko\s+.*?\bsave\b|research\s+ko\s+.*?\blink\b|notes\s+obsidian\s+mein\s+bana|is\s+page\s+ka\s+summary\s+save)/iu.test(
        lower
      )
    ) {
      let relatedProject = null;
      const linkMatch = text.match(/\bmere\s+([A-Za-z0-9_-]{2,32})\s+(?:project|notes?|course)\s+se\s+link\b/iu);
      if (linkMatch?.[1]) {
        relatedProject = linkMatch[1].trim();
      }
      return {
        kind: 'save_research_to_obsidian',
        relatedProject,
        rawText: text,
      };
    }

    return null;
  }

  _buildStableResearchSlug(title, primaryUrl = '') {
    const asciiBase = String(title || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 36);
    const hash = crypto
      .createHash('sha256')
      .update(`${String(title || '').normalize('NFKC').trim().toLowerCase()}|${String(primaryUrl || '').trim()}`, 'utf8')
      .digest('hex')
      .slice(0, 8);
    return asciiBase ? `${asciiBase}-${hash}` : `research-${hash}`;
  }

  /**
   * Formats and saves COMPLETE structured web research into Naina Brain (dedicated SQLite `research_notes`
   * + complete Obsidian Markdown note under `Knowledge/Research/` + disk & SQLite readback verification).
   */
  async saveResearchToObsidian({
    memoryService,
    title = '',
    summary = '',
    findings = [],
    sourceUrls = [],
    sourceTitles = [],
    relatedProject = null,
    topicFolder = 'Knowledge',
    tags = [],
    userNotes = '',
    interpretation = '',
  }) {
    if (!memoryService || !memoryService.store?.available) {
      return { ok: false, error: 'Personal memory / Obsidian service is unavailable.' };
    }
    const pub = memoryService.getPublicState();
    if (pub.privateSession) {
      return { ok: false, status: 'private_session', error: 'Private session active hai — web research save nahi ki gayi.' };
    }
    if (!pub.rememberEnabled) {
      return { ok: false, status: 'remember_disabled', error: 'Memory saving OFF hai. Settings → Memory mein ON karein.' };
    }

    const rawTitle = String(title || this.lastPageSummary?.title || this.selectedResult?.title || '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 160);
    const cleanSummary = String(summary || this.lastPageSummary?.summary || '').trim().slice(0, 8000);

    const findingList = Array.from(
      new Set(
        [
          ...(Array.isArray(findings) && findings.length ? findings : this.lastPageSummary?.findings || []),
        ]
          .map((f) => String(f ?? '').trim())
          .filter(Boolean)
      )
    ).slice(0, 50);

    // Collect all relevant source URLs + titles without dropping secondary sources
    const sourceMap = new Map();
    const pushSource = (url, stitle = '') => {
      const u = String(url ?? '').trim();
      if (!/^https?:\/\//i.test(u)) return;
      const prev = sourceMap.get(u);
      const t = String(stitle || '').trim() || prev?.title || '';
      sourceMap.set(u, { url: u, title: t });
    };
    if (Array.isArray(sourceUrls)) {
      sourceUrls.forEach((u, idx) => pushSource(u, Array.isArray(sourceTitles) ? sourceTitles[idx] || '' : ''));
    }
    if (Array.isArray(this.lastPageSummary?.sources)) {
      for (const s of this.lastPageSummary.sources) pushSource(s?.url, s?.title);
    }
    if (this.lastPageSummary?.url) pushSource(this.lastPageSummary.url, this.lastPageSummary.title || '');
    if (this.selectedResult?.url) pushSource(this.selectedResult.url, this.selectedResult.title || '');
    if (Array.isArray(this.currentResearchTask?.results)) {
      for (const r of this.currentResearchTask.results) pushSource(r?.url, r?.title);
    }
    const sources = Array.from(sourceMap.values()).slice(0, 25);
    const urls = sources.map((s) => s.url);

    // Never fabricate a placeholder note from empty/unavailable research context!
    if (!rawTitle && !cleanSummary && findingList.length === 0 && sources.length === 0) {
      return {
        ok: false,
        status: 'empty_research',
        error: 'Koi verified research summary, findings ya sources save karne ke liye available nahi hain.',
      };
    }

    const cleanTitle = rawTitle || sources[0]?.title || urls[0] || '';
    if (!cleanTitle || (!cleanSummary && findingList.length === 0 && sources.length === 0)) {
      return {
        ok: false,
        status: 'empty_research',
        error: 'Research context adhoora hai — pehle search ya page summary run karein.',
      };
    }

    const retrievalDate = formatKolkataDayKey(this.nowFn());
    const slug = this._buildStableResearchSlug(cleanTitle, urls[0] || '');
    const noteId = `res-${slug}`;
    const folderPrefix =
      topicFolder === 'Studies'
        ? 'Studies/Research'
        : topicFolder === 'Projects'
          ? 'Projects/Research'
          : 'Knowledge/Research';
    const relPath = `${folderPrefix}/${slug}.md`;
    const mergedTags = Array.from(
      new Set(['web-research', ...(Array.isArray(tags) ? tags : []), ...(relatedProject ? [String(relatedProject)] : [])].map((t) => String(t).trim()).filter(Boolean))
    );
    const cleanUserNotes = String(userNotes || '').trim().slice(0, 2000);
    const cleanInterpretation = String(interpretation || '').trim().slice(0, 2000);

    // 1. Persist COMPLETE full-fidelity data inside encrypted SQLite `research_notes`
    const sqlRes =
      typeof memoryService.store.saveResearchNote === 'function'
        ? memoryService.store.saveResearchNote({
            noteId,
            slug,
            title: cleanTitle,
            summary: cleanSummary,
            findings: findingList,
            sources,
            relatedProject: relatedProject ? String(relatedProject) : null,
            topicFolder,
            tags: mergedTags,
            userNotes: cleanUserNotes,
            interpretation: cleanInterpretation,
            relPath,
            retrievedAt: retrievalDate,
          })
        : { ok: false, error: 'saveResearchNote missing on store' };

    const sqliteVerifiedNote =
      sqlRes.ok && typeof memoryService.store.getResearchNote === 'function'
        ? memoryService.store.getResearchNote(noteId)
        : null;
    const sqliteVerified = Boolean(
      sqliteVerifiedNote &&
        sqliteVerifiedNote.title === cleanTitle &&
        sqliteVerifiedNote.summary === cleanSummary
    );

    // 2. Write complete structured Markdown note directly to connected Obsidian vault (with readback!)
    let diskConfirmed = false;
    let obsidianRelPath = null;
    const settings = typeof memoryService._getSettings === 'function' ? memoryService._getSettings() : {};
    if (
      pub.vaultConnected &&
      settings.vaultPath &&
      memoryService.vaultAdapter &&
      !settings.vaultSyncPaused
    ) {
      try {
        const resolved = memoryService.vaultAdapter.resolveSafeManagedPath(settings.vaultPath, relPath);
        if (resolved?.fullPath) {
          fs.mkdirSync(path.dirname(resolved.fullPath), { recursive: true });
          const mdLines = [
            '---',
            `id: ${JSON.stringify(noteId)}`,
            `slug: ${JSON.stringify(slug)}`,
            `title: ${JSON.stringify(cleanTitle)}`,
            'type: "research-note"',
            `retrieved_at: ${JSON.stringify(retrievalDate)}`,
            `topic_folder: ${JSON.stringify(folderPrefix)}`,
            ...(relatedProject ? [`related_project: ${JSON.stringify(String(relatedProject))}`] : []),
            `tags: ${JSON.stringify(mergedTags)}`,
            `sources_count: ${sources.length}`,
            '---',
            '',
            `# ${cleanTitle}`,
            '',
            '## Summary',
            cleanSummary || '_Summary not provided; see findings and sources below._',
            '',
            '## Key Findings',
            ...(findingList.length > 0
              ? findingList.map((f) => `- ${f}`)
              : ['- _No discrete findings extracted._']),
            '',
            '## Sources',
            ...(sources.length > 0
              ? sources.map((s, idx) =>
                  s.title ? `${idx + 1}. [${s.title}](${s.url})` : `${idx + 1}. <${s.url}>`
                )
              : ['- _No external source URLs recorded._']),
            '',
            ...(cleanUserNotes ? ['## User Notes', cleanUserNotes, ''] : []),
            '## Assistant Interpretation & Provenance',
            cleanInterpretation ||
              'Sourced sections above reflect retrieved public web results/visible page text. Unverified inferences are excluded.',
            '',
            `Retrieved on: \`${retrievalDate}\` (Asia/Kolkata)`,
            ...(relatedProject ? [`Related link: [[${relatedProject}]]`] : []),
            '',
          ];
          const mdText = mdLines.join('\n');
          fs.writeFileSync(resolved.fullPath, mdText, 'utf8');
          const readback = fs.readFileSync(resolved.fullPath, 'utf8');
          if (readback.includes(cleanTitle) && (!cleanSummary || readback.includes(cleanSummary.slice(0, 80)))) {
            diskConfirmed = true;
            obsidianRelPath = resolved.relPath || relPath;
          }
        }
      } catch {
        diskConfirmed = false;
      }
    }

    // 3. Maintain searchable index entry in `memories` so natural semantic recall finds it
    const category =
      topicFolder === 'Studies' ? 'study' : topicFolder === 'Projects' ? 'projects' : 'knowledge';
    const normalizedKey = `research_${slug.replace(/[^a-z0-9]+/g, '_').slice(0, 48)}`;
    const compactIndex = [
      cleanTitle,
      cleanSummary ? cleanSummary.slice(0, 110) : '',
      urls[0] || '',
      `(${sources.length} sources · ${retrievalDate})`,
    ]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 238);

    const indexSave = await memoryService.addOrUpdateFromUi({
      category,
      normalizedKey,
      displayValue: compactIndex,
      tags: mergedTags,
      related: relatedProject ? [String(relatedProject)] : [],
      source: 'web_research',
    });

    if (!sqliteVerified && !indexSave?.ok) {
      return {
        ok: false,
        status: 'save_failed',
        error: sqlRes.error || indexSave?.error || 'Could not save research note.',
      };
    }

    return {
      ok: true,
      noteId,
      slug,
      status: diskConfirmed ? 'saved_to_obsidian_and_sqlite' : 'saved_to_sqlite',
      diskConfirmed,
      sqliteVerified,
      item: indexSave?.item || null,
      title: cleanTitle,
      summary: cleanSummary,
      findings: findingList,
      sources,
      sourceUrls: urls,
      retrievalDate,
      relatedProject: relatedProject ? String(relatedProject) : null,
      userNotes: cleanUserNotes,
      interpretation: cleanInterpretation,
      relPath: obsidianRelPath || indexSave?.item?.relPath || null,
      message: diskConfirmed
        ? `Complete research "${cleanTitle}" (${findingList.length} findings, ${sources.length} sources) Obsidian (Naina Brain/${obsidianRelPath}) aur SQLite mein verify ho gayi.`
        : `Complete research "${cleanTitle}" (${findingList.length} findings, ${sources.length} sources) SQLite mein save ho gayi${pub.vaultConnected ? '' : ' (Obsidian vault connected nahi hai)'}.`,
    };
  }

  getPublicSnapshot() {
    return {
      fresh: this.isFresh(),
      activeBrowser: this.activeBrowser,
      activeTabTitle: this.activeTabTitle,
      activeTabIndex: this.activeTabIndex,
      currentResearchQuery: this.currentResearchTask?.query || null,
      researchResultsCount: this.currentResearchTask?.results?.length || 0,
      selectedResult: this.selectedResult,
      lastPageTitle: this.lastPageSummary?.title || null,
      lastPageUrl: this.lastPageSummary?.url || null,
      recentActionsCount: this.recentActions.length,
    };
  }
}
