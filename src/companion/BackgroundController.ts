import type { EnvironmentPreference, ResolvedEnvironment } from './characterTypes';

export interface EnvironmentSchedule {
  morningStartHour: number; // inclusive, local Windows time (default 6 -> 06:00)
  nightStartHour: number;   // inclusive, local Windows time (default 18 -> 18:00)
}

export const DEFAULT_ENVIRONMENT_SCHEDULE: EnvironmentSchedule = {
  morningStartHour: 6,
  nightStartHour: 18,
};

export const BACKGROUND_MODE_STORAGE_KEY = 'naina.companion.backgroundMode.v1';

export function resolveEnvironment(
  preference: EnvironmentPreference,
  now: Date = new Date(),
  schedule: EnvironmentSchedule = DEFAULT_ENVIRONMENT_SCHEDULE
): ResolvedEnvironment {
  if (preference === 'morning') return 'morning';
  if (preference === 'night') return 'night';
  const hour = now.getHours();
  if (hour >= schedule.morningStartHour && hour < schedule.nightStartHour) {
    return 'morning';
  }
  return 'night';
}

export class BackgroundController {
  private preference: EnvironmentPreference;
  private schedule: EnvironmentSchedule;

  constructor(
    initialPreference: EnvironmentPreference = 'auto',
    schedule: EnvironmentSchedule = DEFAULT_ENVIRONMENT_SCHEDULE
  ) {
    this.preference = initialPreference;
    this.schedule = schedule;
  }

  setPreference(preference: EnvironmentPreference): void {
    this.preference = preference;
  }

  getPreference(): EnvironmentPreference {
    return this.preference;
  }

  resolve(now: Date = new Date()): ResolvedEnvironment {
    return resolveEnvironment(this.preference, now, this.schedule);
  }
}
