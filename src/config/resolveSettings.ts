import type { ExportStepContext, OpenAPIDocument, OpenAPIHttpMethod } from '@apicrafthq/plugin-sdk';
import { isRecord, mergeSettings, readFields } from './mergeSettings';
import { configSchema } from './schemas';
import { describeEnvironment } from './settingValues';
import type { ApiSettings, AuthorizerSettings, EnvironmentSettings, GatewayOperation, GatewaySettings } from './types';

const HTTP_METHODS: OpenAPIHttpMethod[] = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

interface KeyRule {
  expected: string;
  accepts: (value: unknown) => boolean;
  optional?: boolean;
}

const text: KeyRule = {
  expected: 'a non-empty string',
  accepts: (value) => typeof value === 'string' && value !== '',
};

const textList: KeyRule = {
  expected: 'a non-empty list of strings',
  accepts: (value) => Array.isArray(value) && value.length > 0 && value.every(text.accepts),
};

const seconds: KeyRule = {
  expected: 'a non-negative integer',
  accepts: (value) => Number.isInteger(value) && (value as number) >= 0,
};

const AUTHORIZER_KEYS: Record<AuthorizerSettings['type'], Record<string, KeyRule>> = {
  lambda: {
    functionName: text,
    identitySource: { ...textList, optional: true },
    ttlSeconds: { ...seconds, optional: true },
  },
  cognito: { userPoolIds: textList },
  jwt: { issuer: text, audience: textList },
};

const parseAuthorizer = (value: unknown, subject: string): AuthorizerSettings => {
  if (!isRecord(value)) throw new Error(`${subject} must be a JSON object`);
  const type = value.type;
  if (typeof type !== 'string' || !Object.hasOwn(AUTHORIZER_KEYS, type)) {
    throw new Error(`${subject}: "type" must be one of ${Object.keys(AUTHORIZER_KEYS).join(', ')}`);
  }
  const rules = AUTHORIZER_KEYS[type as AuthorizerSettings['type']];
  const unknownKey = Object.keys(value).find((key) => key !== 'type' && !Object.hasOwn(rules, key));
  if (unknownKey !== undefined) throw new Error(`${subject}: "${unknownKey}" is not a key of a ${type} authorizer`);
  for (const [key, rule] of Object.entries(rules)) {
    if (value[key] === undefined && rule.optional) continue;
    if (!rule.accepts(value[key])) throw new Error(`${subject}: "${key}" must be ${rule.expected}`);
  }
  return value as AuthorizerSettings;
};

const parseAuthorizers = (value: unknown, level: string): Record<string, AuthorizerSettings> => {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`The authorizers of ${level} must be a JSON object keyed by scheme name`);
  return Object.fromEntries(
    Object.entries(value).map(([name, authorizer]) => [name, parseAuthorizer(authorizer, `Authorizer "${name}" of ${level}`)]),
  );
};

const readEnvironment = (context: ExportStepContext<any>, environment: string): EnvironmentSettings => {
  if (environment === '') return {};
  const value = context.pluginConfig.environment(context.api.slug, environment);
  if (value === undefined) throw new Error(`Environment "${environment}" has no aws config, or does not exist`);
  return { ...readFields(value, configSchema.perEnvironment), name: environment };
};

export const resolveSettings = (
  spec: OpenAPIDocument,
  context: ExportStepContext<any>,
  environment: string,
): GatewaySettings => {
  const api = context.api.slug;
  const apiValue = context.pluginConfig.api(api);
  const apiSettings: ApiSettings = readFields(apiValue, configSchema.perApi);
  const environmentSettings = readEnvironment(context, environment);
  const environmentAuthorizers = parseAuthorizers(environmentSettings.authorizers, describeEnvironment(environmentSettings));
  if (environmentSettings.authorizers !== undefined) environmentSettings.authorizers = environmentAuthorizers;

  const entries = Object.entries(context.schema.resources).flatMap(([resource, { operations }]) =>
    Object.entries(operations).map(([name, entry]) => ({ ...entry, resource, name })),
  );

  // A duplicate operationId must not give an operation the settings, such as an open authorizer, of another one.
  const findMoved = (operationId: string | undefined) => {
    const candidates = entries.filter((candidate) =>
      operationId
      && candidate.operationId === operationId
      && !spec.paths?.[candidate.path]?.[candidate.method.toLowerCase() as OpenAPIHttpMethod]);
    return candidates.length === 1 ? candidates[0] : undefined;
  };

  const operations: GatewayOperation[] = [];
  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;
      const entry = entries.find((candidate) => candidate.path === path && candidate.method.toLowerCase() === method)
        ?? findMoved(operation.operationId);
      const { settings } = mergeSettings(
        apiValue,
        entry && context.pluginConfig.resource(api, entry.resource),
        entry && context.pluginConfig.operation(api, entry.resource, entry.name),
      );
      operations.push({ method, path, operation, ...(entry ? { resource: entry.resource } : {}), settings });
    }
  }

  const backendUrl = environmentSettings.backendUrl ?? apiSettings.backendUrl;
  return {
    environment: environmentSettings,
    ...(backendUrl === undefined ? {} : { backendUrl }),
    authorizers: { ...parseAuthorizers(apiSettings.authorizers, 'the API'), ...environmentAuthorizers },
    operations,
  };
};
