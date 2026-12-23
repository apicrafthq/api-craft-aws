import { readFile } from 'node:fs/promises';
import type { OpenAPIDocument, PluginBrick } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import plugin from '../../src/plugin';
import { exportPresets } from '../../src/presets/exports';
import { fakeOutputContext, fakeOutputSource, fakeStepContext, loadFixture, type FakeConfig } from '../support/fakeContext';

const api = { integration: 'lambda', functionName: 'petstore-{operationId}' };

const lambdaAuthorizer = { type: 'lambda', functionName: 'petstore-authorizer' };
const cognitoAuthorizer = { type: 'cognito', userPoolIds: ['eu-west-3_Example'] };
const jwtAuthorizer = { type: 'jwt', issuer: 'https://auth.example.com', audience: ['petstore'] };

const configs: Record<string, FakeConfig> = {
  'rest-api': { api: { ...api, authorizers: { petstore_auth: cognitoAuthorizer } } },
  'http-api': { api: { ...api, authorizers: { petstore_auth: jwtAuthorizer, api_key: lambdaAuthorizer } } },
};

const bricks = plugin.bricks as unknown as Record<string, PluginBrick<Record<string, unknown>>>;

const resolveParameters = <T>(value: T, parameters: Record<string, string>): T =>
  JSON.parse(
    JSON.stringify(value).replace(/\{\{params\.(\w+)\}\}/g, (_reference, name: string) => parameters[name]),
  ) as T;

const outputOptionsOf = (output: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(output).filter(([key]) => key !== 'kind' && key !== 'destination'));

const runPreset = async (name: string, spec: OpenAPIDocument, config: FakeConfig, environment = '') => {
  const preset = resolveParameters(exportPresets[name], { environment });
  let document = structuredClone(spec);
  for (const step of preset.transforms ?? []) {
    if (step.use.startsWith('builtin:')) continue;
    const brick = bricks[step.use.replace('aws:', '')];
    const context = fakeStepContext({ spec: document, options: step.options ?? {}, config });
    document = await brick.transform(structuredClone(document), context);
  }

  const outputOptions = { maxResources: 300, ...outputOptionsOf(preset.output) } as never;
  const context = fakeOutputContext({ spec: document, options: outputOptions, config });
  try {
    const source = fakeOutputSource({ spec: document });
    const findings = await plugin.outputs.openapi.inspect!(source, context);
    const artifact = await plugin.outputs.openapi.produce(source, context);
    const file = JSON.parse(await readFile(artifact.from as string, 'utf8')) as OpenAPIDocument;
    return { document: file, findings, warnings: artifact.warnings, meta: artifact.meta };
  } finally {
    context.dispose();
  }
};

describe.each(['petstore-30', 'petstore-31'] as const)('export presets on %s', (fixture) => {
  it.each(['rest-api', 'http-api'])('%s gives an importable definition', async (name) => {
    const result = await runPreset(name, loadFixture(fixture), configs[name]);

    expect(result.document.openapi).toBe('3.0.3');
    expect(result.document.security).toBeUndefined();
    expect(result.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
    const { definitionBytes, ...meta } = result.meta as Record<string, unknown>;
    expect(definitionBytes).toBeGreaterThan(0);
    expect({ ...result, meta }).toMatchSnapshot();
  });
});

describe('export preset parameters', () => {
  it('applies the settings of the environment given as a run parameter', async () => {
    const config = {
      ...configs['rest-api'],
      environment: { prod: { region: 'eu-west-3', accountId: '000000000000', functionQualifier: 'live' } },
    };

    const { document } = await runPreset('rest-api', loadFixture('petstore-30'), config, 'prod');

    expect(document.paths!['/pet']!.post!['x-amazon-apigateway-integration']).toMatchObject({
      uri: expect.stringContaining('lambda:eu-west-3:000000000000:function:petstore-addPet:live/invocations'),
    });
  });

  it.each(Object.entries(exportPresets))('%s only passes options its bricks and output declare', (_name, preset) => {
    for (const step of preset.transforms ?? []) {
      if (step.use.startsWith('builtin:')) continue;
      const brick = bricks[step.use.replace('aws:', '')];
      expect(brick, step.use).toBeDefined();
      expect(Object.keys(brick.options ?? {})).toEqual(expect.arrayContaining(Object.keys(step.options ?? {})));
    }
    expect(preset.output.kind).toBe('aws:openapi');
    expect(Object.keys(plugin.outputs.openapi.optionsSchema!)).toEqual(
      expect.arrayContaining(Object.keys(outputOptionsOf(preset.output))),
    );
  });
});

describe('iam-auth preset', () => {
  it('signs with a middleware the plugin contributes', () => {
    const [middleware] = plugin.presets.config['iam-auth'].defaults!.middlewares!.before!;

    expect(middleware).toMatchObject({ plugin: 'aws', exportName: 'sigv4', options: { service: 'execute-api' } });
    expect(Object.keys(plugin.middlewares)).toContain('sigv4');
  });
});
