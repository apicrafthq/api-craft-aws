import type { OptionSchema } from '@apicrafthq/plugin-sdk';
import { configSchema } from './schemas';
import type { OperationSettings } from './types';

export type SettingsLevel = 'api' | 'resource' | 'operation';

export interface MergedSettings {
  settings: OperationSettings;
  origins: Partial<Record<keyof OperationSettings, SettingsLevel>>; // where each kept value comes from
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const matchesSchema = (value: unknown, schema: OptionSchema): boolean => {
  if (value === undefined || value === null || value === '') return false;
  if ('x-widget' in schema) return true;
  if (schema.type === 'integer') return Number.isInteger(value);
  if (typeof value !== schema.type) return false;
  return !('enum' in schema) || (schema.enum as readonly unknown[]).includes(value);
};

/** Stored values are raw: only the schema's fields holding a value of the declared shape are kept. */
export const readFields = (value: unknown, schema: Record<string, OptionSchema>): Record<string, unknown> => {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, field]) => Object.hasOwn(value, key) && matchesSchema(value[key], field))
      .map(([key]) => [key, value[key]]),
  );
};

export const mergeSettings = (api: unknown, resource: unknown, operation: unknown): MergedSettings => {
  const settings: Record<string, unknown> = {};
  const origins: Record<string, SettingsLevel> = {};
  const levels = [['api', api], ['resource', resource], ['operation', operation]] as const;
  for (const [level, value] of levels) {
    for (const [key, field] of Object.entries(readFields(value, configSchema.perOperation))) {
      settings[key] = field;
      origins[key] = level;
    }
  }
  return { settings, origins };
};
