export type RoutinePresetId = 'coding_mode' | 'study_mode' | 'morning_routine' | 'custom';

export type TaskStepStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped';

export type RoutineToolType =
  | 'open_app'
  | 'arrange_split_screen'
  | 'open_website'
  | 'search_files'
  | 'open_document_preview'
  | 'get_time_date'
  | 'get_battery_status'
  | 'get_study_summary'
  | 'unavailable_integration';

export const ALLOWLISTED_ROUTINE_TOOLS = new Set<RoutineToolType>([
  'open_app',
  'arrange_split_screen',
  'open_website',
  'search_files',
  'open_document_preview',
  'get_time_date',
  'get_battery_status',
  'get_study_summary',
  'unavailable_integration',
]);

export const FORBIDDEN_ROUTINE_PATTERNS =
  /\b(shell|powershell|cmd|bash|exec|eval|delete|unlink|remove|format|shutdown|restart|reboot|payment|pay|checkout|send_message|email_send|publish|post|upload|elevate|sudo)\b/i;

export const MAX_ROUTINE_STEPS = 10;

export interface TaskStep {
  stepId: string;
  label: string;
  tool: RoutineToolType;
  args: Record<string, unknown>;
  dependsOn: string[];
  optional?: boolean;
  requiresPcControl?: boolean;
  requiresFileGrant?: boolean;
  reversible?: boolean;
  enabled?: boolean;
  status: TaskStepStatus;
  reason?: string;
  evidence?: string;
  unverified?: boolean;
}

export interface RoutineTemplate {
  id: RoutinePresetId;
  name: string;
  description: string;
  voiceHint: string;
  enabled: boolean;
  triggerEnabled: boolean;
  requiresExplicitOptIn?: boolean;
  allowDirectLowRisk?: boolean;
  projectLabel?: string;
  docsUrl?: string;
  studySubject?: string;
  steps: Array<{
    stepId: string;
    label: string;
    tool: RoutineToolType;
    args: Record<string, unknown>;
    dependsOn: string[];
    optional?: boolean;
    requiresPcControl?: boolean;
    requiresFileGrant?: boolean;
    reversible?: boolean;
    enabled: boolean;
  }>;
}

export interface TaskPlan {
  taskId: string;
  routineId: RoutinePresetId;
  routineName: string;
  turnId: number;
  generation: number;
  createdAt: number;
  expiresAt: number;
  steps: TaskStep[];
  unresolvedChoices: string[];
}

export interface TaskTotals {
  planned: number;
  attempted: number;
  completed: number;
  failed: number;
  cancelled: number;
  skipped: number;
  unverified: number;
}

export interface TaskExecutionResult {
  taskId: string;
  ok: boolean;
  partial: boolean;
  status: 'completed' | 'partial' | 'failed' | 'cancelled';
  totals: TaskTotals;
  steps: TaskStep[];
  summary: string;
  reversibleSteps: string[];
}

/**
 * Validates step count, tool allowlist, forbidden side effects, and dependency graph acyclicity.
 */
export function validateTaskPlanSteps(
  steps: Array<Pick<TaskStep, 'stepId' | 'label' | 'tool' | 'args' | 'dependsOn'>>
): { valid: boolean; error?: string; orderedIds?: string[] } {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { valid: false, error: 'Task plan must contain at least one step.' };
  }
  if (steps.length > MAX_ROUTINE_STEPS) {
    return { valid: false, error: `Task plan exceeds maximum safe step limit (${MAX_ROUTINE_STEPS}).` };
  }

  const byId = new Map<string, (typeof steps)[number]>();
  for (const s of steps) {
    if (!s.stepId || byId.has(s.stepId)) {
      return { valid: false, error: `Duplicate or empty stepId: '${s.stepId}'.` };
    }
    if (!ALLOWLISTED_ROUTINE_TOOLS.has(s.tool)) {
      return { valid: false, error: `Disallowed or unknown routine tool: '${String(s.tool)}'.` };
    }
    const serialized = `${s.label} ${JSON.stringify(s.args || {})}`;
    if (FORBIDDEN_ROUTINE_PATTERNS.test(serialized)) {
      return { valid: false, error: `Blocked forbidden/high-impact keyword in step '${s.stepId}'.` };
    }
    if (s.tool === 'open_website') {
      const u = String(s.args?.url || '').trim();
      if (!/^https?:\/\//i.test(u)) {
        return { valid: false, error: `Step '${s.stepId}' requires a valid HTTP(S) URL.` };
      }
    }
    byId.set(s.stepId, s);
  }

  // Kahn's topological sort for cycle & missing dependency detection
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const s of steps) {
    inDegree.set(s.stepId, 0);
    adj.set(s.stepId, []);
  }
  for (const s of steps) {
    for (const dep of s.dependsOn || []) {
      if (!byId.has(dep)) {
        return { valid: false, error: `Step '${s.stepId}' depends on unknown step '${dep}'.` };
      }
      adj.get(dep)!.push(s.stepId);
      inDegree.set(s.stepId, (inDegree.get(s.stepId) || 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  const ordered: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    ordered.push(cur);
    for (const nxt of adj.get(cur) || []) {
      const nd = (inDegree.get(nxt) || 0) - 1;
      inDegree.set(nxt, nd);
      if (nd === 0) queue.push(nxt);
    }
  }
  if (ordered.length !== steps.length) {
    return { valid: false, error: 'Dependency cycle detected in routine steps.' };
  }
  return { valid: true, orderedIds: ordered };
}
