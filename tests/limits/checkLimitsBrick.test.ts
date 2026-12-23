import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { checkLimitsBrick, type CheckLimitsOptions } from '../../src/limits/checkLimitsBrick';
import { fakeStepContext } from '../support/fakeContext';
import { operation, specOf } from './specs';

const run = async (spec: OpenAPIDocument, options: Partial<CheckLimitsOptions> = {}) => {
  const context = fakeStepContext<CheckLimitsOptions>({
    spec,
    options: { apiType: 'rest', maxResources: 300, failOnWarnings: false, ...options },
  });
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
  it('returns the definition unchanged and logs one warning per rule', async () => {
    const spec = warningSpec();
    const { context, result } = await run(spec);
    expect(result).toBe(spec);
    expect(result).toEqual(warningSpec());
    expect(context.logger.entries.map((entry) => entry.level)).toEqual(['warn', 'warn', 'warn']);
    expect(context.logger.entries.map((entry) => entry.message).join('\n')).toContain('A-pet, A-user');
  });

  it('throws every error at once and leaves warnings out', async () => {
    const failure = await run(errorSpec()).catch((error: Error) => error.message);
    expect(failure).toContain('API "petstore"');
    expect(failure).toContain('GET /pet');
    expect(failure).toContain('TRACE /pet');
    expect(failure).not.toContain('root security');
  });

  it('throws on warnings with failOnWarnings', async () => {
    await expect(run(warningSpec(), { failOnWarnings: true })).rejects.toThrow('root security');
  });
});
