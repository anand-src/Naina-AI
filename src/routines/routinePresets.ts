import type { RoutinePresetId, RoutineTemplate } from './routineTypes';

const STORAGE_KEY = 'naina.routines.templates.v1';

export function createDefaultRoutineTemplates(): RoutineTemplate[] {
  return [
    {
      id: 'coding_mode',
      name: 'Coding Mode',
      description: 'Open/verify VS Code, approved docs URL, and optional side-by-side layout with Chrome. Zero shell commands executed.',
      voiceHint: 'Naina, coding mode start karo',
      enabled: true,
      triggerEnabled: true,
      allowDirectLowRisk: false,
      projectLabel: '',
      docsUrl: 'https://react.dev/learn',
      steps: [
        {
          stepId: 'code_vscode',
          label: 'Open or focus VS Code',
          tool: 'open_app',
          args: { app_name: 'vscode' },
          dependsOn: [],
          requiresPcControl: true,
          enabled: true,
        },
        {
          stepId: 'code_docs',
          label: 'Open approved documentation URL',
          tool: 'open_website',
          args: { url: 'https://react.dev/learn' },
          dependsOn: [],
          optional: true,
          enabled: true,
        },
        {
          stepId: 'code_split',
          label: 'Arrange VS Code left & Chrome right',
          tool: 'arrange_split_screen',
          args: { left_app: 'vscode', right_app: 'chrome' },
          dependsOn: ['code_vscode'],
          optional: true,
          requiresPcControl: true,
          enabled: true,
        },
      ],
    },
    {
      id: 'study_mode',
      name: 'Study Mode',
      description: 'Locate chosen subject PDF in authorized folder and focus Notepad. Zero auto-typing or file writes.',
      voiceHint: 'Naina, BCA ka study mode start karo',
      enabled: true,
      triggerEnabled: true,
      allowDirectLowRisk: false,
      studySubject: 'bca',
      steps: [
        {
          stepId: 'study_find_pdf',
          label: 'Find subject PDF in authorized folder',
          tool: 'search_files',
          args: { extension: '.pdf', query: 'bca' },
          dependsOn: [],
          requiresFileGrant: true,
          requiresPcControl: true,
          enabled: true,
        },
        {
          stepId: 'study_preview_pdf',
          label: 'Prepare safe PDF viewer choice (asks if multiple match)',
          tool: 'open_document_preview',
          args: {},
          dependsOn: ['study_find_pdf'],
          requiresFileGrant: true,
          enabled: true,
        },
        {
          stepId: 'study_notepad',
          label: 'Open or focus Notepad for notes',
          tool: 'open_app',
          args: { app_name: 'notepad' },
          dependsOn: [],
          optional: true,
          requiresPcControl: true,
          enabled: true,
        },
      ],
    },
    {
      id: 'morning_routine',
      name: 'Morning Routine',
      description: 'Local time, date, battery, and optional study folder summary. Weather/Email/Calendar/Timers are not connected yet.',
      voiceHint: 'Good morning Naina',
      enabled: true,
      // Explicitly OFF until owner enables the trigger!
      triggerEnabled: false,
      requiresExplicitOptIn: true,
      allowDirectLowRisk: true,
      steps: [
        {
          stepId: 'morning_time',
          label: 'Read local time & date',
          tool: 'get_time_date',
          args: {},
          dependsOn: [],
          enabled: true,
        },
        {
          stepId: 'morning_battery',
          label: 'Read battery status (if available)',
          tool: 'get_battery_status',
          args: {},
          dependsOn: [],
          optional: true,
          enabled: true,
        },
        {
          stepId: 'morning_study',
          label: 'Check authorized study folder summary',
          tool: 'get_study_summary',
          args: {},
          dependsOn: [],
          optional: true,
          enabled: true,
        },
        {
          stepId: 'morning_weather',
          label: 'Weather forecast (Phase 13 — unavailable)',
          tool: 'unavailable_integration',
          args: { integration: 'Weather' },
          dependsOn: [],
          optional: true,
          enabled: true,
        },
        {
          stepId: 'morning_calendar',
          label: 'Calendar & Email inbox (Phase 13 — unavailable)',
          tool: 'unavailable_integration',
          args: { integration: 'Email/Calendar/Timers' },
          dependsOn: [],
          optional: true,
          enabled: true,
        },
      ],
    },
  ];
}

/**
 * Loads safe preference templates ONLY (strips any stray runtime grants or tokens).
 */
export function loadRoutineTemplates(): RoutineTemplate[] {
  const defaults = createDefaultRoutineTemplates();
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;
    const byId = new Map<RoutinePresetId, RoutineTemplate>();
    for (const d of defaults) byId.set(d.id, d);
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || !byId.has(item.id)) continue;
      const base = byId.get(item.id)!;
      byId.set(item.id, {
        ...base,
        enabled: Boolean(item.enabled),
        triggerEnabled: base.requiresExplicitOptIn ? Boolean(item.triggerEnabled) : Boolean(item.triggerEnabled ?? base.triggerEnabled),
        allowDirectLowRisk: Boolean(item.allowDirectLowRisk),
        projectLabel: typeof item.projectLabel === 'string' ? item.projectLabel.slice(0, 80) : base.projectLabel,
        docsUrl:
          typeof item.docsUrl === 'string' && /^https?:\/\//i.test(item.docsUrl)
            ? item.docsUrl.slice(0, 300)
            : base.docsUrl,
        studySubject: typeof item.studySubject === 'string' ? item.studySubject.slice(0, 40) : base.studySubject,
        steps: Array.isArray(item.steps) && item.steps.length > 0
          ? base.steps.map((bs) => {
              const found = item.steps.find((ps: { stepId?: string; enabled?: boolean }) => ps?.stepId === bs.stepId);
              return found ? { ...bs, enabled: Boolean(found.enabled) } : bs;
            })
          : base.steps,
      });
    }
    return Array.from(byId.values());
  } catch {
    return defaults;
  }
}

export function saveRoutineTemplates(templates: RoutineTemplate[]): void {
  if (typeof localStorage === 'undefined') return;
  // Save strictly safe preferences — zero tokens, grants, or cached approvals!
  const sanitized = templates.map((t) => ({
    id: t.id,
    enabled: Boolean(t.enabled),
    triggerEnabled: Boolean(t.triggerEnabled),
    allowDirectLowRisk: Boolean(t.allowDirectLowRisk),
    projectLabel: t.projectLabel || '',
    docsUrl: t.docsUrl || '',
    studySubject: t.studySubject || '',
    steps: t.steps.map((s) => ({ stepId: s.stepId, enabled: Boolean(s.enabled) })),
  }));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
}

export function resetRoutineTemplates(): RoutineTemplate[] {
  const defaults = createDefaultRoutineTemplates();
  saveRoutineTemplates(defaults);
  return defaults;
}
