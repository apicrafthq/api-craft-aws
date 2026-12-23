import { readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ExportApi,
  ExportSchema,
  ExportStepContext,
  OpenAPIDocument,
  OpenAPIHttpMethod,
  OutputContext,
  OutputFinding,
  OutputSource,
  PluginConfigReader,
  ScriptLogger,
} from '@apicrafthq/plugin-sdk';
import { stringify } from 'yaml';
import { createTemporaryDirectory } from './temporaryRoot';

const HTTP_METHODS: OpenAPIHttpMethod[] = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

export interface FakeConfig {
  api?: unknown;
  /** Keyed by resource slug. */
  resource?: Record<string, unknown>;
  /** Keyed by `<resource>/<operation>`. */
  operation?: Record<string, unknown>;
  /** Keyed by request name. */
  request?: Record<string, unknown>;
  /** Keyed by environment name. */
  environment?: Record<string, unknown>;
}

export interface RecordingLogger extends ScriptLogger {
  entries: { level: 'debug' | 'info' | 'warn' | 'error'; message: string; args: unknown[] }[];
}

export const fakeApi: ExportApi = { slug: 'petstore', name: 'Petstore' };

export const loadFixture = (name: 'petstore-30' | 'petstore-31'): OpenAPIDocument =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8')) as OpenAPIDocument;

export const recordingLogger = (): RecordingLogger => {
  const entries: RecordingLogger['entries'] = [];
  const record = (level: RecordingLogger['entries'][number]['level']) => (message: string, ...args: unknown[]) => {
    entries.push({ level, message, args });
  };
  return { entries, debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error') };
};

export const fakePluginConfig = (config: FakeConfig = {}): PluginConfigReader => ({
  api: () => structuredClone(config.api),
  resource: (_api, resource) => structuredClone(config.resource?.[resource]),
  operation: (_api, resource, operation) => structuredClone(config.operation?.[`${resource}/${operation}`]),
  request: (_api, request) => structuredClone(config.request?.[request]),
  environment: (_api, environment) => structuredClone(config.environment?.[environment]),
});

/** One resource per first path segment, operations named after their `operationId`. */
export const fakeSchema = (spec: OpenAPIDocument): ExportSchema => {
  const resources: ExportSchema['resources'] = {};
  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    const slug = path.split('/')[1] || 'root';
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;
      const operationId = operation.operationId ?? `${method} ${path}`;
      resources[slug] ??= { basePath: `/${slug}`, operations: {} };
      resources[slug].operations[operationId] = { method, path, operationId };
    }
  }
  return { resources, unmapped: [] };
};

export interface FakeContextInput<O> {
  spec?: OpenAPIDocument;
  options?: O;
  config?: FakeConfig;
  /** Replaces the mapping derived from the spec. */
  schema?: ExportSchema;
}

export const fakeStepContext = <O = Record<string, never>>(
  input: FakeContextInput<O> = {},
): ExportStepContext<O> & { logger: RecordingLogger; findings: OutputFinding[] } => {
  const findings: OutputFinding[] = [];
  return {
    source: fakeApi.slug,
    api: fakeApi,
    schema: input.schema ?? fakeSchema(input.spec ?? loadFixture('petstore-30')),
    profile: { slug: 'rest-api' },
    options: (input.options ?? {}) as O,
    pluginConfig: fakePluginConfig(input.config),
    logger: recordingLogger(),
    findings,
    report: (finding) => {
      findings.push(finding);
    },
  };
};

export const fakeOutputSource = (input: Pick<FakeContextInput<never>, 'spec' | 'schema'> = {}): OutputSource => {
  const spec = input.spec ?? loadFixture('petstore-30');
  return { name: fakeApi.slug, spec, api: fakeApi, schema: input.schema ?? fakeSchema(spec) };
};

export const fakeOutputContext = <O = Record<string, never>>(
  input: FakeContextInput<O> = {},
): OutputContext<O> & { logger: RecordingLogger; dispose: () => void } => {
  const spec = input.spec ?? loadFixture('petstore-30');
  const workdir = createTemporaryDirectory('output-');
  return {
    profile: { slug: 'rest-api' },
    options: (input.options ?? {}) as O,
    pluginConfig: fakePluginConfig(input.config),
    logger: recordingLogger(),
    signal: new AbortController().signal,
    workdir,
    specFile: async ({ format = 'yaml' } = {}) => {
      const path = join(workdir, `${fakeApi.slug}.openapi.${format}`);
      await writeFile(path, format === 'json' ? `${JSON.stringify(spec, null, 2)}\n` : stringify(spec));
      return path;
    },
    exec: () => Promise.reject(new Error('This plugin runs no binary')),
    dispose: () => rmSync(workdir, { recursive: true, force: true }),
  };
};
