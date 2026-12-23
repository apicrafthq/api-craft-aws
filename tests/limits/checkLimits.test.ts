import type { OpenAPIDocument, OpenAPISchemaObject } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { checkLimits, type LimitOptions } from '../../src/limits/checkLimits';
import { http, operation, pathsOf, problemsOf, rest, specOf } from './specs';

const withOperation = (extra: Parameters<typeof operation>[0]): OpenAPIDocument =>
  specOf({ paths: { '/pet': { get: operation(extra) } } });

const withTimeout = (timeoutInMillis: number): OpenAPIDocument =>
  withOperation({ 'x-amazon-apigateway-integration': { type: 'mock', timeoutInMillis } });

const withSchemas = (schemas: Record<string, OpenAPISchemaObject>): OpenAPIDocument =>
  specOf({ components: { schemas } });

const scopes = (count: number) => Array.from({ length: count }, (_value, index) => `scope:${index}`);

const authorizers = (count: number): OpenAPIDocument =>
  specOf({
    components: {
      securitySchemes: Object.fromEntries(
        Array.from({ length: count }, (_value, index) => [
          `authorizer${index}`,
          { type: 'apiKey', 'x-amazon-apigateway-authorizer': { type: 'jwt' } },
        ]),
      ),
    },
  });

interface RuleCase {
  rule: string;
  options: LimitOptions;
  severity: 'error' | 'warning';
  passing: OpenAPIDocument;
  failing: OpenAPIDocument;
}

const large = (bytes: number): OpenAPIDocument =>
  specOf({ info: { title: 'Petstore', version: '1.0.0', description: 'a'.repeat(bytes) } });

const cases: RuleCase[] = [
  { rule: 'openapi-version', options: http, severity: 'error', passing: specOf(), failing: specOf({ openapi: '3.1.0' }) },
  {
    rule: 'missing-integration',
    options: http,
    severity: 'error',
    passing: specOf(),
    failing: withOperation({ 'x-amazon-apigateway-integration': undefined }),
  },
  {
    rule: 'unsupported-integration',
    options: http,
    severity: 'error',
    passing: withOperation({ 'x-amazon-apigateway-integration': { type: 'aws_proxy' } }),
    failing: withOperation({ 'x-amazon-apigateway-integration': { type: 'MOCK' } }),
  },
  {
    rule: 'path-characters',
    options: rest,
    severity: 'error',
    passing: pathsOf('/', '/pet-store/v1.0/a_b,c:d/{petId}/{proxy+}'),
    failing: pathsOf('/pet/find by status'),
  },
  {
    rule: 'greedy-position',
    options: http,
    severity: 'error',
    passing: pathsOf('/pet/{proxy+}'),
    failing: pathsOf('/pet/{proxy+}/photos'),
  },
  {
    rule: 'sibling-parameters',
    options: rest,
    severity: 'error',
    passing: pathsOf('/pet/{petId}', '/pet/{petId}/photos', '/user/{username}'),
    failing: pathsOf('/pet/{petId}', '/pet/{name}/photos'),
  },
  {
    rule: 'external-reference',
    options: http,
    severity: 'error',
    passing: withSchemas({ Pet: { $ref: '#/components/schemas/Animal' } }),
    failing: withSchemas({ Pet: { $ref: './animal.json#/Animal' } }),
  },
  {
    rule: 'definition-size',
    options: rest,
    severity: 'error',
    passing: large(6 * 1024 * 1024 - 1000),
    failing: large(6 * 1024 * 1024),
  },
  {
    rule: 'resource-count',
    options: { apiType: 'rest', maxResources: 3 },
    severity: 'error',
    passing: pathsOf('/pet/{petId}'),
    failing: pathsOf('/pet/{petId}/photos'),
  },
  {
    rule: 'resource-count',
    options: { apiType: 'http', maxResources: 1 },
    severity: 'error',
    passing: pathsOf('/pet/{petId}/photos'),
    failing: pathsOf('/pet', '/store'),
  },
  { rule: 'integration-timeout', options: rest, severity: 'error', passing: withTimeout(50), failing: withTimeout(49) },
  { rule: 'integration-timeout', options: rest, severity: 'error', passing: withTimeout(50), failing: withTimeout(-5) },
  { rule: 'integration-timeout', options: rest, severity: 'warning', passing: withTimeout(29_000), failing: withTimeout(29_001) },
  { rule: 'integration-timeout', options: http, severity: 'error', passing: withTimeout(30_000), failing: withTimeout(30_001) },
  { rule: 'integration-timeout', options: http, severity: 'error', passing: withTimeout(50), failing: withTimeout(49) },
  { rule: 'authorizer-count', options: http, severity: 'warning', passing: authorizers(10), failing: authorizers(11) },
  {
    rule: 'scope-count',
    options: http,
    severity: 'error',
    passing: withOperation({ security: [{ oauth: scopes(10) }] }),
    failing: withOperation({ security: [{ oauth: scopes(11) }] }),
  },
  {
    rule: 'security-alternatives',
    options: http,
    severity: 'error',
    passing: specOf({ security: [{ oauth: [] }, { key: [] }], paths: { '/pet': { get: operation({ security: [] }) } } }),
    failing: specOf({ security: [{ oauth: [] }, { key: [] }] }),
  },
  {
    rule: 'security-alternatives',
    options: http,
    severity: 'error',
    passing: withOperation({ security: [{ oauth: [] }] }),
    failing: withOperation({ security: [{ oauth: [], key: [] }] }),
  },
  {
    rule: 'unsupported-method',
    options: http,
    severity: 'error',
    passing: specOf(),
    failing: specOf({ paths: { '/pet': { trace: operation() } } }),
  },
  {
    rule: 'model-name',
    options: rest,
    severity: 'warning',
    passing: withSchemas({ Pet2: { type: 'object' } }),
    failing: withSchemas({ 'Pet_2': { type: 'object' } }),
  },
  {
    rule: 'schema-keywords',
    options: rest,
    severity: 'warning',
    passing: withSchemas({ Pet: { type: 'string', format: 'uuid' } }),
    failing: withSchemas({ Pet: { type: 'string', nullable: true } }),
  },
  {
    rule: 'root-security',
    options: rest,
    severity: 'warning',
    passing: specOf({ security: [] }),
    failing: specOf({ security: [{ key: [] }] }),
  },
];

describe('checkLimits rules', () => {
  it.each(cases)('$rule ($options.apiType, $severity)', ({ rule, options, severity, passing, failing }) => {
    expect(problemsOf(passing, options, rule)).toEqual([]);
    expect(problemsOf(failing, options, rule).map((problem) => problem.severity)).toEqual([severity]);
  });

  it.each(['path-characters', 'sibling-parameters', 'definition-size', 'model-name', 'schema-keywords', 'root-security'])(
    '%s is for REST APIs only',
    (rule) => {
      const failing = cases.find((candidate) => candidate.rule === rule)!.failing;
      expect(problemsOf(failing, http, rule)).toEqual([]);
    },
  );

  it.each(['scope-count', 'security-alternatives'])('%s is for HTTP APIs only', (rule) => {
    const failing = cases.find((candidate) => candidate.rule === rule)!.failing;
    expect(problemsOf(failing, rest, rule)).toEqual([]);
  });
});

describe('checkLimits', () => {
  it('finds nothing in a clean definition', () => {
    expect(checkLimits(specOf(), rest)).toEqual([]);
    expect(checkLimits(specOf(), http)).toEqual([]);
  });

  it.each(['{petId', 'pet{petId}', '{petId}.json', 'a+b', '{}'])('refuses the path segment %s', (segment) => {
    expect(problemsOf(pathsOf(`/${segment}`), rest, 'path-characters')).toHaveLength(1);
  });

  it('allows an API key next to an authorizer on a REST API', () => {
    expect(checkLimits(withOperation({ security: [{ oauth: [], key: [] }] }), rest)).toEqual([]);
  });

  it.each([rest, http])('checks ANY method operations ($apiType)', (options) => {
    const spec = specOf({ paths: { '/pet': { 'x-amazon-apigateway-any-method': { responses: {} } } } });
    expect(problemsOf(spec, options, 'missing-integration')[0]!.locations).toEqual(['ANY /pet']);
  });

  it('refuses a mock integration on HTTP APIs only, ANY method operations included', () => {
    const mocked = operation({ 'x-amazon-apigateway-integration': { type: 'mock' } });
    const spec = specOf({ paths: { '/pet': { get: mocked, 'x-amazon-apigateway-any-method': mocked } } });
    expect(problemsOf(spec, http, 'unsupported-integration')[0]!.locations).toEqual(['GET /pet', 'ANY /pet']);
    expect(problemsOf(spec, rest, 'unsupported-integration')).toEqual([]);
  });

  it('counts ANY method operations as routes', () => {
    const spec = specOf({ paths: { '/pet': { get: operation(), 'x-amazon-apigateway-any-method': operation() } } });
    expect(problemsOf(spec, { apiType: 'http', maxResources: 1 }, 'resource-count')).toHaveLength(1);
  });

  it('follows the references of API Gateway extensions only', () => {
    const spec = withOperation({
      'x-amazon-apigateway-integration': { $ref: './integration.json' },
      'x-codegen': { $ref: './data.json' },
    });
    expect(problemsOf(spec, http, 'external-reference')[0]!.locations).toEqual([
      '#/paths/~1pet/get/x-amazon-apigateway-integration -> ./integration.json',
    ]);
  });

  it('groups every location of a rule in one problem', () => {
    const [problem, ...others] = problemsOf(pathsOf('/a b', '/c d'), rest, 'path-characters');
    expect(others).toEqual([]);
    expect(problem!.locations).toEqual(['/a b', '/c d']);
  });

  it('says which quotas can be raised', () => {
    expect(problemsOf(pathsOf('/pet'), { apiType: 'rest', maxResources: 1 }, 'resource-count')[0]!.message).toContain('adjustable');
    expect(problemsOf(authorizers(11), rest, 'authorizer-count')[0]!.message).toContain('adjustable');
  });

  it('reads the keywords of schemas only, not names or data', () => {
    const spec = withSchemas({
      default: {
        type: 'object',
        properties: { example: { type: 'string' }, nullable: { type: 'boolean' } },
        enum: [{ readOnly: true, $ref: './data.json' }],
        'x-ui': { default: 1, readOnly: true, $ref: './data.json' },
      },
    });
    spec.paths!['/pet']!.get!.responses = {
      default: {
        description: 'OK',
        content: {
          'application/json': {
            schema: { type: 'string' },
            examples: { pet: { value: { $ref: './data.json', default: 1 } } },
          },
        },
      },
    };
    expect(checkLimits(spec, rest)).toEqual([]);
  });

  it('finds keywords and references wherever a schema is', () => {
    const spec = specOf();
    spec.paths!['/pet']!.get!.parameters = [{ name: 'limit', in: 'query', schema: { type: 'integer', format: 'int32' } }];
    spec.paths!['/pet']!.get!.responses = {
      default: { content: { 'application/json': { schema: { properties: { default: { $ref: 'pet.json' }, id: { readOnly: true } } } } } },
    };
    const [keywords] = problemsOf(spec, rest, 'schema-keywords');
    expect(keywords!.message).toContain('readOnly, format int32');
    expect(keywords!.locations).toEqual([
      '#/paths/~1pet/get/responses/default/content/application~1json/schema/properties/id (readOnly)',
      '#/paths/~1pet/get/parameters/0/schema (format int32)',
    ]);
    expect(problemsOf(spec, rest, 'external-reference')[0]!.locations).toEqual([
      '#/paths/~1pet/get/responses/default/content/application~1json/schema/properties/default -> pet.json',
    ]);
  });

  it('never changes the definition', () => {
    for (const { failing, options } of cases) {
      const before = structuredClone(failing);
      checkLimits(failing, options);
      expect(failing).toEqual(before);
    }
  });
});
