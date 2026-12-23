import type { ExportSchema, OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { resolveSettings } from '../../src/config/resolveSettings';
import { fakeStepContext, loadFixture, type FakeConfig } from '../support/fakeContext';

const spec: OpenAPIDocument = {
  openapi: '3.0.3',
  info: { title: 'Petstore', version: '1.0.0' },
  paths: {
    '/pet/{petId}': {
      parameters: [],
      get: { operationId: 'getPet', responses: {} },
      delete: { operationId: 'deletePet', responses: {} },
    },
  },
};

const schema: ExportSchema = {
  resources: {
    animal: { basePath: '/animal', operations: {} },
    pet: {
      basePath: '/pet',
      parent: 'animal',
      operations: { read: { method: 'GET', path: '/pet/{petId}', operationId: 'getPet' } },
    },
  },
  unmapped: [{ method: 'DELETE', path: '/pet/{petId}', operationId: 'deletePet' }],
};

const resolve = (config: FakeConfig, environment = '', resources = schema) =>
  resolveSettings(spec, fakeStepContext({ config, schema: resources }), environment);

describe('resolveSettings', () => {
  it('merges API, resource and operation settings of a mapped operation', () => {
    const { operations } = resolve({
      api: { integration: 'lambda', functionName: 'api-function' },
      resource: { pet: { functionName: 'pet-function', timeoutMs: 500 } },
      operation: { 'pet/read': { timeoutMs: 900 } },
    });

    expect(operations[0]).toMatchObject({
      method: 'get',
      path: '/pet/{petId}',
      resource: 'pet',
      settings: { integration: 'lambda', functionName: 'pet-function', timeoutMs: 900 },
    });
    expect(operations[0]?.operation).toBe(spec.paths?.['/pet/{petId}']?.get);
  });

  it('gives an unmapped operation the API settings only', () => {
    const { operations } = resolve({
      api: { functionName: 'api-function' },
      resource: { pet: { functionName: 'pet-function' } },
    });

    expect(operations[1]).toEqual({
      method: 'delete',
      path: '/pet/{petId}',
      operation: { operationId: 'deletePet', responses: {} },
      settings: { functionName: 'api-function' },
    });
  });

  it('does not inherit from a parent resource', () => {
    const { operations } = resolve({ resource: { animal: { functionName: 'animal-function' } } });

    expect(operations[0]?.settings).toEqual({});
  });

  it('falls back to the operationId when the path differs', () => {
    const renamed: ExportSchema = {
      resources: { pet: { basePath: '/pet', operations: { read: { method: 'get', path: '/pets/{id}', operationId: 'getPet' } } } },
      unmapped: [],
    };

    expect(resolve({ operation: { 'pet/read': { authorizer: 'iam' } } }, '', renamed).operations[0]?.settings)
      .toEqual({ authorizer: 'iam' });
  });

  it('does not take the settings of another operation with the same operationId', () => {
    const duplicated: OpenAPIDocument = {
      ...spec,
      paths: { ...spec.paths, '/admin': { delete: { operationId: 'getPet', responses: {} } } },
    };
    const context = fakeStepContext({ config: { operation: { 'pet/read': { authorizer: 'none' } } }, schema });

    expect(resolveSettings(duplicated, context, '').operations.map(({ settings }) => settings))
      .toEqual([{ authorizer: 'none' }, {}, {}]);
  });

  it('lets the environment replace the backend URL and authorizers name by name', () => {
    const settings = resolve({
      api: {
        backendUrl: 'https://petstore.example.com',
        authorizers: {
          users: { type: 'cognito', userPoolIds: ['us-east-1_example'] },
          partners: { type: 'jwt', issuer: 'https://issuer.example.com', audience: ['petstore'] },
        },
      },
      environment: {
        production: {
          stage: 'prod',
          region: '',
          backendUrl: 'https://prod.petstore.example.com',
          authorizers: { users: { type: 'lambda', functionName: 'authorize', ttlSeconds: 0 } },
        },
      },
    }, 'production');

    expect(settings.backendUrl).toBe('https://prod.petstore.example.com');
    expect(settings.environment).not.toHaveProperty('region');
    expect(settings.environment.stage).toBe('prod');
    expect(settings.authorizers).toEqual({
      users: { type: 'lambda', functionName: 'authorize', ttlSeconds: 0 },
      partners: { type: 'jwt', issuer: 'https://issuer.example.com', audience: ['petstore'] },
    });
  });

  it('reads no environment when none is named', () => {
    const settings = resolve({ api: { backendUrl: 'https://petstore.example.com' } });

    expect(settings.environment).toEqual({});
    expect(settings.backendUrl).toBe('https://petstore.example.com');
  });

  it('refuses an environment without aws config', () => {
    expect(() => resolve({}, 'staging')).toThrow('Environment "staging" has no aws config, or does not exist');
  });

  it.each([
    [['users'], 'The authorizers of the API must be a JSON object'],
    [{ users: 'cognito' }, 'Authorizer "users" of the API must be a JSON object'],
    [{ users: { type: 'basic' } }, 'Authorizer "users" of the API: "type" must be one of'],
    [{ users: { type: 'lambda' } }, 'Authorizer "users" of the API: "functionName" must be'],
    [{ users: { type: 'cognito', userPoolIds: [] } }, '"userPoolIds" must be'],
    [{ users: { type: 'jwt', issuer: 'https://issuer.example.com', audience: 'petstore' } }, '"audience" must be'],
    [{ users: { type: 'lambda', functionName: 'authorize', ttl: 5 } }, '"ttl" is not a key'],
  ])('refuses the authorizers %j', (authorizers, message) => {
    expect(() => resolve({ api: { authorizers } })).toThrow(message);
  });

  it('maps every operation of the fixtures', () => {
    for (const name of ['petstore-30', 'petstore-31'] as const) {
      const fixture = loadFixture(name);
      const { operations } = resolveSettings(fixture, fakeStepContext({ spec: fixture }), '');

      expect(operations.length).toBeGreaterThan(0);
      expect(operations.every((operation) => operation.resource)).toBe(true);
    }
  });
});
