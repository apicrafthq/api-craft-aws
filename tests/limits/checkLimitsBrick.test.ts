import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { checkLimitsBrick, type CheckLimitsOptions } from '../../src/limits/checkLimitsBrick';
import { fakeStepContext } from '../support/fakeContext';
import { operation, specOf } from './specs';

const run = async (spec: OpenAPIDocument, options: Partial<CheckLimitsOptions> = {}, hasReport = true) => {
  const context = fakeStepContext<CheckLimitsOptions>({
    spec,
    options: { apiType: 'rest', maxResources: 300, failOnWarnings: false, ...options },
  });
  if (!hasReport) delete (context as unknown as Record<string, unknown>).report;
  return { context, result: await checkLimitsBrick.transform(spec, context) };
};

const warningSpec = () =>
  specOf({ security: [{ key: [] }], components: { schemas: { 'A-pet': { nullable: true }, 'A-user': {} } } });

const errorSpec = () =>
  specOf({
    security: [{ key: [] }],
    paths: { '/pet': { get: operation({ 'x-amazon-apigateway-integration': undefined }), trace: operation() } },
  });

describe('check-limits', () => {
  it('returns the definition unchanged and reports one warning per rule', async () => {
    const spec = warningSpec();
    const { context, result } = await run(spec);
    expect(result).toBe(spec);
    expect(result).toEqual(warningSpec());
    expect(context.findings.map(({ severity }) => severity)).toEqual(['warning', 'warning', 'warning']);
    expect(context.findings.map(({ message }) => message).join('\n')).toContain('A-pet, A-user');
    expect(context.logger.entries).toEqual([]);
  });

  it('reports every error instead of throwing', async () => {
    const { context } = await run(errorSpec());
    const errors = context.findings.filter(({ severity }) => severity === 'error');
    const messages = errors.map(({ message }) => message).join('\n');
    expect(messages).toContain('GET /pet');
    expect(messages).toContain('TRACE /pet');
    expect(context.logger.entries).toEqual([]);
  });

  it('reports warnings as errors with failOnWarnings', async () => {
    const { context } = await run(warningSpec(), { failOnWarnings: true });
    expect(context.findings.map(({ severity }) => severity)).toEqual(['error', 'error', 'error']);
  });
});

describe('check-limits on API Craft 0.4.0-beta.0', () => {
  it('logs one warning per rule', async () => {
    const { context } = await run(warningSpec(), {}, false);
    expect(context.logger.entries.map((entry) => entry.level)).toEqual(['warn', 'warn', 'warn']);
  });

  it('throws every error at once and leaves warnings out', async () => {
    const failure = await run(errorSpec(), {}, false).catch((error: Error) => error.message);
    expect(failure).toContain('API "petstore"');
    expect(failure).toContain('GET /pet');
    expect(failure).toContain('TRACE /pet');
    expect(failure).not.toContain('root security');
  });

  it('throws on warnings with failOnWarnings', async () => {
    await expect(run(warningSpec(), { failOnWarnings: true }, false)).rejects.toThrow('root security');
  });
});
