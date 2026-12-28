import { useCallback, useEffect, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';

interface McpToolSummary {
  name: string;
  description?: string;
}

interface McpAuditEntry {
  at: number;
  event: string;
  detail?: string;
}

interface McpStatusSnapshot {
  ok?: boolean;
  serverName?: string;
  transport?: string;
  enabled?: boolean;
  status?: string;
  toolCount?: number;
  tools?: McpToolSummary[];
  lastSuccessfulRequestAt?: number | null;
  lastError?: string | null;
  auditEvents?: McpAuditEntry[];
}

export function McpSettingsSection({ isDesktop }: { isDesktop: boolean }) {
  const [status, setStatus] = useState<McpStatusSnapshot | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!isDesktop) return;
    const res = await desktopBridge.mcp.getStatus();
    setStatus(res as McpStatusSnapshot);
  }, [isDesktop]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!isDesktop) {
    return (
      <p className="text-xs text-soft">
        Local MCP stdio server &amp; client run inside the Naina Electron desktop app only.
      </p>
    );
  }

  const tools = status?.tools || [];
  const connected = status?.status === 'connected';

  return (
    <div className="space-y-2.5 text-xs" data-testid="mcp-settings-section">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-2.5">
        <div>
          <div className="font-semibold text-ink">
            {status?.serverName || 'naina-memory-mcp'}{' '}
            <span
              data-testid="mcp-status-pill"
              className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                connected
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {status?.status || 'disconnected'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-soft">
            Transport: {status?.transport || 'stdio'} · Capabilities: Local Memory SQLite &amp; Obsidian Vault Read/Write · Tools: {status?.toolCount ?? tools.length} ·
            Last OK:{' '}
            {(status as { lastSuccessAt?: number | null })?.lastSuccessAt ?? status?.lastSuccessfulRequestAt
              ? new Date(
                  ((status as { lastSuccessAt?: number | null })?.lastSuccessAt ??
                    status?.lastSuccessfulRequestAt) as number
                ).toLocaleTimeString()
              : 'Never'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            data-testid="mcp-reconnect-btn"
            onClick={() => {
              setBusy(true);
              void desktopBridge.mcp
                .reconnect()
                .then((res) => setStatus(res as McpStatusSnapshot))
                .finally(() => setBusy(false));
            }}
            className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-50"
          >
            Reconnect
          </button>
          <button
            type="button"
            disabled={busy}
            data-testid="mcp-toggle-btn"
            onClick={() => {
              setBusy(true);
              const nextEnabled = status?.enabled === false;
              void desktopBridge.mcp
                .setConfig({ mcpLocalEnabled: nextEnabled })
                .then((res) => setStatus(res as McpStatusSnapshot))
                .finally(() => setBusy(false));
            }}
            className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-50"
          >
            {status?.enabled === false ? 'Enable local MCP' : 'Disable local MCP'}
          </button>
        </div>
      </div>

      {status?.lastError && (
        <p className="rounded border border-rose-500/40 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-300">
          {status.lastError}
        </p>
      )}

      <div className="rounded-lg border border-line bg-surface p-2">
        <div className="mb-1 text-[11px] font-semibold text-ink">
          Registered MCP Tools ({tools.length})
        </div>
        <div className="flex flex-wrap gap-1" data-testid="mcp-tools-list">
          {tools.map((t) => (
            <span
              key={t.name}
              title={t.description || t.name}
              className="rounded border border-line bg-inset px-1.5 py-0.5 font-mono text-[10px] text-soft"
            >
              {t.name}
            </span>
          ))}
          {tools.length === 0 && (
            <span className="text-[11px] text-soft">No MCP tools discovered yet.</span>
          )}
        </div>
      </div>

      {(status?.auditEvents?.length ?? 0) > 0 && (
        <div className="rounded-lg border border-line bg-surface p-2">
          <div className="mb-1 text-[11px] font-semibold text-ink">Recent MCP Events</div>
          <ul className="max-h-24 space-y-0.5 overflow-y-auto text-[10px] text-soft">
            {status!.auditEvents!.slice(-6).reverse().map((ev, i) => (
              <li key={`${ev.at}-${i}`}>
                {new Date(ev.at).toLocaleTimeString()} · <strong>{ev.event}</strong>
                {ev.detail ? ` — ${ev.detail}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
