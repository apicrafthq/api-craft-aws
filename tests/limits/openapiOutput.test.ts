import { readFile, readdir } from 'node:fs/promises';
import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkLimitsBrick } from '../../src/limits/checkLimitsBrick';
import { openapiOutput, type OpenapiOutputOptions } from '../../src/limits/openapiOutput';
import { fakeOutputContext, fakeOutputSource, fakeStepContext } from '../support/fakeContext';
import { operation, specOf } from './specs';

const disposals: (() => void)[] = [];
afterEach(() => disposals.splice(0).forEach((dispose) => dispose()));

const setup = (spec: OpenAPIDocument, options: Partial<OpenapiOutputOptions> = {}) => {
  const context = fakeOutputContext<OpenapiOutputOptions>({
    spec,
    options: { apiType: 'rest', format: 'json', maxResources: 300, ...options },
  });
  disposals.push(context.dispose);
  return { context, source: fakeOutputSource({ spec }) };
};

const failingSpec = () =>
  specOf({
    security: [{ key: [] }],
    paths: { '/pet': { get: operation({ 'x-amazon-apigateway-integration': undefined }) } },
  });

describe('openapi output', () => {
  it('reports each problem with its severity', async () => {
    const { context, source } = setup(failingSpec());
    const findings = await openapiOutput.inspect!(source, context);
    expect(findings.map((finding) => finding.severity)).toEqual(['warning', 'error']);
    expect(findings[1]!.message).toContain('GET /pet');
  });

  it('reports the same problems as the brick', async () => {
    const { context, source } = setup(failingSpec());
    const findings = await openapiOutput.inspect!(source, context);
    const stepContext = fakeStepContext({ options: { apiType: 'rest' as const, maxResources: 300, failOnWarnings: true } });
    const failure = await Promise.resolve()
      .then(() => checkLimitsBrick.transform(failingSpec(), stepContext))
      .catch((error: Error) => error.message);
    expect(String(failure).split('\n').slice(1)).toEqual(findings.map((finding) => finding.message));
  });

  it('refuses a definition with errors and writes nothing', async () => {
    const { context, source } = setup(failingSpec());
    await expect(openapiOutput.produce(source, context)).rejects.toThrow('GET /pet');
    expect(await readdir(context.workdir)).toEqual([]);
  });

  const readers: [OpenapiOutputOptions['format'], (text: string) => unknown][] = [
    ['json', (text) => JSON.parse(text)],
    ['yaml', (text) => parse(text)],
  ];

  it.each(readers)('writes a %s file with its warnings and meta', async (format, read) => {
    const spec = specOf({ security: [{ key: [] }] });
    const { context, source } = setup(spec, { format });
    const artifact = await openapiOutput.produce(source, context);
    const content = await readFile(artifact.from as string);
    expect((artifact.from as string).endsWith(`.${format}`)).toBe(true);
    expect(read(content.toString())).toEqual(spec);
    expect(artifact.warnings).toEqual([expect.stringContaining('root security')]);
    expect(artifact.meta).toEqual({ apiType: 'rest', operations: 1, definitionBytes: content.byteLength });
  });
});
