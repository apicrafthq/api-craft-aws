import type { OpenAPIDocument, OpenAPIHttpMethod } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { integrations, type IntegrationsOptions } from '../../../src/bricks/integrations';
import type { GatewayType } from '../../../src/config/types';
import { fakeStepContext, loadFixture, type FakeConfig } from '../../support/fakeContext';

const INTEGRATION_KEY = 'x-amazon-apigateway-integration';
const VALIDATOR_KEY = 'x-amazon-apigateway-request-validator';
const VALIDATORS_KEY = 'x-amazon-apigateway-request-validators';

const petstore = (): OpenAPIDocument => ({
  openapi: '3.0.3',
  info: { title: 'Petstore', version: '1.0.0' },
  paths: {
    '/pet/{petId}': {
      get: { operationId: 'getPet', responses: { '200': { description: 'A pet' } } },
      delete: { operationId: 'deletePet', responses: { '204': { description: 'Deleted' } } },
    },
  },
});

const run = (config: FakeConfig, options: Partial<IntegrationsOptions> = {}, spec = petstore()) => {
  const context = fakeStepContext<IntegrationsOptions>({
    spec,
    config,
    options: { apiType: 'rest', environment: '', ...options },
  });
  const result = integrations.transform(spec, context) as OpenAPIDocument;
  return { spec: result, warnings: context.findings };
};

const operationOf = (spec: OpenAPIDocument, method: OpenAPIHttpMethod = 'get', path = '/pet/{petId}') =>
  spec.paths![path]![method]!;

const integrationOf = (spec: OpenAPIDocument, method?: OpenAPIHttpMethod, path?: string) =>
  operationOf(spec, method, path)[INTEGRATION_KEY];

const lambda: FakeConfig = { api: { integration: 'lambda', functionName: 'pets-{operationId}' } };
const proxy: FakeConfig = { api: { integration: 'http', backendUrl: 'https://petstore.example.com/' } };
const mock: FakeConfig = { api: { integration: 'mock' } };

const functionArn = 'arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:pets-getPet';

describe('integrations brick', () => {
  it('writes a REST Lambda integration', () => {
    expect(integrationOf(run(lambda).spec)).toEqual({
      type: 'aws_proxy',
      httpMethod: 'POST',
      uri: `arn:\${AWS::Partition}:apigateway:\${AWS::Region}:lambda:path/2015-03-31/functions/${functionArn}/invocations`,
      passthroughBehavior: 'when_no_match',
    });
  });

  it('writes an HTTP API Lambda integration', () => {
    expect(integrationOf(run(lambda, { apiType: 'http' }).spec)).toEqual({
      type: 'aws_proxy',
      httpMethod: 'POST',
      uri: functionArn,
      payloadFormatVersion: '2.0',
    });
  });

  it('writes a REST HTTP proxy integration', () => {
    expect(integrationOf(run(proxy).spec, 'delete')).toEqual({
      type: 'http_proxy',
      httpMethod: 'DELETE',
      uri: 'https://petstore.example.com/pet/{petId}',
      requestParameters: { 'integration.request.path.petId': 'method.request.path.petId' },
    });
  });

  it('writes an HTTP API HTTP proxy integration', () => {
    expect(integrationOf(run(proxy, { apiType: 'http' }).spec)).toEqual({
      type: 'http_proxy',
      httpMethod: 'GET',
      uri: 'https://petstore.example.com/pet/{petId}',
      payloadFormatVersion: '1.0',
    });
  });

  it('writes a REST mock integration answering the first 2xx', () => {
    const { spec } = run(mock);

    expect(integrationOf(spec, 'delete')).toEqual({
      type: 'mock',
      requestTemplates: { 'application/json': '{"statusCode": 204}' },
      responses: { default: { statusCode: '204' } },
    });
    expect(Object.keys(operationOf(spec, 'delete').responses!)).toEqual(['204']);
  });

  it('declares a 200 response for a mock operation without a 2xx', () => {
    const spec = petstore();
    spec.paths!['/pet/{petId}']!.get!.responses = { default: { description: 'Error' } };

    run(mock, {}, spec);

    expect(integrationOf(spec)).toMatchObject({ responses: { default: { statusCode: '200' } } });
    expect(operationOf(spec).responses).toHaveProperty('200');
  });

  it('refuses a mock integration on an HTTP API', () => {
    expect(() => run(mock, { apiType: 'http' })).toThrow('Mock integrations are not supported by HTTP APIs');
  });

  it.each<[GatewayType]>([['rest'], ['http']])('drops the greedy marker from a %s backend URI', (apiType) => {
    const spec: OpenAPIDocument = {
      ...petstore(),
      paths: { '/files/{proxy+}': { get: { operationId: 'getFile', responses: {} } } },
    };

    run(proxy, { apiType }, spec);

    expect(integrationOf(spec, 'get', '/files/{proxy+}')).toMatchObject({
      uri: 'https://petstore.example.com/files/{proxy}',
    });
  });

  it('forwards only the path parameters the backend path uses', () => {
    const { spec } = run({
      ...proxy,
      operation: { 'pet/getPet': { backendPath: 'animals' } },
    });

    expect(integrationOf(spec)).toEqual({
      type: 'http_proxy',
      httpMethod: 'GET',
      uri: 'https://petstore.example.com/animals',
    });
  });

  it('applies the environment URL, stage and qualifier', () => {
    const environment = {
      production: {
        stage: 'prod',
        region: 'eu-west-1',
        accountId: '000000000000',
        functionQualifier: 'live',
        backendUrl: 'https://prod.petstore.example.com',
      },
    };

    const { spec } = run(
      {
        api: { integration: 'lambda', functionName: 'pets-{stage}', backendUrl: 'https://petstore.example.com' },
        operation: { 'pet/deletePet': { integration: 'http' } },
        environment,
      },
      { apiType: 'http', environment: 'production' },
    );

    expect(integrationOf(spec)).toMatchObject({
      uri: 'arn:${AWS::Partition}:lambda:eu-west-1:000000000000:function:pets-prod:live',
    });
    expect(integrationOf(spec, 'delete')).toMatchObject({
      uri: 'https://prod.petstore.example.com/pet/{petId}',
    });
  });

  it('lets the operation win over the resource and the API, and writes the timeout', () => {
    const { spec } = run({
      api: { integration: 'lambda', functionName: 'api-function', timeoutMs: 1000 },
      resource: { pet: { functionName: 'pet-function' } },
      operation: { 'pet/deletePet': { integration: 'mock', timeoutMs: 2000 } },
    });

    expect(integrationOf(spec)).toMatchObject({
      uri: expect.stringContaining(':function:pet-function/invocations'),
      timeoutInMillis: 1000,
    });
    expect(integrationOf(spec, 'delete')).toMatchObject({ type: 'mock', timeoutInMillis: 2000 });
  });

  it.each<[string, FakeConfig, string]>([
    ['the API', { api: { integration: 'http', backendUrl: 'not a url' } }, ''],
    [
      'environment "production"',
      { api: proxy.api, environment: { production: { backendUrl: 'not a url' } } },
      'production',
    ],
  ])('refuses a malformed backend URL of %s', (level, config, environment) => {
    expect(() => run(config, { environment })).toThrow(`The backendUrl of ${level} must be an http or https URL`);
  });

  it('accepts a malformed API backend URL that the environment replaces', () => {
    const config: FakeConfig = {
      api: { integration: 'http', backendUrl: 'not a url' },
      environment: { production: { backendUrl: 'https://petstore.example.com' } },
    };

    expect(integrationOf(run(config, { environment: 'production' }).spec))
      .toMatchObject({ uri: 'https://petstore.example.com/pet/{petId}' });
  });

  it.each<[string, FakeConfig]>([['Lambda', lambda], ['mock', mock]])(
    'ignores a malformed backend URL on a %s API',
    (_integration, config) => {
      expect(() => run({ api: { ...(config.api as object), backendUrl: 'not a url' } })).not.toThrow();
    },
  );

  it.each([['region', 'not a region!'], ['accountId', 'abc']])(
    'refuses a malformed %s used in a Lambda ARN',
    (key, value) => {
      const config: FakeConfig = { api: lambda.api, environment: { production: { [key]: value } } };

      expect(() => run(config, { environment: 'production' }))
        .toThrow(`The ${key} of environment "production" must be`);
    },
  );

  it.each<[string, FakeConfig]>([['HTTP', proxy], ['mock', mock]])(
    'ignores a malformed region and account ID on a %s API',
    (_integration, config) => {
      const environment = { production: { region: 'not a region!', accountId: 'abc' } };

      expect(() => run({ ...config, environment }, { environment: 'production' })).not.toThrow();
    },
  );

  it('ignores the account ID of an HTTP API calling a function by ARN', () => {
    const config: FakeConfig = {
      api: { integration: 'lambda', functionName: 'arn:aws:lambda:eu-west-1:000000000000:function:pets' },
      environment: { production: { region: 'not a region!', accountId: 'abc' } },
    };

    expect(() => run(config, { apiType: 'http', environment: 'production' })).not.toThrow();
  });

  it('keeps a hand-written integration', () => {
    const spec = petstore();
    spec.paths!['/pet/{petId}']!.get![INTEGRATION_KEY] = { type: 'mock' };

    run({ api: { integration: 'lambda' }, operation: { 'pet/deletePet': { functionName: 'remove' } } }, {}, spec);

    expect(integrationOf(spec)).toEqual({ type: 'mock' });
    expect(integrationOf(spec, 'delete')).toMatchObject({ type: 'aws_proxy' });
  });

  it('skips operations without an integration setting', () => {
    expect(run({}).spec).toEqual(petstore());
  });

  it('collects every problem into one error', () => {
    const config: FakeConfig = {
      api: { integration: 'lambda' },
      operation: { 'pet/deletePet': { integration: 'http' } },
    };

    expect(() => run(config)).toThrow(
      'Cannot write the API Gateway integrations:\n'
      + 'A Lambda integration needs a functionName (1 location: GET /pet/{petId})\n'
      + 'An HTTP integration needs a backendUrl (1 location: DELETE /pet/{petId})',
    );
  });

  it('groups the operations sharing a problem', () => {
    expect(() => run({ api: { integration: 'lambda' } })).toThrow('(2 locations: GET /pet/{petId}, DELETE /pet/{petId})');
  });

  it('reports a missing stage once for all the operations', () => {
    expect(() => run({ api: { integration: 'lambda', functionName: 'pets-{stage}' } })).toThrow(
      'Cannot write the API Gateway integrations:\n'
      + 'Function name "pets-{stage}" needs {stage}: export with an environment that sets a stage '
      + '(2 locations: GET /pet/{petId}, DELETE /pet/{petId})',
    );
  });

  it('keeps an ARN holding {stage} as is without a stage', () => {
    const functionName = 'arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:pets-{stage}';

    const { spec } = run({ api: { integration: 'lambda', functionName } }, { apiType: 'http' });

    expect(integrationOf(spec)).toMatchObject({ uri: functionName });
  });

  it.each<[GatewayType]>([['rest'], ['http']])('refuses a %s backend path with an unknown placeholder', (apiType) => {
    expect(() => run({ ...proxy, operation: { 'pet/getPet': { backendPath: '/animals/{id}' } } }, { apiType }))
      .toThrow(
        'Backend path "/animals/{id}" uses {id}, which is not a parameter of the operation\'s path (1 location: GET /pet/{petId})',
      );
  });

  it.each<[GatewayType]>([['rest'], ['http']])('refuses a %s backend URL with an unknown placeholder', (apiType) => {
    expect(() => run({ api: { integration: 'http', backendUrl: 'https://petstore.example.com/{tenant}' } }, { apiType }))
      .toThrow('uses {tenant}, which is not a parameter of the operation\'s path (2 locations:');
  });

  it('forwards a path parameter used by the backend URL', () => {
    const { spec } = run({
      api: { integration: 'http', backendUrl: 'https://petstore.example.com/{petId}' },
      operation: { 'pet/getPet': { backendPath: '/profile' } },
    });

    expect(integrationOf(spec)).toMatchObject({
      uri: 'https://petstore.example.com/{petId}/profile',
      requestParameters: { 'integration.request.path.petId': 'method.request.path.petId' },
    });
  });

  it('accepts stage variables in the backend URL', () => {
    const { spec } = run({ api: { integration: 'http', backendUrl: 'https://${stageVariables.host}' } });

    expect(integrationOf(spec)).toMatchObject({ uri: 'https://${stageVariables.host}/pet/{petId}' });
  });

  it.each([
    ['/files/{proxy+}', '/archive/{proxy}'],
    ['/files/{proxy}', '/archive/{proxy+}'],
  ])('treats {proxy+} and {proxy} as the same parameter (%s to %s)', (path, backendPath) => {
    const spec: OpenAPIDocument = { ...petstore(), paths: { [path]: { get: { operationId: 'getFile', responses: {} } } } };

    run({ ...proxy, operation: { 'files/getFile': { backendPath } } }, {}, spec);

    expect(integrationOf(spec, 'get', path)).toMatchObject({
      uri: 'https://petstore.example.com/archive/{proxy}',
      requestParameters: { 'integration.request.path.proxy': 'method.request.path.proxy' },
    });
  });

  it('defines only the request validators in use', () => {
    const { spec } = run({ operation: { 'pet/getPet': { requestValidation: 'params' } } });

    expect(operationOf(spec)[VALIDATOR_KEY]).toBe('params');
    expect(operationOf(spec, 'delete')).not.toHaveProperty(VALIDATOR_KEY);
    expect(spec[VALIDATORS_KEY]).toEqual({
      params: { validateRequestBody: false, validateRequestParameters: true },
    });
  });

  it('writes no validator for none', () => {
    expect(run({ api: { requestValidation: 'none' } }).spec).toEqual(petstore());
  });

  it('warns once and ignores request validation on an HTTP API', () => {
    const { spec, warnings } = run({ api: { requestValidation: 'all' } }, { apiType: 'http' });

    expect(warnings).toHaveLength(1);
    expect(spec).toEqual(petstore());
  });

  it.each<[GatewayType, FakeConfig]>([
    ['rest', lambda],
    ['rest', proxy],
    ['rest', mock],
    ['http', lambda],
    ['http', proxy],
  ])('gives the same %s document when run twice (%j)', (apiType, config) => {
    const settings = { ...config, api: { ...(config.api as object), requestValidation: 'all' } };
    const once = run(settings, { apiType }, loadFixture('petstore-30')).spec;
    const first = structuredClone(once);

    expect(run(settings, { apiType }, once).spec).toEqual(first);
    expect(JSON.stringify(first)).not.toMatch(/\d{12}/);
  });
});
