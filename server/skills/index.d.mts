import type { MemoryServiceLike } from '../memory/index.mjs';

export interface SkillDispatcherLike {
  getCatalogSnapshot(): Record<string, unknown>;
  setSkillEnabled(skillId: string, enabled: boolean): Record<string, unknown>;
  setPublicLookupsEnabled(enabled: boolean): Record<string, unknown>;
  clearCache(): Record<string, unknown>;
  cancelRequest(requestId: string): Record<string, unknown>;
  cancelSession(sessionId: string): Record<string, unknown>;
  handleQuery(input: {
    text: string;
    sessionId?: string;
    turnId?: string | null;
    source?: string;
  }): Promise<Record<string, unknown>>;
  answerQuiz(input: {
    sessionId?: string;
    answer?: string;
    action?: 'answer' | 'stop';
  }): Record<string, unknown>;
  previewSaveResultToMemory(resultId: string): Record<string, unknown>;
  confirmSaveResultToMemory(resultId: string): Promise<Record<string, unknown>>;
}

export class SkillCatalog {
  constructor(options?: { skillsDir?: string; prefsPath?: string | null });
}

export class SkillDispatcher implements SkillDispatcherLike {
  constructor(options?: {
    catalog?: SkillCatalog;
    skillsDir?: string;
    prefsPath?: string | null;
    memoryService?: MemoryServiceLike | null;
  });
  getCatalogSnapshot(): Record<string, unknown>;
  setSkillEnabled(skillId: string, enabled: boolean): Record<string, unknown>;
  setPublicLookupsEnabled(enabled: boolean): Record<string, unknown>;
  clearCache(): Record<string, unknown>;
  cancelRequest(requestId: string): Record<string, unknown>;
  cancelSession(sessionId: string): Record<string, unknown>;
  handleQuery(input: {
    text: string;
    sessionId?: string;
    turnId?: string | null;
    source?: string;
  }): Promise<Record<string, unknown>>;
  answerQuiz(input: {
    sessionId?: string;
    answer?: string;
    action?: 'answer' | 'stop';
  }): Record<string, unknown>;
  previewSaveResultToMemory(resultId: string): Record<string, unknown>;
  confirmSaveResultToMemory(resultId: string): Promise<Record<string, unknown>>;
}
