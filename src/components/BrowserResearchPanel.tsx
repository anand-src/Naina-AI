import { useEffect, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type { BrowserScopeService, BrowserScopeState } from '../browser/browserScopeService';
import type { ScreenShareStatus } from '../types';

type BrowserTabKey = 'tabs' | 'research' | 'monitor' | 'guidance';

interface TabSummary {
  tab_id: string;
  url: string;
  title: string;
  retrieved_at: string;
  is_official?: boolean;
  notice_type?: string;
  publication_date?: string | null;
  exam_date?: string | null;
  untrusted_warnings?: string[];
  active?: boolean;
}

interface CitationItem {
  tab_id: string;
  url: string;
  hostname?: string;
  title: string;
  retrieved_at: string;
  is_official?: boolean;
  official_status?: string;
  official_basis?: string;
  institution_match?: string;
  notice_type?: string;
  publication_date?: string | null;
  revision_date?: string | null;
  exam_date?: string | null;
  application_deadline?: string | null;
  supporting_evidence: string;
  untrusted_warnings?: string[];
}

interface BrowserResearchPanelProps {
  isDesktop: boolean;
  screenStatus: ScreenShareStatus;
  screenLabel: string | null;
  hasAuthorizedFolder: boolean;
  browserService?: BrowserScopeService;
  browserState?: BrowserScopeState;
  onStopScreenShare: () => void;
  onEmergencyStop: () => void;
}

export function BrowserResearchPanel({
  isDesktop,
  screenStatus,
  screenLabel,
  hasAuthorizedFolder,
  browserService,
  browserState,
  onStopScreenShare,
  onEmergencyStop,
}: BrowserResearchPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [subTab, setSubTab] = useState<BrowserTabKey>('tabs');
  const [urlInput, setUrlInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [tabs, setTabs] = useState<TabSummary[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [activePreview, setActivePreview] = useState<Record<string, unknown> | null>(null);
  const [summaryLang, setSummaryLang] = useState<'hinglish' | 'hi' | 'en'>('hinglish');
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [summaryMode, setSummaryMode] = useState<string | null>(null);
  const [followLinks, setFollowLinks] = useState(false);
  const [compareIds, setCompareIds] = useState<Set<string>>(new Set());
  const [compareResult, setCompareResult] = useState<Record<string, unknown> | null>(null);
  const [bookmarks, setBookmarks] = useState<Array<{ id: string; url: string; title: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Download & form preview
  const [dlUrl, setDlUrl] = useState('');
  const [dlDest, setDlDest] = useState('downloaded_file.pdf');
  const [dlPreview, setDlPreview] = useState<Record<string, unknown> | null>(null);
  const [formPreview, setFormPreview] = useState<Record<string, unknown> | null>(null);

  // Research state
  const [researchQuery, setResearchQuery] = useState('');
  const [researchCategory, setResearchCategory] = useState<
    'exam_notice' | 'internship' | 'scholarship' | 'product_comparison' | 'college'
  >('exam_notice');
  const [university, setUniversity] = useState('');
  const [researchUrls, setResearchUrls] = useState('');
  const [citations, setCitations] = useState<CitationItem[]>([]);
  const [researchMeta, setResearchMeta] = useState<{
    coverage?: string;
    uncertainty?: string;
    differences?: string[];
    errors?: Array<{ url: string; error?: string }>;
  } | null>(null);
  const [exportFile, setExportFile] = useState('research_report.md');

  // Monitor state
  const [monUrl, setMonUrl] = useState('');
  const [monInterval, setMonInterval] = useState('60');
  const [monitors, setMonitors] = useState<Array<Record<string, unknown>>>([]);

  // Guidance cues cleared strictly on pause/stop/source change
  const [guidanceCue, setGuidanceCue] = useState<string | null>(null);
  const [browserCaps, setBrowserCaps] = useState<{
    default_browser?: string | null;
    integration_mode?: string;
    extension_connected?: boolean;
    browsers?: Array<{ id: string; name: string; installed: boolean; default?: boolean; running?: boolean; capability?: string }>;
  } | null>(null);
  const [nainaBookmarks, setNainaBookmarks] = useState<Array<{ id: string; title: string; url: string; folder?: string }>>([]);
  const [webSearchResults, setWebSearchResults] = useState<Array<{ index: number; title: string; url: string; snippet?: string; source?: string }>>([]);
  const [shortcutName, setShortcutName] = useState('');
  const [shortcutUrl, setShortcutUrl] = useState('');
  const [extStatus, setExtStatus] = useState<{
    connected?: boolean;
    health_state?: string;
    browser?: string | null;
    registered_browsers?: string[];
  } | null>(null);
  const [extIdInput, setExtIdInput] = useState('');
  const [showBridgeSetup, setShowBridgeSetup] = useState(false);

  const refreshBrowserCapabilities = async () => {
    if (!isDesktop) return;
    const res = await desktopBridge.browser.runTool('get_browser_capabilities', {});
    if (res.ok) {
      setBrowserCaps(res as typeof browserCaps);
    }
    const extRes = await desktopBridge.browser.runTool('browser_extension_status', {});
    if (extRes && typeof extRes === 'object') {
      setExtStatus(extRes as typeof extStatus);
    }
    const bmRes = await desktopBridge.browser.runTool('browser_bookmark_action', { action: 'list' });
    if (bmRes.ok && Array.isArray(bmRes.bookmarks)) {
      setNainaBookmarks(bmRes.bookmarks as typeof nainaBookmarks);
    }
  };

  useEffect(() => {
    if (expanded && isDesktop) {
      void refreshBrowserCapabilities();
    }
  }, [expanded, isDesktop]);

  useEffect(() => {
    if (screenStatus !== 'active') {
      setGuidanceCue(null);
    }
  }, [screenStatus, screenLabel]);

  const refreshTabs = async () => {
    const res = await desktopBridge.browser.runTool('p11_list_tabs', {});
    if (res.ok) {
      setTabs(Array.isArray(res.tabs) ? (res.tabs as TabSummary[]) : []);
      setActiveTabId(typeof res.active_tab_id === 'string' ? res.active_tab_id : null);
    }
  };

  const refreshBookmarks = async () => {
    const res = await desktopBridge.browser.runTool('p11_bookmark_list', {});
    if (res.ok && Array.isArray(res.bookmarks)) {
      setBookmarks(res.bookmarks as Array<{ id: string; url: string; title: string }>);
    }
  };

  const refreshMonitors = async () => {
    const res = await desktopBridge.browser.runTool('p11_monitor_list', {});
    if (res.ok && Array.isArray(res.monitors)) {
      setMonitors(res.monitors as Array<Record<string, unknown>>);
    }
  };

  const handleOpenTab = async () => {
    if (!urlInput.trim()) return;
    setBusy(true);
    setSummaryText(null);
    setDlPreview(null);
    setFormPreview(null);
    try {
      const res = await desktopBridge.browser.runTool('p11_open_tab', { url: urlInput.trim() });
      if (res.ok && res.tab && typeof res.tab === 'object') {
        setActivePreview(res.tab as Record<string, unknown>);
        setStatusMsg(`Opened isolated tab: ${String((res.tab as Record<string, unknown>).title || '')}`);
        await refreshTabs();
      } else {
        setStatusMsg(String(res.error || 'Could not open website.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExternalSearch = async (kind: 'google' | 'youtube') => {
    if (!searchQuery.trim()) return;
    const res = await desktopBridge.browser.runTool('p11_open_external', {
      kind,
      target: searchQuery.trim(),
    });
    setStatusMsg(res.ok ? `Opened ${kind} search in your browser.` : String(res.error || 'Search launch failed.'));
  };

  const handleSelectTab = async (tabId: string) => {
    const res = await desktopBridge.browser.runTool('p11_select_tab', { tab_id: tabId });
    if (res.ok && res.tab) {
      setActiveTabId(tabId);
      setActivePreview(res.tab as Record<string, unknown>);
      setSummaryText(null);
    }
  };

  const handleCloseTab = async (tabId: string) => {
    await desktopBridge.browser.runTool('p11_close_tab', { tab_id: tabId });
    if (activeTabId === tabId) {
      setActivePreview(null);
      setSummaryText(null);
    }
    await refreshTabs();
  };

  const handleDisconnectAll = async () => {
    await desktopBridge.browser.runTool('p11_disconnect_all', {});
    setTabs([]);
    setActiveTabId(null);
    setActivePreview(null);
    setSummaryText(null);
    setCompareIds(new Set());
    setCompareResult(null);
    setGuidanceCue(null);
    setStatusMsg('Disconnected all isolated browser tabs and stopped active monitors.');
    await refreshMonitors();
  };

  useEffect(() => {
    browserService?.setSelection(activeTabId, Array.from(compareIds));
  }, [activeTabId, compareIds, browserService]);

  useEffect(() => {
    if (browserState?.lastSummary) {
      setSummaryText(browserState.lastSummary);
      setSummaryMode(browserState.lastSummaryMode);
    }
  }, [browserState?.lastSummary, browserState?.lastSummaryMode]);

  useEffect(() => {
    if (browserState?.lastCompare) {
      setCompareResult(browserState.lastCompare);
    }
  }, [browserState?.lastCompare]);

  const handleSummarize = async () => {
    if (!activeTabId) return;
    setBusy(true);
    try {
      const res = await desktopBridge.browser.runTool('p11_summarize_tab', {
        tab_id: activeTabId,
        language: summaryLang,
        query: researchQuery.trim(),
      });
      setSummaryText(res.ok ? String(res.summary || '') : String(res.error || 'Summarize failed.'));
      setSummaryMode(res.ok ? String(res.summary_mode || '') : null);
    } finally {
      setBusy(false);
    }
  };

  const handleCompare = async () => {
    if (compareIds.size < 2) return;
    const res = await desktopBridge.browser.runTool('p11_compare_tabs', {
      tab_ids: Array.from(compareIds).slice(0, 3),
    });
    setCompareResult(res);
  };

  const handleBookmark = async () => {
    if (!activeTabId) return;
    const res = await desktopBridge.browser.runTool('p11_bookmark_add', { tab_id: activeTabId });
    if (res.ok) {
      setStatusMsg('Saved local bookmark.');
      await refreshBookmarks();
    }
  };

  const handlePreviewDownload = async () => {
    if (!activeTabId || !dlUrl.trim()) return;
    const res = await desktopBridge.browser.runTool('p11_preview_download', {
      tab_id: activeTabId,
      download_url: dlUrl.trim(),
      dest_rel: dlDest.trim() || 'downloaded_file.pdf',
    });
    setDlPreview(res);
  };

  const handlePreviewForm = async () => {
    if (!activeTabId) return;
    const res = await desktopBridge.browser.runTool('p11_preview_form_fill', {
      tab_id: activeTabId,
      form_index: 0,
      values: {},
    });
    setFormPreview(res);
  };

  const handleRunResearch = async () => {
    if (!researchQuery.trim()) return;
    setBusy(true);
    setCitations([]);
    setResearchMeta(null);
    try {
      const urlList = researchUrls
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await desktopBridge.browser.runTool('p11_research_sources', {
        query: researchQuery.trim(),
        category: researchCategory,
        mode: urlList.length > 0 ? 'check_links' : 'search_web',
        follow_same_origin_links: followLinks,
        ...(university.trim() ? { university: university.trim() } : {}),
        urls: urlList,
      });
      if (res.ok || res.status === 'partial') {
        const list = Array.isArray(res.citations) ? (res.citations as CitationItem[]) : [];
        setCitations(list);
        setResearchMeta({
          coverage: list.length > 0 ? String(res.coverage_label || 'latest among sources checked') : undefined,
          uncertainty: String(res.uncertainty || ''),
          differences: Array.isArray(res.differences) ? (res.differences as string[]) : [],
          errors: Array.isArray(res.errors) ? (res.errors as Array<{ url: string; error?: string }>) : [],
        });
        setStatusMsg(
          res.status === 'partial'
            ? `Partial: ${list.length} verified source(s), ${(res.errors as unknown[])?.length || 0} failed.`
            : `Checked ${list.length} verified source(s) (${String(res.coverage_label || '')}).`
        );
        await refreshTabs();
      } else {
        setCitations([]);
        setResearchMeta(null);
        setStatusMsg(`[${String(res.status || 'incomplete')}] ${String(res.error || 'Research request incomplete.')}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportReport = async () => {
    if (citations.length === 0 || !exportFile.trim()) return;
    const md = [
      `# Research Report: ${researchQuery}`,
      `Coverage: ${researchMeta?.coverage || 'latest among sources checked'}`,
      researchMeta?.uncertainty ? `Note: ${researchMeta.uncertainty}` : '',
      '',
      ...citations.map(
        (c, i) =>
          `## ${i + 1}. ${c.title}\n- URL: ${c.url}\n- Retrieved: ${c.retrieved_at}\n- Type: ${c.notice_type || 'general'}\n- Publication date: ${c.publication_date || 'N/A'}\n- Exam date: ${c.exam_date || 'N/A'}\n- Evidence: ${c.supporting_evidence}\n`
      ),
    ].join('\n');
    const res = await desktopBridge.browser.runTool('p11_export_report', {
      out_rel: exportFile.trim(),
      report_markdown: md,
    });
    setStatusMsg(res.ok ? `Exported report to ${String(res.output)} (${String(res.output_bytes)} B).` : String(res.error || 'Export failed.'));
  };

  const handleAddMonitor = async () => {
    if (!monUrl.trim()) return;
    const res = await desktopBridge.browser.runTool('p11_monitor_configure', {
      url: monUrl.trim(),
      interval_minutes: Number(monInterval) || 60,
    });
    setStatusMsg(res.ok ? 'Monitor configured (manual/opt-in check).' : String(res.error || 'Failed to add monitor.'));
    await refreshMonitors();
  };

  const warnings = Array.isArray(activePreview?.untrusted_warnings)
    ? (activePreview!.untrusted_warnings as string[])
    : [];

  return (
    <section
      aria-label="Browser workspace, verified research and screen guidance"
      data-testid="browser-research-section"
      className="flex flex-col gap-2.5 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Browser Workspace, Verified Research &amp; Screen Guidance</h3>
          <p className="text-xs text-soft">
            Isolated read-only workspace — zero access to your default browser profile or cookies.
          </p>
        </div>
        <button
          type="button"
          data-testid="browser-panel-expand-btn"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-accent hover:bg-raised"
        >
          {expanded ? 'Hide workspace' : 'Open workspace'}
        </button>
      </div>

      {!isDesktop && (
        <p className="text-xs text-amber-300">
          Isolated HTTP(S) browser workspace &amp; research require the Naina Desktop app.
        </p>
      )}

      {expanded && isDesktop && (
        <div className="flex flex-col gap-2.5 text-xs">
          {/* Compact Real Browser Integration Summary (Phase 14) */}
          <div
            data-testid="real-browser-controls-card"
            className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5 text-[11px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-ink">Desktop Browser Integration</div>
                <div className="text-[10px] text-soft">
                  Mode:{' '}
                  <strong className="text-ink">
                    {browserCaps?.extension_connected ? 'Extension Bridge Connected' : 'Windows UIA Fallback'}
                  </strong>{' '}
                  · Zero cookie/password access · Routine tab/scroll/zoom actions direct in Smart Mode
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1 text-[10px] text-soft">
                  <span>Default:</span>
                  <select
                    aria-label="Default browser"
                    data-testid="default-browser-select"
                    value={browserCaps?.default_browser || ''}
                    onChange={(e) => {
                      const val = e.target.value || null;
                      setBrowserCaps((prev) => (prev ? { ...prev, default_browser: val } : prev));
                      void desktopBridge.browser
                        .runTool('set_default_browser', { browser: val })
                        .then(() => refreshBrowserCapabilities());
                    }}
                    className="rounded border border-line bg-inset px-1.5 py-0.5 text-[11px] text-ink"
                  >
                    <option value="">Auto (Chrome → Edge → Brave → Firefox)</option>
                    <option value="chrome">Google Chrome</option>
                    <option value="edge">Microsoft Edge</option>
                    <option value="brave">Brave</option>
                    <option value="firefox">Mozilla Firefox</option>
                  </select>
                </label>
                <button
                  type="button"
                  data-testid="toggle-extension-setup-btn"
                  onClick={() => setShowBridgeSetup((v) => !v)}
                  className="rounded border border-line bg-inset px-2 py-0.5 text-[10px] text-ink hover:bg-raised"
                >
                  {showBridgeSetup ? 'Hide bridge setup' : 'Extension bridge'}
                </button>
                <button
                  type="button"
                  data-testid="disconnect-real-browser-btn"
                  onClick={() => {
                    void desktopBridge.browser
                      .runTool('disconnect_browser_bridge', {})
                      .then(() => {
                        setStatusMsg('Disconnected browser bridge & cleared active research context.');
                        return refreshBrowserCapabilities();
                      });
                  }}
                  className="rounded border border-line bg-inset px-2 py-0.5 text-[10px] text-ink hover:bg-raised"
                >
                  Disconnect browser
                </button>
              </div>
            </div>

            {showBridgeSetup && (
              <div
                data-testid="browser-extension-setup-card"
                className="space-y-1.5 rounded border border-line/80 bg-inset p-2 text-[10px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    Native Messaging Host ({extStatus?.health_state === 'connected'
                      ? `Connected · ${extStatus.browser || 'browser'}`
                      : extStatus?.health_state === 'registered_waiting'
                        ? `Registered (${(extStatus.registered_browsers || []).join(', ')}) · Waiting for browser`
                        : 'Not registered yet'})
                  </span>
                  <button
                    type="button"
                    data-testid="open-extension-folder-btn"
                    onClick={() => void desktopBridge.browser.runTool('browser_extension_open_folder', {})}
                    className="rounded border border-line bg-surface px-2 py-0.5 text-[10px] text-ink hover:bg-raised"
                  >
                    Open extension folder
                  </button>
                </div>
                <p className="text-soft">
                  1) Load unpacked extension folder in Chrome/Edge → Developer Mode. 2) Paste the 32-char Extension ID below &amp; click Register Host.
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    data-testid="extension-id-input"
                    value={extIdInput}
                    onChange={(e) => setExtIdInput(e.target.value)}
                    placeholder="32-char Chrome/Edge extension ID…"
                    className="min-w-[200px] flex-1 rounded border border-line bg-surface px-2 py-1 text-[10px] text-ink"
                  />
                  <button
                    type="button"
                    data-testid="register-native-host-btn"
                    onClick={async () => {
                      const res = await desktopBridge.browser.runTool('browser_extension_register', {
                        extension_id: extIdInput.trim(),
                      });
                      setStatusMsg(
                        res.ok
                          ? `Native host registered for ${(Array.isArray(res.registeredBrowsers) ? res.registeredBrowsers : []).join(', ')}.`
                          : String(res.error || 'Registration failed.')
                      );
                      await refreshBrowserCapabilities();
                    }}
                    className="rounded bg-action px-2 py-1 text-[10px] font-semibold text-white"
                  >
                    Register host
                  </button>
                  <button
                    type="button"
                    data-testid="unregister-native-host-btn"
                    onClick={async () => {
                      const res = await desktopBridge.browser.runTool('browser_extension_unregister', {});
                      setStatusMsg(res.ok ? 'Native host registration removed.' : 'Could not unregister.');
                      await refreshBrowserCapabilities();
                    }}
                    className="rounded border border-line bg-surface px-2 py-1 text-[10px] text-ink"
                  >
                    Unregister
                  </button>
                </div>
              </div>
            )}

            {Array.isArray(browserCaps?.browsers) && (
              <div className="flex flex-wrap gap-1.5" data-testid="available-browsers-list">
                {browserCaps.browsers.map((b) => (
                  <span
                    key={b.id}
                    className={`rounded-full border px-2 py-0.5 text-[10px] ${
                      b.installed
                        ? b.running
                          ? 'border-emerald-400/50 bg-emerald-500/10 text-emerald-200'
                          : 'border-line bg-inset text-ink'
                        : 'border-line/50 bg-inset text-soft opacity-60'
                    }`}
                  >
                    {b.name}: {b.installed ? (b.running ? 'Running' : 'Installed') : 'Unavailable'}
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                data-testid="p14-web-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Web search / YouTube / URL (e.g. Python beginner course Hindi)…"
                className="min-w-[180px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
              />
              <button
                type="button"
                data-testid="p14-web-search-btn"
                onClick={async () => {
                  if (!searchQuery.trim()) return;
                  setBusy(true);
                  try {
                    const res = await desktopBridge.browser.runTool('web_search', { query: searchQuery.trim() });
                    if (res.ok && Array.isArray(res.results)) {
                      setWebSearchResults(res.results as typeof webSearchResults);
                      setStatusMsg(String(res.message || `${res.results.length} results found.`));
                    } else {
                      setWebSearchResults([]);
                      setStatusMsg(String(res.error || 'Search unavailable.'));
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded bg-action px-2.5 py-1 text-[11px] font-semibold text-white"
              >
                Research
              </button>
              <button
                type="button"
                data-testid="p14-open-site-btn"
                onClick={async () => {
                  if (!searchQuery.trim()) return;
                  const res = await desktopBridge.browser.runTool('open_website', {
                    url: searchQuery.trim(),
                    ...(browserCaps?.default_browser ? { browser: browserCaps.default_browser } : {}),
                  });
                  setStatusMsg(String(res.message || res.error || (res.ok ? 'Opened website.' : 'Failed.')));
                }}
                className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
              >
                Open site
              </button>
            </div>

            {webSearchResults.length > 0 && (
              <div className="space-y-1 rounded border border-line bg-inset p-2" data-testid="p14-search-results">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">Current Research ({webSearchResults.length})</span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      data-testid="p14-save-obsidian-btn"
                      onClick={async () => {
                        const res = await desktopBridge.browser.runTool('p14_save_research_to_obsidian', {
                          title: searchQuery.trim() || 'Web Research',
                          summary: webSearchResults[0]?.snippet || webSearchResults[0]?.title || '',
                          findings: webSearchResults.slice(0, 3).map((r) => `${r.title}: ${r.snippet || ''}`),
                          sourceUrls: webSearchResults.slice(0, 3).map((r) => r.url),
                          topicFolder: 'Knowledge',
                        });
                        setStatusMsg(String(res.message || res.error || 'Done.'));
                      }}
                      className="rounded border border-accent/60 bg-action/20 px-2 py-0.5 text-[10px] text-accent"
                    >
                      Save to Obsidian
                    </button>
                    <button
                      type="button"
                      onClick={() => setWebSearchResults([])}
                      className="rounded border border-line px-1.5 py-0.5 text-[10px] text-soft"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                {webSearchResults.map((r) => (
                  <div key={r.index} className="flex items-center justify-between gap-2 border-t border-line/40 pt-1">
                    <div className="min-w-0 flex-1 truncate">
                      <span className="font-medium text-ink">
                        {r.index}. {r.title}
                      </span>{' '}
                      <span className="text-[10px] text-soft">({r.source})</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void desktopBridge.browser.openExternal(r.url)}
                      className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] text-accent"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            )}

            <details className="rounded border border-line/70 bg-inset px-2 py-1 text-[10px]">
              <summary className="cursor-pointer font-medium text-ink">
                Saved Bookmarks ({nainaBookmarks.length}) &amp; Custom Shortcuts
              </summary>
              <div className="mt-1.5 space-y-1.5">
                <div className="flex flex-wrap gap-1">
                  <input
                    type="text"
                    value={shortcutName}
                    onChange={(e) => setShortcutName(e.target.value)}
                    placeholder="Shortcut name"
                    className="w-28 rounded border border-line bg-surface px-1.5 py-0.5 text-[10px]"
                  />
                  <input
                    type="url"
                    value={shortcutUrl}
                    onChange={(e) => setShortcutUrl(e.target.value)}
                    placeholder="https://..."
                    className="min-w-[140px] flex-1 rounded border border-line bg-surface px-1.5 py-0.5 text-[10px]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!shortcutName.trim() || !shortcutUrl.trim()) return;
                      const res = await desktopBridge.browser.runTool('add_website_shortcut', {
                        name: shortcutName.trim(),
                        url: shortcutUrl.trim(),
                      });
                      if (res.ok) {
                        setShortcutName('');
                        setShortcutUrl('');
                        setStatusMsg(`Saved website shortcut: ${String(res.name)}`);
                      }
                    }}
                    className="rounded border border-line bg-surface px-2 py-0.5 text-[10px] text-ink"
                  >
                    Add shortcut
                  </button>
                </div>
                {nainaBookmarks.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-ink">
                      [{b.folder || 'Research'}] {b.title}
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => void desktopBridge.browser.openExternal(b.url)}
                        className="rounded border border-line px-1 text-accent"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await desktopBridge.browser.runTool('browser_bookmark_action', { action: 'remove', id: b.id });
                          await refreshBrowserCapabilities();
                        }}
                        className="rounded border border-line px-1 text-rose-300"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </div>

          {/* Sub-tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1" role="tablist">
              {([
                ['tabs', 'Browser Tabs'],
                ['research', 'Verified Research'],
                ['monitor', 'Change Monitor'],
                ['guidance', 'Screen Guidance'],
              ] as Array<[BrowserTabKey, string]>).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  data-testid={`browser-tab-${id}`}
                  aria-selected={subTab === id}
                  onClick={() => {
                    setSubTab(id);
                    if (id === 'tabs') {
                      void refreshTabs();
                      void refreshBookmarks();
                    } else if (id === 'monitor') {
                      void refreshMonitors();
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                    subTab === id
                      ? 'border-accent bg-action/20 text-accent'
                      : 'border-line bg-surface text-soft hover:bg-raised'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {tabs.length > 0 && (
              <button
                type="button"
                data-testid="browser-disconnect-btn"
                onClick={() => void handleDisconnectAll()}
                className="rounded border border-rose-400/50 bg-surface px-2 py-0.5 text-[11px] text-rose-300"
              >
                Disconnect all ({tabs.length})
              </button>
            )}
          </div>

          {/* BROWSER TABS */}
          {subTab === 'tabs' && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap gap-1.5">
                <input
                  type="url"
                  data-testid="browser-url-input"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.edu/notice"
                  className="min-w-[180px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                />
                <button
                  type="button"
                  data-testid="browser-open-tab-btn"
                  disabled={busy}
                  onClick={() => void handleOpenTab()}
                  className="rounded bg-action px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  Open isolated tab
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Google or YouTube safely…"
                  className="min-w-[160px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                />
                <button type="button" onClick={() => void handleExternalSearch('google')} className="rounded border border-line bg-inset px-2 py-1 text-[11px]">Google</button>
                <button type="button" onClick={() => void handleExternalSearch('youtube')} className="rounded border border-line bg-inset px-2 py-1 text-[11px]">YouTube</button>
              </div>

              {tabs.length > 0 && (
                <ul className="space-y-1 text-[11px]">
                  {tabs.map((t) => (
                    <li
                      key={t.tab_id}
                      className={`flex items-center justify-between gap-2 rounded border px-2 py-1 ${
                        t.tab_id === activeTabId ? 'border-accent bg-action/15' : 'border-line bg-inset'
                      }`}
                    >
                      <label className="flex min-w-0 flex-1 items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={compareIds.has(t.tab_id)}
                          onChange={(e) => {
                            const next = new Set(compareIds);
                            if (e.target.checked) next.add(t.tab_id);
                            else next.delete(t.tab_id);
                            setCompareIds(next);
                          }}
                          className="accent-accent"
                        />
                        <button type="button" onClick={() => void handleSelectTab(t.tab_id)} className="truncate text-left text-ink">
                          {t.is_official ? '🏛 ' : ''}{t.title}
                        </button>
                      </label>
                      <button type="button" onClick={() => void handleCloseTab(t.tab_id)} className="text-rose-300">✕</button>
                    </li>
                  ))}
                </ul>
              )}

              {compareIds.size >= 2 && (
                <button type="button" onClick={() => void handleCompare()} className="self-start rounded border border-accent/60 bg-action/20 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  Compare selected ({compareIds.size})
                </button>
              )}

              {activePreview && (
                <div className="flex flex-col gap-1.5 rounded border border-line bg-inset p-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="truncate text-ink">{String(activePreview.title || '')}</strong>
                    <div className="flex gap-1">
                      <select
                        value={summaryLang}
                        onChange={(e) => setSummaryLang(e.target.value as typeof summaryLang)}
                        className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px]"
                      >
                        <option value="hinglish">Hinglish</option>
                        <option value="hi">Hindi</option>
                        <option value="en">English</option>
                      </select>
                      <button type="button" onClick={() => void handleSummarize()} className="rounded border border-line bg-surface px-2 py-0.5">Summarize</button>
                      <button type="button" onClick={() => void handleBookmark()} className="rounded border border-line bg-surface px-2 py-0.5">Bookmark</button>
                    </div>
                  </div>
                  {warnings.length > 0 && (
                    <p className="rounded bg-amber-900/30 px-2 py-1 text-amber-300">
                      Prompt-injection safety: {warnings.join(' | ')} (ignored; no action granted).
                    </p>
                  )}
                  <p className="max-h-20 overflow-auto text-soft">{String(activePreview.visible_text_preview || '')}</p>
                  {summaryText && (
                    <div data-testid="browser-summary-box" className="rounded bg-surface p-1.5 text-accent whitespace-pre-wrap">
                      {summaryMode && (
                        <span className="mb-1 block text-[10px] text-soft">Mode: {summaryMode}</span>
                      )}
                      {summaryText}
                    </div>
                  )}

                  {/* Controlled download & form fill previews */}
                  <div className="grid gap-1.5 border-t border-line pt-1.5 sm:grid-cols-2">
                    <div className="flex gap-1">
                      <input type="text" value={dlUrl} onChange={(e) => setDlUrl(e.target.value)} placeholder="Download URL" className="min-w-0 flex-1 rounded border border-line bg-surface px-1.5 py-0.5 text-[10px]" />
                      <input type="text" value={dlDest} onChange={(e) => setDlDest(e.target.value)} placeholder="File name" className="w-24 rounded border border-line bg-surface px-1.5 py-0.5 text-[10px]" />
                      <button type="button" onClick={() => void handlePreviewDownload()} className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px]">DL preview</button>
                    </div>
                    <button type="button" onClick={() => void handlePreviewForm()} className="self-start rounded border border-line bg-surface px-2 py-0.5 text-[10px]">
                      Preview form fill (no submit)
                    </button>
                  </div>
                  {dlPreview && <pre className="max-h-16 overflow-auto whitespace-pre-wrap text-[10px] text-soft">{JSON.stringify(dlPreview, null, 2)}</pre>}
                  {formPreview && <pre className="max-h-16 overflow-auto whitespace-pre-wrap text-[10px] text-soft">{JSON.stringify(formPreview, null, 2)}</pre>}
                </div>
              )}

              {compareResult && (
                <pre className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 text-[10px] text-soft">
                  {JSON.stringify(compareResult, null, 2)}
                </pre>
              )}

              {bookmarks.length > 0 && (
                <div className="border-t border-line pt-1.5 text-[11px]">
                  <strong className="text-ink">Local Bookmarks ({bookmarks.length})</strong>
                  <ul className="mt-1 space-y-0.5">
                    {bookmarks.map((b) => (
                      <li key={b.id} className="truncate text-soft">
                        <a
                          href="#open"
                          onClick={(e) => {
                            e.preventDefault();
                            void desktopBridge.browser.openExternal(b.url);
                          }}
                          className="text-accent underline"
                        >
                          {b.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* VERIFIED RESEARCH */}
          {subTab === 'research' && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  data-testid="research-query-input"
                  value={researchQuery}
                  onChange={(e) => setResearchQuery(e.target.value)}
                  placeholder="e.g. Meri university ka latest exam notice dhoondo"
                  className="min-w-[180px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                />
                <select
                  aria-label="Research category"
                  value={researchCategory}
                  onChange={(e) => setResearchCategory(e.target.value as typeof researchCategory)}
                  className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                >
                  <option value="exam_notice">Exam notices</option>
                  <option value="internship">BCA internships</option>
                  <option value="scholarship">Scholarships</option>
                  <option value="product_comparison">Product comparison</option>
                  <option value="college">College research</option>
                </select>
              </div>
              <input
                type="text"
                data-testid="research-university-input"
                value={university}
                onChange={(e) => setUniversity(e.target.value)}
                placeholder="University preference (optional, asked if missing)"
                className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
              />
              <textarea
                rows={2}
                data-testid="research-urls-input"
                value={researchUrls}
                onChange={(e) => setResearchUrls(e.target.value)}
                placeholder="Official source URLs to check (one per line, HTTP/HTTPS)"
                className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
              />
              <label className="flex items-center gap-1.5 text-[11px] text-soft">
                <input
                  type="checkbox"
                  checked={followLinks}
                  onChange={(e) => setFollowLinks(e.target.checked)}
                  className="accent-accent"
                />
                Follow up to 3 relevant notice links on the same supplied origin
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="research-run-btn"
                  disabled={busy}
                  onClick={() => void handleRunResearch()}
                  className="rounded bg-action px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  Check verified sources
                </button>
                {citations.length > 0 && hasAuthorizedFolder && (
                  <>
                    <input
                      type="text"
                      value={exportFile}
                      onChange={(e) => setExportFile(e.target.value)}
                      className="w-40 rounded border border-line bg-inset px-2 py-1 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleExportReport()}
                      className="rounded border border-accent/60 bg-action/20 px-2 py-1 text-[11px] text-accent"
                    >
                      Export report
                    </button>
                  </>
                )}
              </div>
              {researchMeta && (
                <div className="rounded bg-inset p-2 text-[11px]">
                  <strong className="text-accent">{researchMeta.coverage}</strong>
                  {researchMeta.uncertainty && <p className="text-soft">{researchMeta.uncertainty}</p>}
                  {researchMeta.differences && researchMeta.differences.length > 0 && (
                    <p className="text-amber-300">Differences: {researchMeta.differences.join(' | ')}</p>
                  )}
                </div>
              )}
              {citations.length > 0 && (
                <ul data-testid="research-citations-list" className="space-y-1.5 text-[11px]">
                  {citations.map((c) => (
                    <li key={c.tab_id} className="rounded border border-line bg-inset p-2">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <a
                          href="#cite"
                          onClick={(e) => {
                            e.preventDefault();
                            void desktopBridge.browser.openExternal(c.url);
                          }}
                          className="font-semibold text-accent underline"
                        >
                          {c.title}
                        </a>
                        <span className="text-[10px] text-soft">
                          {c.is_official
                            ? 'Verified Official'
                            : c.official_status === 'different_institution'
                              ? 'Different Institution'
                              : `Unverified (${c.hostname || ''})`}{' '}
                          · {c.notice_type}
                        </span>
                      </div>
                      <p className="text-[10px] text-soft">
                        Published: {c.publication_date || 'N/A'} · Revised: {c.revision_date || 'N/A'} · Exam: {c.exam_date || 'N/A'} · Retrieved: {c.retrieved_at}
                      </p>
                      <p className="mt-0.5 text-ink">{c.supporting_evidence}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* CHANGE MONITOR */}
          {subTab === 'monitor' && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap gap-1.5">
                <input
                  type="url"
                  value={monUrl}
                  onChange={(e) => setMonUrl(e.target.value)}
                  placeholder="https://university.ac.in/notices"
                  className="min-w-[180px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                />
                <input
                  type="number"
                  value={monInterval}
                  onChange={(e) => setMonInterval(e.target.value)}
                  className="w-20 rounded border border-line bg-inset px-2 py-1 text-[11px]"
                />
                <button type="button" onClick={() => void handleAddMonitor()} className="rounded bg-action px-2.5 py-1 text-[11px] font-semibold text-white">
                  Add monitor
                </button>
              </div>
              {monitors.length === 0 ? (
                <p className="text-[11px] text-soft">No active website monitors. Opt-in only; never browses silently.</p>
              ) : (
                <ul className="space-y-1 text-[11px]">
                  {monitors.map((m) => (
                    <li key={String(m.monitor_id)} className="flex items-center justify-between gap-2 rounded bg-inset px-2 py-1">
                      <span className="truncate text-ink">
                        {String(m.url)} · {String(m.status)}
                        {m.next_check_at ? ` · Next: ${String(m.next_check_at)}` : ''}
                      </span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await desktopBridge.browser.runTool('p11_monitor_check', { monitor_id: m.monitor_id });
                            await refreshMonitors();
                          }}
                          className="rounded border border-line px-1.5"
                        >
                          Check
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await desktopBridge.browser.runTool('p11_monitor_stop', { monitor_id: m.monitor_id });
                            await refreshMonitors();
                          }}
                          className="rounded border border-rose-400/50 px-1.5 text-rose-300"
                        >
                          Stop
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* SCREEN GUIDANCE */}
          {subTab === 'guidance' && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
              <p className="text-[11px] text-soft">
                Screen sharing state: <strong className="text-ink">{screenStatus}</strong>
                {screenLabel ? ` (${screenLabel})` : ''}. Sharing never grants click, file, or browser authority.
              </p>
              {guidanceCue && (
                <p className="rounded bg-action/15 px-2 py-1 text-[11px] text-accent">{guidanceCue}</p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {screenStatus === 'active' && (
                  <button type="button" onClick={onStopScreenShare} className="rounded bg-[#9e2a2b] px-2.5 py-1 text-[11px] font-semibold text-white">
                    Stop sharing
                  </button>
                )}
                <button type="button" onClick={onEmergencyStop} className="rounded border border-rose-400/60 bg-inset px-2.5 py-1 text-[11px] font-semibold text-rose-300">
                  Emergency stop
                </button>
              </div>
            </div>
          )}

          {statusMsg && (
            <p role="status" data-testid="browser-status-msg" className="text-[11px] text-accent">
              {statusMsg}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
