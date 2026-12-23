import type { OpenAPIDocument, OpenAPIOperation, OpenAPISecurityRequirement } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { authorizers } from '../../../src/bricks/authorizers';
import type { AuthorizerSettings, GatewayType } from '../../../src/config/types';
import { fakeStepContext, loadFixture, type FakeConfig } from '../../support/fakeContext';

const API_TYPES: GatewayType[] = ['rest', 'http'];

const lambda: AuthorizerSettings = { type: 'lambda', functionName: 'pet-authorizer' };
const cognito: AuthorizerSettings = { type: 'cognito', userPoolIds: ['eu-west-1_petstore'] };
const jwt: AuthorizerSettings = { type: 'jwt', issuer: 'https://issuer.example.com', audience: ['petstore'] };

const lambdaUri = 'arn:${AWS::Partition}:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/'
  + 'arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:pet-authorizer/invocations';

const specOf = (
  operations: Record<string, OpenAPISecurityRequirement[] | undefined>,
  extra: Partial<OpenAPIDocument> = {},
): OpenAPIDocument => ({
  openapi: '3.0.3',
  info: { title: 'Petstore', version: '1.0.0' },
  paths: Object.fromEntries(
    Object.entries(operations).map(([name, security]) => {
      const operation: OpenAPIOperation = { operationId: name, ...(security ? { security } : {}), responses: {} };
      return [`/pet/${name}`, { get: operation }];
    }),
  ),
  ...extra,
});

const run = (
  spec: OpenAPIDocument,
  config: FakeConfig = {},
  apiType: GatewayType = 'rest',
  environment = '',
) => {
  const context = fakeStepContext({ spec, config, options: { apiType, environment } });
  const output = authorizers.transform(structuredClone(spec), context) as OpenAPIDocument;
  const security = (name: string) => output.paths![`/pet/${name}`]!.get!.security;
  const warnings = context.findings.filter(({ severity }) => severity === 'warning').map(({ message }) => message);
  return { output, security, schemes: output.components?.securitySchemes, warnings };
};

const configured = (entries: Record<string, AuthorizerSettings>, settings: Record<string, unknown> = {}): FakeConfig =>
  ({ api: { authorizers: entries, ...settings } });

describe('scheme shapes', () => {
  const spec = specOf({ list: [{ auth: ['read:pets'] }] });
  const shape = (authorizer: AuthorizerSettings, apiType: GatewayType) => {
    const { security, schemes } = run(spec, configured({ auth: authorizer }), apiType);
    return { security: security('list'), scheme: schemes!.auth };
  };

  it('writes a Lambda authorizer on REST, without scopes', () => {
    expect(shape(lambda, 'rest')).toEqual({
      security: [{ auth: [] }],
      scheme: {
        type: 'apiKey',
        name: 'Authorization',
        in: 'header',
        'x-amazon-apigateway-authtype': 'custom',
        'x-amazon-apigateway-authorizer': {
          type: 'request',
          authorizerUri: lambdaUri,
          identitySource: 'method.request.header.Authorization',
        },
      },
    });
  });

  it('writes a Lambda authorizer on HTTP', () => {
    expect(shape({ ...lambda, ttlSeconds: 0 } as AuthorizerSettings, 'http')).toEqual({
      security: [{ auth: [] }],
      scheme: {
        type: 'apiKey',
        name: 'Authorization',
        in: 'header',
        'x-amazon-apigateway-authorizer': {
          type: 'request',
          authorizerUri: lambdaUri,
          identitySource: '$request.header.Authorization',
          authorizerPayloadFormatVersion: '2.0',
          enableSimpleResponses: true,
          authorizerResultTtlInSeconds: 0,
        },
      },
    });
  });

  it.each([
    [['method.request.querystring.token'], 'token', 'query'],
    [['method.request.header.X-Pet'], 'X-Pet', 'header'],
    [['context.identity.sourceIp'], 'Unused', 'header'],
    [['method.request.header.A', 'method.request.querystring.b'], 'Unused', 'header'],
  ])('names a Lambda scheme after identity sources %j', (identitySource, name, location) => {
    const { scheme } = shape({ type: 'lambda', functionName: 'pet-authorizer', identitySource }, 'rest');
    expect(scheme).toMatchObject({ name, in: location });
    expect(scheme!['x-amazon-apigateway-authorizer']).toMatchObject({ identitySource: identitySource.join(', ') });
  });

  it.each([['region', 'not a region!'], ['accountId', 'abc']])('refuses a malformed %s used by an authorizer', (key, value) => {
    const config = { ...configured({ petstore_auth: cognito }), environment: { production: { [key]: value } } };

    expect(() => run(specOf({ pets: [{ petstore_auth: [] }] }), config, 'rest', 'production'))
      .toThrow(`The ${key} of environment "production" must be`);
  });

  it('ignores a malformed region, account ID and backend URL that no authorizer uses', () => {
    const config = {
      ...configured({ petstore_auth: jwt }),
      environment: { production: { region: 'not a region!', accountId: 'abc', backendUrl: 'not a url' } },
    };

    expect(() => run(specOf({ pets: [{ petstore_auth: [] }] }), config, 'rest', 'production')).not.toThrow();
  });

  it('writes a Cognito authorizer on REST and keeps the scopes', () => {
    expect(shape(cognito, 'rest')).toEqual({
      security: [{ auth: ['read:pets'] }],
      scheme: {
        type: 'apiKey',
        name: 'Authorization',
        in: 'header',
        'x-amazon-apigateway-authtype': 'cognito_user_pools',
        'x-amazon-apigateway-authorizer': {
          type: 'cognito_user_pools',
          providerARNs: ['arn:${AWS::Partition}:cognito-idp:${AWS::Region}:${AWS::AccountId}:userpool/eu-west-1_petstore'],
        },
      },
    });
  });

  it('refuses a Cognito authorizer on HTTP', () => {
    expect(() => shape(cognito, 'http')).toThrow('REST APIs only');
  });

  it('writes a JWT authorizer on REST', () => {
    expect(shape(jwt, 'rest')).toEqual({
      security: [{ auth: ['read:pets'] }],
      scheme: {
        type: 'apiKey',
        name: 'Authorization',
        in: 'header',
        'x-amazon-apigateway-authtype': 'jwt',
        'x-amazon-apigateway-authorizer': {
          type: 'jwt',
          jwtConfiguration: {
            issuers: [{ issuer: 'https://issuer.example.com', audiences: ['petstore'] }],
            defaultAlgorithms: ['RS256', 'ES256'],
          },
        },
      },
    });
  });

  it('writes a JWT authorizer on HTTP', () => {
    expect(shape(jwt, 'http')).toEqual({
      security: [{ auth: ['read:pets'] }],
      scheme: {
        type: 'oauth2',
        'x-amazon-apigateway-authorizer': {
          type: 'jwt',
          jwtConfiguration: { issuer: 'https://issuer.example.com', audience: ['petstore'] },
          identitySource: '$request.header.Authorization',
        },
      },
    });
  });

  it.each(API_TYPES)('writes IAM auth on %s', (apiType) => {
    const { security, schemes } = run(spec, { api: { authorizer: 'iam' } }, apiType);
    expect(security('list')).toEqual([{ sigv4: [] }]);
    expect(schemes!.sigv4).toEqual({
      type: 'apiKey',
      name: 'Authorization',
      in: 'header',
      'x-amazon-apigateway-authtype': 'awsSigv4',
    });
  });
});

describe('selection', () => {
  it.each(API_TYPES)('inherits the root security and removes it on %s', (apiType) => {
    const spec = specOf({ list: undefined, open: [] }, { security: [{ auth: [] }] });
    const { output, security } = run(spec, configured({ auth: lambda }), apiType);
    expect(security('list')).toEqual([{ auth: [] }]);
    expect(security('open')).toEqual([]);
    expect(output).not.toHaveProperty('security');
  });

  it('leaves an unprotected spec open', () => {
    const { security, schemes } = run(specOf({ list: undefined, anonymous: [{}] }));
    expect(security('list')).toEqual([]);
    expect(security('anonymous')).toEqual([]);
    expect(schemes).toBeUndefined();
  });

  it('opens a protected operation only on "none", even without authorizer', () => {
    const spec = specOf({ list: [{ auth: [] }] });
    expect(run(spec, { api: { authorizer: 'none' } }).security('list')).toEqual([]);
  });

  it('applies the settings of the operation over those of the API', () => {
    const spec = specOf({ list: [{ auth: [] }], open: [{ auth: [] }] });
    const { security } = run(spec, {
      api: { authorizer: 'iam' },
      operation: { 'pet/open': { authorizer: 'none' } },
    });
    expect(security('list')).toEqual([{ sigv4: [] }]);
    expect(security('open')).toEqual([]);
  });

  it('keeps the scopes of the spec for a named authorizer, and warns when it cannot', () => {
    const spec = specOf({ named: [{ auth: ['read:pets'] }], other: [{ oauth: ['read:pets'] }] });
    const { security, warnings } = run(spec, configured({ auth: jwt }, { authorizer: 'auth' }));
    expect(security('named')).toEqual([{ auth: ['read:pets'] }]);
    expect(security('other')).toEqual([{ auth: [] }]);
    expect(warnings).toEqual([expect.stringContaining('GET /pet/other drops "oauth" (read:pets)')]);
  });

  it('refuses a named authorizer that is not configured', () => {
    expect(() => run(specOf({ list: [] }), { api: { authorizer: 'auth' } })).toThrow('"auth" is not configured');
  });

  it.each(API_TYPES)('refuses a required scheme without authorizer on %s', (apiType) => {
    const spec = specOf({ list: [{ auth: [] }] });
    expect(() => run(spec, {}, apiType)).toThrow('GET /pet/list requires "auth"');
    expect(() => run(specOf({ list: undefined }, { security: [{ auth: [] }] }), {}, apiType)).toThrow('requires "auth"');
    expect(() => run(specOf({ list: [{}, { auth: [] }] }), {}, apiType)).toThrow('requires "auth"');
    expect(() => run(specOf({ list: [{ constructor: [] }] }), {}, apiType)).toThrow('requires "constructor"');
  });

  it.each(API_TYPES)('never drops one scheme of a requirement on %s', (apiType) => {
    const spec = specOf({ list: [{ auth: [], other: [] }] });
    expect(() => run(spec, configured({ auth: lambda }), apiType)).toThrow('"other"');
    expect(() => run(spec, configured({ auth: lambda, other: jwt }), apiType)).toThrow('single authorizer');
  });

  it('takes the first alternative with a configured authorizer and warns', () => {
    const spec = specOf({ list: [{}, { missing: [] }, { auth: [] }, { other: [] }] });
    const { security, warnings } = run(spec, configured({ auth: lambda, other: lambda }));
    expect(security('list')).toEqual([{ auth: [] }]);
    expect(warnings).toEqual([expect.stringContaining('GET /pet/list keeps "auth"')]);
  });

  it('refuses a malformed security', () => {
    const spec = specOf({ list: {} as OpenAPISecurityRequirement[] });
    expect(() => run(spec)).toThrow('"security" must be a list');
  });

  it.each(['$ref', 'x-amazon-apigateway-any-method'])('refuses a path item holding %s', (key) => {
    const spec = specOf({}, { security: [{ auth: [] }], paths: { '/pet': { [key]: {} } } });
    expect(() => run(spec)).toThrow(`"${key}" is not supported`);
  });

  it('does not let one operation open another that shares its object', () => {
    const shared: OpenAPIOperation = { security: [{ auth: [] }] };
    const spec = specOf({}, { paths: { '/pet/open': { get: shared }, '/pet/list': { get: shared } } });
    const context = fakeStepContext({
      spec,
      options: { apiType: 'rest' as const, environment: '' },
      config: { ...configured({ auth: lambda }), operation: { 'pet/open': { authorizer: 'none' } } },
      schema: {
        resources: {
          pet: {
            basePath: '/pet',
            operations: {
              open: { method: 'get', path: '/pet/open', operationId: 'open' },
              list: { method: 'get', path: '/pet/list', operationId: 'list' },
            },
          },
        },
        unmapped: [],
      },
    });
    const output = authorizers.transform(spec, context) as OpenAPIDocument;
    expect(output.paths!['/pet/open']!.get!.security).toEqual([]);
    expect(output.paths!['/pet/list']!.get!.security).toEqual([{ auth: [] }]);
  });
});

describe('rules weaker than the spec', () => {
  const nativeKey = { components: { securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'x-api-key' } } } };

  const runTwice = (spec: OpenAPIDocument, config: FakeConfig, apiType: GatewayType = 'rest') => {
    const first = run(spec, config, apiType);
    const second = run(first.output, config, apiType);
    expect(second.output).toEqual(first.output);
    return { ...first, secondWarnings: second.warnings };
  };

  it.each([['jwt', jwt, 'rest'], ['jwt', jwt, 'http'], ['cognito', cognito, 'rest']] as const)(
    'warns that a %s authorizer accepts any one of several scopes (%#)',
    (_type, authorizer, apiType) => {
      const spec = specOf({ list: [{ auth: ['read', 'write'] }], add: [{ auth: ['write', 'admin'] }] });
      const { security, warnings, secondWarnings } = runTwice(spec, configured({ auth: authorizer }), apiType);
      expect(security('list')).toEqual([{ auth: ['read', 'write'] }]);
      expect(warnings).toEqual([
        expect.stringMatching(/any one of the scopes.*2 locations: GET \/pet\/list \(read, write\), GET \/pet\/add/),
      ]);
      expect(secondWarnings).toEqual(warnings);
    },
  );

  it.each(API_TYPES)('warns that a Lambda authorizer does not check scopes on %s', (apiType) => {
    const spec = specOf({ list: [{ auth: ['read'] }] });
    for (const config of [configured({ auth: lambda }), configured({ auth: lambda }, { authorizer: 'auth' })]) {
      const { security, warnings, secondWarnings } = runTwice(spec, config, apiType);
      expect(security('list')).toEqual([{ auth: [] }]);
      expect(warnings).toEqual([expect.stringMatching(/does not check scopes.*GET \/pet\/list \(read\)/)]);
      expect(secondWarnings).toEqual([]);
    }
  });

  it.each(API_TYPES)('warns that IAM does not check scopes on %s', (apiType) => {
    const spec = specOf({ list: [{ auth: ['read'] }] });
    const { security, warnings, secondWarnings } = runTwice(spec, { api: { authorizer: 'iam' } }, apiType);
    expect(security('list')).toEqual([{ sigv4: [] }]);
    expect(warnings).toEqual([
      expect.stringMatching(/does not check scopes.*GET \/pet\/list \(read\)/),
      expect.stringContaining('GET /pet/list drops "auth" (read)'),
    ]);
    expect(secondWarnings).toEqual([]);
  });

  it.each(API_TYPES)('warns for what a setting drops from a requirement on %s', (apiType) => {
    const spec = specOf({ list: [{ auth: [], oauth: ['admin'] }] });
    const { security, warnings, secondWarnings } = runTwice(spec, configured({ auth: jwt }, { authorizer: 'auth' }), apiType);
    expect(security('list')).toEqual([{ auth: [] }]);
    expect(warnings).toEqual([expect.stringContaining('GET /pet/list drops "oauth" (admin)')]);
    expect(secondWarnings).toEqual([]);
  });

  it.each(['auth', 'iam'])('keeps the native API key required with the setting "%s"', (setting) => {
    const name = setting === 'iam' ? 'sigv4' : setting;
    const spec = specOf({ list: [{ [name]: [], key: [] }], other: [{ oauth: [], key: [] }] }, nativeKey);
    const { security, warnings, secondWarnings } = runTwice(spec, configured({ auth: lambda }, { authorizer: setting }));
    expect(security('list')).toEqual([{ [name]: [], key: [] }]);
    expect(security('other')).toEqual([{ [name]: [], key: [] }]);
    expect(warnings).toEqual([expect.stringContaining('1 location: GET /pet/other drops "oauth"')]);
    expect(secondWarnings).toEqual([]);
  });

  it('warns for an API key required by some alternatives only, unless apiKeyRequired restores it', () => {
    const spec = specOf({ list: [{ oauth: [], key: [] }, { other: [] }] }, nativeKey);
    const dropped = runTwice(spec, configured({ auth: lambda }, { authorizer: 'auth' }));
    expect(dropped.security('list')).toEqual([{ auth: [] }]);
    expect(dropped.warnings).toEqual([expect.stringContaining('drops "oauth", "key", "other"')]);
    const restored = runTwice(spec, configured({ auth: lambda }, { authorizer: 'auth', apiKeyRequired: true }));
    expect(restored.security('list')).toEqual([{ auth: [], api_key: [] }]);
    expect(restored.warnings).toEqual([expect.stringContaining('drops "oauth", "other"')]);
  });

  it('warns for a native API key dropped on HTTP', () => {
    const spec = specOf({ list: [{ auth: [], key: [] }] }, nativeKey);
    const { security, warnings } = runTwice(spec, configured({ auth: lambda }, { authorizer: 'auth' }), 'http');
    expect(security('list')).toEqual([{ auth: [] }]);
    expect(warnings).toEqual([expect.stringContaining('drops "key"')]);
  });

  it('stays silent on "none"', () => {
    const spec = specOf({ list: [{ auth: ['read', 'write'], key: [] }] }, nativeKey);
    expect(runTwice(spec, { api: { authorizer: 'none' } }).warnings).toEqual([]);
  });
});

describe('identity sources', () => {
  it.each([
    ['rest', '$request.header.X'],
    ['rest', '$context.identity.sourceIp'],
    ['rest', '$stageVariables.stage'],
    ['http', 'method.request.header.X'],
    ['http', 'context.identity.sourceIp'],
    ['http', 'stageVariables.stage'],
  ] as const)('refuses on %s the source %s', (apiType, source) => {
    const config = configured({ auth: { type: 'lambda', functionName: 'pet-authorizer', identitySource: [source] } });
    expect(() => run(specOf({ list: [{ auth: [] }] }), config, apiType)).toThrow(`Authorizer "auth": identity source "${source}"`);
  });
});

describe('API keys', () => {
  const apiKey = { type: 'apiKey', in: 'header', name: 'X-API-Key' };
  const spec = specOf({ list: [{ key: [] }] }, { components: { securitySchemes: { key: apiKey } } });

  it('keeps a native x-api-key scheme on REST and refuses it on HTTP', () => {
    const { security, schemes } = run(spec);
    expect(security('list')).toEqual([{ key: [] }]);
    expect(schemes!.key).toEqual(apiKey);
    expect(() => run(spec, {}, 'http')).toThrow('requires "key"');
  });

  it('does not add a second API key to a native one', () => {
    expect(run(spec, { api: { apiKeyRequired: true } }).security('list')).toEqual([{ key: [] }]);
  });

  it('prefers a configured authorizer to a native API key', () => {
    const both = specOf({ list: [{ key: [] }, { auth: [] }] }, { components: spec.components });
    expect(run(both, configured({ auth: lambda })).security('list')).toEqual([{ auth: [] }]);
  });

  it('refuses another API key header without authorizer', () => {
    const other = specOf(
      { list: [{ key: [] }] },
      { components: { securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'api_key' } } } },
    );
    expect(() => run(other)).toThrow('requires "key"');
  });

  it('adds api_key to the requirement of the authorizer', () => {
    const { security, schemes } = run(
      specOf({ list: [{ auth: [] }], open: [] }),
      configured({ auth: lambda }, { apiKeyRequired: true }),
    );
    expect(security('list')).toEqual([{ auth: [], api_key: [] }]);
    expect(security('open')).toEqual([{ api_key: [] }]);
    expect(schemes!.api_key).toEqual({ type: 'apiKey', name: 'x-api-key', in: 'header' });
  });

  it('refuses apiKeyRequired on HTTP', () => {
    expect(() => run(specOf({ list: [] }), { api: { apiKeyRequired: true } }, 'http')).toThrow('REST APIs only');
  });

  it('refuses an authorizer named api_key alongside the API key', () => {
    const config = configured({ api_key: lambda }, { apiKeyRequired: true });
    expect(() => run(specOf({ list: [{ api_key: [] }] }), config)).toThrow('named "api_key"');
  });
});

describe('environment and names', () => {
  it('takes the authorizers and the stage of the environment', () => {
    const config: FakeConfig = {
      api: { authorizers: { auth: jwt } },
      environment: {
        prod: { stage: 'prod', authorizers: { auth: { type: 'lambda', functionName: 'auth-{stage}' } } },
      },
    };
    const { schemes } = run(specOf({ list: [{ auth: [] }] }), config, 'rest', 'prod');
    expect(schemes!.auth!['x-amazon-apigateway-authorizer']).toMatchObject({
      type: 'request',
      authorizerUri: expect.stringContaining(':function:auth-prod/invocations'),
    });
  });

  it('refuses an operation token in an authorizer function name', () => {
    const config = configured({ auth: { type: 'lambda', functionName: 'auth-{operationId}' } });
    expect(() => run(specOf({ list: [{ auth: [] }] }), config)).toThrow('{operationId}');
  });

  it('refuses a configured sigv4 authorizer alongside IAM', () => {
    const config: FakeConfig = {
      ...configured({ sigv4: lambda }),
      operation: { 'pet/signed': { authorizer: 'iam' } },
    };
    const spec = specOf({ list: [{ sigv4: [] }], signed: [] });
    expect(() => run(spec, config)).toThrow('named "sigv4"');
  });

  it('replaces the spec scheme of the same name', () => {
    const spec = specOf(
      { list: [{ auth: [] }] },
      { components: { securitySchemes: { auth: { type: 'http', scheme: 'bearer' } } } },
    );
    expect(run(spec, configured({ auth: lambda })).schemes!.auth).toMatchObject({ type: 'apiKey' });
  });
});

describe('Petstore', () => {
  it.each(['petstore-30', 'petstore-31'] as const)('refuses %s without authorizers', (name) => {
    const spec = loadFixture(name);
    const context = fakeStepContext({ spec, options: { apiType: 'rest' as const, environment: '' } });
    expect(() => authorizers.transform(spec, context)).toThrow('without a configured authorizer');
  });
});
