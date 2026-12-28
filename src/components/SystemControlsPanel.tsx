import { useState } from 'react';

interface SystemControlsPanelProps {
  isDesktop: boolean;
}

type CapabilityBadge =
  | 'Read-only'
  | 'Direct'
  | 'Approval'
  | 'Settings shortcut'
  | 'Unsupported';

interface CapabilityRow {
  label: string;
  badge: CapabilityBadge;
  detail: string;
}

const CAPABILITY_ROWS: CapabilityRow[] = [
  { label: 'Brightness (WMI / DDC-CI)', badge: 'Direct', detail: 'Exact, relative, low/medium/full with safe floor & readback check' },
  { label: 'Speaker volume & mute (pycaw)', badge: 'Direct', detail: 'Separate from mic mute & Quiet mode; verified readback' },
  { label: 'Battery, charging & sysinfo', badge: 'Read-only', detail: 'CPU, RAM, GPU, storage, uptime & Windows version' },
  { label: 'Media play / pause / next / prev', badge: 'Direct', detail: 'State-aware GSMTC session (no blind toggle)' },
  { label: 'Window min / max / split-screen', badge: 'Direct', detail: 'Allowlisted apps only; excludes all Naina windows' },
  { label: 'Wi-Fi, Bluetooth & Airplane mode', badge: 'Settings shortcut', detail: 'Disruptive radio toggles require consent or Settings' },
  { label: 'Dark mode, Night light & Battery saver', badge: 'Settings shortcut', detail: 'No silent registry hacks; opens ms-settings:* safely' },
  { label: 'Restart & Shutdown', badge: 'Approval', detail: 'Always requires fresh confirmation + countdown' },
  { label: 'Network credentials & arbitrary shell', badge: 'Unsupported', detail: 'Intentionally blocked for safety & privacy' },
];

const BADGE_CLASSES: Record<CapabilityBadge, string> = {
  'Read-only': 'border-line bg-surface text-soft',
  Direct: 'border-accent/60 bg-action/20 text-accent',
  Approval: 'border-amber-400/50 bg-surface text-amber-300',
  'Settings shortcut': 'border-sky-400/40 bg-surface text-sky-300',
  Unsupported: 'border-rose-400/40 bg-surface text-rose-300',
};

export function SystemControlsPanel({ isDesktop }: SystemControlsPanelProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section
      aria-label="System controls and capabilities"
      data-testid="system-controls-section"
      className="flex flex-col gap-2.5 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Windows System Controls &amp; Capabilities</h3>
          <p className="text-xs text-soft">
            Compound commands (e.g. &ldquo;Brightness 40 aur volume 60 kar do&rdquo;) run in order without popups when PC Control &amp; Quick controls are ON.
          </p>
        </div>
        <button
          type="button"
          data-testid="system-controls-expand-btn"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-accent hover:bg-raised"
        >
          {expanded ? 'Hide matrix' : 'Show matrix'}
        </button>
      </div>

      {!isDesktop && (
        <p className="text-xs text-amber-300">
          Hardware Windows controls require the Naina Desktop app with the local Python worker.
        </p>
      )}

      {expanded && (
        <ul className="grid gap-1.5 text-xs sm:grid-cols-2" data-testid="system-capabilities-list">
          {CAPABILITY_ROWS.map((row) => (
            <li
              key={row.label}
              className="flex flex-col gap-1 rounded-lg border border-line bg-surface px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-ink">{row.label}</span>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_CLASSES[row.badge]}`}
                >
                  {row.badge}
                </span>
              </div>
              <span className="text-[11px] text-soft">{row.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
