import { useCallback, useEffect, useState } from 'react';
import type { DesktopSecretStatus } from '../../electron/types';
import type { LocalModelStatus, SessionConfig } from '../types';

interface AiEngineSettingsPanelProps {
  isDesktop: boolean;
  isLive: boolean;
  disabled: boolean;
  config: SessionConfig;
  activeEngine?: string | null;
  onlineFirst?: boolean;
  localModelStatus?: LocalModelStatus;
  offlineVoiceReady?: boolean;
  onChangeConfig: (next: SessionConfig) => void;
  showAdvancedProviders?: boolean;
  secretStatus?: DesktopSecretStatus | null;
}

interface LocalAiStatusSnapshot {
  runtime?: {
    status: string;
    loadingProgress: number;
    directory: string | null;
    expectedBytes: number;
    modelBytes: number;
    corruptReason: string | null;
  };
  manager?: {
    phase: string;
    downloadedBytes: number;
    totalBytes: number;
    progressPercent: number;
    speedBytesPerSec: number;
    downloadSizeDisclosureMb: number;
    resumable: boolean;
    hasEnoughDiskSpace: boolean;
    freeDiskBytes: number | null;
    error: string | null;
  };
}

interface OpenRouterSnapshot {
  configured: boolean;
  authenticated?: boolean;
  freeOnly: boolean;
  selectedModel: string;
  status: string;
  usage?: { requests: number; totalTokens: number; estimatedCostUsd: number };
}

export function AiEngineSettingsPanel({
  isDesktop,
  isLive,
  disabled,
  config,
  activeEngine,
  onlineFirst: onlineFirstProp = false,
  localModelStatus,
  offlineVoiceReady,
  onChangeConfig,
  showAdvancedProviders = false,
  secretStatus = null,
}: AiEngineSettingsPanelProps) {
  const [localAi, setLocalAi] = useState<LocalAiStatusSnapshot | null>(null);
  const [orStatus, setOrStatus] = useState<OpenRouterSnapshot | null>(null);
  const [orModels, setOrModels] = useState<Array<{ id: string; name: string; isFree: boolean }>>([]);
  const [orQuota, setOrQuota] = useState<string | null>(null);
  const [backendOnlineFirst, setBackendOnlineFirst] = useState<boolean>(Boolean(onlineFirstProp));
  const [gatewayStatus, setGatewayStatus] = useState<{ configured: boolean; status: string; endpointOrigin?: string | null } | null>(null);
  const [gatewayUrlInput, setGatewayUrlInput] = useState('');
  const [gatewayTokenInput, setGatewayTokenInput] = useState('');
  const [metaStatus, setMetaStatus] = useState<{ status: string; paidAuthorized?: boolean; sessionCostUsd?: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [orKeyInput, setOrKeyInput] = useState('');

  const refreshAll = useCallback(async () => {
    try {
      const [localRes, orRes, provRes] = await Promise.all([
        fetch('/api/local-ai/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/openrouter/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/providers/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (localRes?.ok) setLocalAi(localRes);
      if (orRes?.ok && orRes.provider) setOrStatus(orRes.provider);
      if (provRes?.ok && provRes.providers) {
        if (typeof provRes.providers.onlineFirst === 'boolean') {
          setBackendOnlineFirst(provRes.providers.onlineFirst);
        }
        if (provRes.providers.meta) setMetaStatus(provRes.providers.meta);
        if (provRes.providers.gateway) setGatewayStatus(provRes.providers.gateway);
      }
    } catch {
      // Relay may not be ready in browser preview mode
    }
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    void refreshAll();
  }, [isDesktop, refreshAll]);

  // Poll download progress only while an active model transfer is running
  useEffect(() => {
    const phase = localAi?.manager?.phase;
    if (!isDesktop || !phase || !['downloading_runtime', 'extracting_runtime', 'downloading_model', 'verifying'].includes(phase)) {
      return;
    }
    const id = setInterval(() => void refreshAll(), 800);
    return () => clearInterval(id);
  }, [isDesktop, localAi?.manager?.phase, refreshAll]);

  const effectiveLocalStatus = localAi?.runtime?.status || localModelStatus || 'missing';
  const onlineOnly = Boolean(onlineFirstProp || backendOnlineFirst);
  const mgr = localAi?.manager;
  const activeTransfer =
    mgr && ['downloading_runtime', 'extracting_runtime', 'downloading_model', 'verifying'].includes(mgr.phase);
  const orLabel = !orStatus?.configured
    ? 'Not connected'
    : orStatus.status === 'unauthorized'
      ? 'Unauthorized (HTTP 401/403 — check key)'
      : orStatus.status === 'rate_limited'
        ? 'Rate limited'
        : orStatus.authenticated || orStatus.status === 'connected'
          ? `Connected (${orStatus.selectedModel})`
          : 'Key saved (unverified — click Test connection)';

  return (
    <div className="space-y-3" data-testid="ai-engine-panel">
      <div className="rounded-xl border border-line bg-inset p-3.5 text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold text-ink">AI Engine Mode &amp; Status</p>
            <p className="text-[11px] text-soft">
              Current engine: <strong>{activeEngine || (onlineOnly ? 'online (idle)' : config.aiMode === 'offline' ? 'local (idle)' : 'auto (idle)')}</strong>
              {' · '}Voice: <strong>{onlineOnly ? (activeEngine === 'gemini' ? 'Gemini Live' : 'Depends on connected voice provider') : offlineVoiceReady ? 'Local + Cloud ready' : 'Voice ready'}</strong>
              {!onlineOnly && (
                <>
                  {' · '}Local LLM: <strong>{effectiveLocalStatus}</strong>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-raised"
          >
            Refresh status
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-ink">Engine Mode</span>
            <select
              aria-label="Settings AI Mode"
              disabled={disabled || isLive}
              value={onlineOnly && config.aiMode === 'offline' ? 'automatic' : (config.aiMode || 'automatic')}
              onChange={(e) => {
                const aiMode = e.target.value as SessionConfig['aiMode'];
                onChangeConfig({ ...config, aiMode });
                try { localStorage.setItem('naina.ai.mode', aiMode ?? 'automatic'); } catch {}
              }}
              className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink disabled:opacity-60"
            >
              <option value="automatic">
                {onlineOnly ? 'Automatic (Best authorized cloud)' : 'Automatic (Cloud + Local fallback)'}
              </option>
              {!onlineOnly && <option value="offline">Offline (Strict 100% local)</option>}
              <option value="cloud">Cloud</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-semibold text-ink">Preferred Provider</span>
            <select
              aria-label="Settings Preferred Provider"
              disabled={disabled || isLive || (!onlineOnly && config.aiMode === 'offline')}
              value={config.aiProvider || 'auto'}
              onChange={(e) => {
                const aiProvider = e.target.value as SessionConfig['aiProvider'];
                onChangeConfig({ ...config, aiProvider });
                try { localStorage.setItem('naina.ai.provider', aiProvider ?? 'auto'); } catch {}
              }}
              className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink disabled:opacity-60"
            >
              <option value="auto">Automatic</option>
              <option value="openrouter">OpenRouter</option>
              <option value="gemini">Gemini Live</option>
              <option value="meta">Meta Muse</option>
              <option value="omniroute">OmniRoute</option>
              <option value="gateway">Naina Cloud Gateway</option>
            </select>
          </label>
        </div>

        {orStatus && (
          <p className="text-[11px] text-soft">
            <strong>OpenRouter:</strong> {orLabel}
            {orStatus.freeOnly ? ' · Free-only enforced' : ''}
            {orStatus.usage?.requests ? ` · Session usage: ${orStatus.usage.totalTokens} tokens (~$${orStatus.usage.estimatedCostUsd.toFixed(4)})` : ''}
            {orQuota ? ` · ${orQuota}` : ''}
          </p>
        )}
      </div>

      {isDesktop && !onlineOnly && (
        <div className="rounded-xl border border-line bg-inset p-3.5 text-xs space-y-2" data-testid="local-model-manager">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-ink">Built-in Local Model (Qwen3-1.7B Q8_0)</p>
              <p className="text-[11px] text-soft">
                Status: <strong>{effectiveLocalStatus}</strong>
                {mgr ? ` · Package size: ~${mgr.downloadSizeDisclosureMb} MB` : ''}
                {mgr?.freeDiskBytes ? ` · Free disk: ${(mgr.freeDiskBytes / (1024 ** 3)).toFixed(1)} GB` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(effectiveLocalStatus === 'missing' || effectiveLocalStatus === 'corrupt' || mgr?.phase === 'paused' || mgr?.phase === 'error') && !activeTransfer && (
                <button
                  type="button"
                  data-testid="local-model-install-btn"
                  onClick={() => {
                    void fetch('/api/local-ai/install', { method: 'POST' })
                      .then(() => refreshAll())
                      .catch(() => {});
                  }}
                  className="rounded-md bg-action px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  {mgr?.resumable ? 'Resume download' : effectiveLocalStatus === 'corrupt' ? 'Repair corrupt model' : 'Download & verify (~1.77 GB)'}
                </button>
              )}
              {activeTransfer && (
                <button
                  type="button"
                  onClick={() => void fetch('/api/local-ai/pause', { method: 'POST' }).then(() => refreshAll())}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink"
                >
                  Pause
                </button>
              )}
              {(effectiveLocalStatus === 'installed' || effectiveLocalStatus === 'ready') && (
                <button
                  type="button"
                  onClick={() => {
                    setNotice('Verifying Qwen3 SHA-256 checksum...');
                    void fetch('/api/local-ai/verify', { method: 'POST' })
                      .then((r) => r.json())
                      .then((d) => {
                        setNotice(d.ok ? 'SHA-256 verified clean.' : (d.verification?.reason || 'Verification failed.'));
                        return refreshAll();
                      });
                  }}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink"
                >
                  Verify integrity
                </button>
              )}
            </div>
          </div>
          {mgr && activeTransfer && (
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded bg-surface">
                <div className="h-full bg-accent transition-all" style={{ width: `${mgr.progressPercent}%` }} />
              </div>
              <p className="text-[11px] text-soft">
                {mgr.phase}: {mgr.progressPercent}% ({Math.round(mgr.downloadedBytes / (1024 * 1024))} / {Math.round(mgr.totalBytes / (1024 * 1024))} MB)
              </p>
            </div>
          )}
          {localAi?.runtime?.corruptReason && <p className="text-[11px] text-rose-300">{localAi.runtime.corruptReason}</p>}
          {mgr?.error && <p className="text-[11px] text-rose-300">{mgr.error}</p>}
        </div>
      )}

      {showAdvancedProviders && (
        <div className="space-y-2.5">
          <details className="rounded-xl border border-line bg-inset p-3 text-xs">
            <summary className="cursor-pointer select-none font-semibold text-ink">
              OpenRouter connection &amp; Free-only settings
            </summary>
            <div className="mt-2.5 space-y-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void fetch('/api/openrouter/oauth/start', { method: 'POST' })
                      .then((r) => r.json())
                      .then((d) => setNotice(d.ok ? 'Browser opened — complete OpenRouter OAuth PKCE.' : (d.error || 'OAuth unavailable.')))
                      .catch(() => setNotice('OAuth start failed.'));
                  }}
                  className="rounded-md bg-action px-2.5 py-1.5 font-semibold text-white"
                >
                  Continue with OpenRouter
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void fetch('/api/openrouter/health', { method: 'POST' })
                      .then((r) => r.json())
                      .then((d) => {
                        setNotice(d.ok ? `OpenRouter connected (${d.health?.modelsCount || 0} models)` : (d.health?.message || 'OpenRouter unavailable'));
                        if (d.health?.keyInfo?.limitRemainingUsd !== null && d.health?.keyInfo?.limitRemainingUsd !== undefined) {
                          setOrQuota(`Remaining: $${Number(d.health.keyInfo.limitRemainingUsd).toFixed(3)}`);
                        }
                        return refreshAll();
                      });
                  }}
                  className="rounded-md border border-line bg-surface px-2.5 py-1.5 font-medium text-ink"
                >
                  Test connection
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void fetch('/api/openrouter/models?refresh=1')
                      .then((r) => r.json())
                      .then((d) => {
                        if (Array.isArray(d.models)) setOrModels(d.models);
                        setNotice(d.ok ? `Discovered ${d.models?.length ?? 0} models.` : (d.error || 'Failed to fetch models.'));
                      });
                  }}
                  className="rounded-md border border-line bg-surface px-2.5 py-1.5 font-medium text-ink"
                >
                  Discover models
                </button>
              </div>
              {orModels.length > 0 && (
                <select
                  aria-label="Advanced OpenRouter Model"
                  value={orStatus?.selectedModel || 'openrouter/free'}
                  onChange={(e) => {
                    const selectedModel = e.target.value;
                    void fetch('/api/openrouter/config', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ selectedModel }),
                    }).then(() => refreshAll());
                  }}
                  className="min-h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                >
                  {orModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.isFree ? '(Free)' : '(Paid)'}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder="Manual OpenRouter key (DPAPI encrypted)"
                  value={orKeyInput}
                  onChange={(e) => setOrKeyInput(e.target.value)}
                  className="min-h-8 flex-1 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => {
                    const key = orKeyInput.trim();
                    if (!key) return;
                    void fetch('/api/openrouter/key', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ apiKey: key }),
                    })
                      .then((r) => r.json())
                      .then((d) => {
                        setOrKeyInput('');
                        setNotice(d.ok ? 'Saved via Windows DPAPI.' : (d.error || 'Key rejected.'));
                        return refreshAll();
                      });
                  }}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 font-medium text-ink"
                >
                  Save
                </button>
              </div>
            </div>
          </details>

          <details className="rounded-xl border border-line bg-inset p-3 text-xs">
            <summary className="cursor-pointer select-none font-semibold text-ink">
              Naina Cloud Gateway, Meta Muse &amp; OmniRoute
            </summary>
            <div className="mt-2.5 space-y-2 text-soft">
              <div className="space-y-1.5 rounded-lg border border-line bg-surface p-2">
                <p className="font-semibold text-ink">
                  Naina Cloud Gateway: {gatewayStatus?.configured ? gatewayStatus.status : 'Not configured'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <input
                    type="url"
                    placeholder="https://gateway.example.com"
                    value={gatewayUrlInput}
                    onChange={(e) => setGatewayUrlInput(e.target.value)}
                    className="min-h-8 flex-1 rounded border border-line bg-inset px-2 text-xs text-ink"
                  />
                  <input
                    type="password"
                    placeholder="Enrolled device token"
                    value={gatewayTokenInput}
                    onChange={(e) => setGatewayTokenInput(e.target.value)}
                    className="min-h-8 flex-1 rounded border border-line bg-inset px-2 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void fetch('/api/providers/gateway/config', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ baseUrl: gatewayUrlInput.trim(), token: gatewayTokenInput.trim() }),
                      })
                        .then((r) => r.json())
                        .then((d) => {
                          setGatewayTokenInput('');
                          setNotice(d.ok ? 'Cloud Gateway endpoint configured.' : (d.error || 'Invalid gateway configuration.'));
                          return refreshAll();
                        });
                    }}
                    className="rounded border border-line bg-inset px-2 py-1 text-[11px] font-medium text-ink"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void fetch('/api/providers/gateway/health', { method: 'POST' })
                        .then((r) => r.json())
                        .then((d) => {
                          setNotice(d.ok ? `Gateway healthy (${d.health?.status})` : (d.health?.message || 'Gateway unavailable'));
                          return refreshAll();
                        });
                    }}
                    className="rounded border border-line bg-inset px-2 py-1 text-[11px] font-medium text-ink"
                  >
                    Test gateway
                  </button>
                </div>
              </div>
              <p>
                <strong>Meta Muse:</strong> {metaStatus?.status || 'not_configured'} · Paid calls:{' '}
                {metaStatus?.paidAuthorized ? 'Authorized' : 'Blocked until approved'}
                {typeof metaStatus?.sessionCostUsd === 'number' ? ` · Session spend: $${metaStatus.sessionCostUsd.toFixed(4)}` : ''}
              </p>
              <p>
                <strong>Gemini DPAPI Key:</strong> {secretStatus?.hasSavedKey ? `Saved (${secretStatus.source})` : 'Not saved'}
              </p>
              <p className="text-[11px]">
                OmniRoute allowlisted gateway &amp; FreeLLMAPI (local dev-only) are configured via environment or `/api/providers/omniroute/config`.
              </p>
            </div>
          </details>
        </div>
      )}

      {notice && <p className="text-[11px] text-ink">{notice}</p>}
    </div>
  );
}
