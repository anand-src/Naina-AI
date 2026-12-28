import { useEffect, useMemo, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type { SkillCatalogSnapshot, SkillMetadata } from '../types';

function honestStatusLabel(skill: SkillMetadata, snap: SkillCatalogSnapshot | null): string {
  if (!skill.enabled) return 'Disabled';
  if (skill.mode === 'local') return 'Ready (offline local)';
  if (snap?.privateSession) return 'Paused (Private session)';
  if (!snap?.publicLookupsEnabled) return 'Consent off';
  if (skill.lastStatus) return `Last: ${skill.lastStatus}`;
  return 'Ready when asked';
}

export function SkillsSettingsPanel({
  onTryExample,
}: {
  onTryExample?: (exampleText: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<SkillCatalogSnapshot | null>(null);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await desktopBridge.skills.getCatalog();
      if (res.ok && res.snapshot) setSnapshot(res.snapshot);
    } catch {
      setNotice('Could not load Skills catalog.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = snapshot?.skills ?? [];
    if (!q) return list;
    return list.filter((s) =>
      `${s.name} ${s.description} ${s.category} ${s.provider || ''} ${s.mode}`
        .toLowerCase()
        .includes(q)
    );
  }, [snapshot, search]);

  const handleToggleConsent = async () => {
    if (!snapshot) return;
    setNotice(null);
    const res = await desktopBridge.skills.setPublicLookupsEnabled(!snapshot.publicLookupsEnabled);
    if (res.snapshot) setSnapshot(res.snapshot);
  };

  const handleToggleSkill = async (skill: SkillMetadata) => {
    setNotice(null);
    const res = await desktopBridge.skills.setSkillEnabled(skill.name, !skill.enabled);
    if (res.snapshot) setSnapshot(res.snapshot);
  };

  const handleClearCache = async () => {
    const res = await desktopBridge.skills.clearCache();
    if (res.snapshot) setSnapshot(res.snapshot);
    setNotice(`Cleared ${res.cleared ?? 0} cached responses.`);
  };

  return (
    <section
      aria-label="Skills and public integrations"
      data-testid="skills-settings-section"
      className="flex flex-col gap-3"
    >
      <div className="rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Skills &amp; Integrations</h3>
            <p className="text-xs text-soft">
              2 offline local skills + 8 keyless public APIs. No API keys or PC Control required.
            </p>
          </div>
          <span className="rounded-full border border-line bg-inset px-2.5 py-0.5 text-[11px] text-soft">
            {snapshot ? `${snapshot.skills.length} built-in` : 'Loading…'}
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-inset px-3 py-2">
          <div>
            <div className="text-xs font-semibold text-ink">Allow public data lookups</div>
            <p className="text-[11px] text-soft">
              Sends only minimal validated terms (e.g. city name or topic) to fixed HTTPS public APIs. Never sends chat history, memory, vault notes, or credentials. Live voice uses Gemini separately.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Allow public data lookups"
            aria-checked={Boolean(snapshot?.publicLookupsEnabled)}
            data-testid="skills-public-consent-toggle"
            className="switch"
            onClick={() => void handleToggleConsent()}
          />
        </div>
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink">
          {notice}
        </div>
      )}

      <input
        type="search"
        aria-label="Search skills"
        data-testid="skills-search-input"
        placeholder="Search skills (weather, books, quiz, study)…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="min-h-9 rounded-lg border border-line bg-surface px-3 text-xs text-ink"
      />

      <ul className="grid gap-2 sm:grid-cols-2" data-testid="skills-catalog-list">
        {filtered.map((skill) => {
          const statusLabel = honestStatusLabel(skill, snapshot);
          return (
            <li
              key={skill.name}
              data-testid={`skill-card-${skill.name}`}
              className="flex flex-col justify-between gap-2 rounded-xl border border-line bg-surface p-2.5 text-xs"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <strong className="text-ink">{skill.name}</strong>
                    <span
                      className={`rounded-full border px-1.5 py-0 text-[10px] ${
                        skill.mode === 'local'
                          ? 'border-emerald-400/40 text-emerald-200'
                          : 'border-accent/50 text-accent'
                      }`}
                    >
                      {skill.mode === 'local' ? 'Local' : 'Online'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={`Enable ${skill.name}`}
                    aria-checked={skill.enabled}
                    data-testid={`skill-toggle-${skill.name}`}
                    className="switch"
                    onClick={() => void handleToggleSkill(skill)}
                  />
                </div>
                <p className="text-[11px] leading-snug text-soft">{skill.description}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-line/60 pt-1.5 text-[10px] text-soft">
                <span>
                  {skill.provider || 'local'} · <span data-testid={`skill-status-${skill.name}`}>{statusLabel}</span>
                </span>
                {skill.example && onTryExample && (
                  <button
                    type="button"
                    data-testid={`skill-try-${skill.name}`}
                    disabled={!skill.enabled}
                    onClick={() => onTryExample(skill.example)}
                    className="rounded border border-line bg-inset px-2 py-0.5 text-[10px] font-medium text-ink hover:border-accent disabled:opacity-40"
                  >
                    Try
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <details data-testid="skills-advanced-details" className="rounded-xl border border-line bg-surface p-3 text-xs">
        <summary className="cursor-pointer font-medium text-ink">Advanced diagnostics &amp; cache</summary>
        <div className="mt-2.5 space-y-2 text-[11px] text-soft">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Requests: {snapshot?.stats.requestsSent ?? 0} · Cache hits: {snapshot?.stats.cacheHits ?? 0} · Blocked sensitive: {snapshot?.stats.blockedSensitive ?? 0} · Cached entries: {snapshot?.stats.cacheEntries ?? 0}
            </span>
            <button
              type="button"
              data-testid="skills-clear-cache-btn"
              onClick={() => void handleClearCache()}
              className="rounded border border-line bg-inset px-2.5 py-1 text-ink"
            >
              Clear cache
            </button>
          </div>
          <div>
            Fixed HTTPS providers only (no generic fetch tool): Open-Meteo, Frankfurter, Open Library, Crossref, GitHub REST, Wikipedia (EN/HI), Stack Exchange, Open Trivia DB.
          </div>
          {snapshot && snapshot.rejectedSkills.length > 0 && (
            <div className="rounded border border-amber-400/40 bg-inset p-2 text-amber-200">
              Rejected/isolated skills: {snapshot.rejectedSkills.map((r) => `${r.folder} (${r.error})`).join('; ')}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
