import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../../src/config/mergeSettings';

describe('mergeSettings', () => {
  it('lets the closest level win key by key and records each origin', () => {
    const merged = mergeSettings(
      { integration: 'lambda', functionName: 'api-function', timeoutMs: 1000 },
      { functionName: 'resource-function', authorizer: 'iam' },
      { authorizer: 'none', apiKeyRequired: false, backendPath: '/v2/pet' },
    );

    expect(merged.settings).toEqual({
      integration: 'lambda',
      functionName: 'resource-function',
      authorizer: 'none',
      apiKeyRequired: false,
      timeoutMs: 1000,
      backendPath: '/v2/pet',
    });
    expect(merged.origins).toEqual({
      integration: 'api',
      functionName: 'resource',
      authorizer: 'operation',
      apiKeyRequired: 'operation',
      timeoutMs: 'api',
      backendPath: 'operation',
    });
  });

  it('keeps the parent value over an empty string', () => {
    expect(mergeSettings({ functionName: 'api-function' }, undefined, { functionName: '' })).toEqual({
      settings: { functionName: 'api-function' },
      origins: { functionName: 'api' },
    });
  });

  it.each([undefined, null, 'lambda', 12, ['lambda'], true])('ignores a level holding %j', (value) => {
    expect(mergeSettings(value, value, value)).toEqual({ settings: {}, origins: {} });
  });

  it('ignores unknown keys and values of another shape', () => {
    const { settings } = mergeSettings(
      { backendUrl: 'https://petstore.example.com', authorizers: {}, color: 'blue' },
      { integration: 'sqs', functionName: 42, apiKeyRequired: 'true', timeoutMs: 1.5 },
      { requestValidation: null, authorizer: {} },
    );

    expect(settings).toEqual({});
  });
});
