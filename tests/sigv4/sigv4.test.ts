import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MiddlewareTarget, PluginBeforeRequestContext } from '@apicrafthq/plugin-sdk';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sigv4, type SigV4Options } from '../../src/sigv4';
import { fakePluginConfig, recordingLogger, type FakeConfig } from '../support/fakeContext';
import { verifySignature, type ReceivedRequest } from './verifySignature';

const ACCESS_KEY_ID = 'AKIDEXAMPLE';
const SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
const SESSION_TOKEN = 'exampleSessionToken/+=';
const CREDENTIALS = { AWS_ACCESS_KEY_ID: ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY };

type Request = PluginBeforeRequestContext['request'];

interface SignInput {
  request?: Partial<Request>;
  options?: Partial<SigV4Options>;
  variables?: Record<string, string>;
  target?: Partial<MiddlewareTarget>;
  config?: FakeConfig;
  /** What the app would send for the body. */
  wireBody?: string;
  /** Members an older API Craft does not give. */
  without?: ('target' | 'maskHeader' | 'bodyBytes')[];
}

const sign = async (input: SignInput = {}) => {
  const request: Request = {
    method: 'GET',
    url: 'https://example.amazonaws.com/',
    headers: {},
    query: {},
    ...input.request,
  };
  const logger = recordingLogger();
  const variables: Record<string, string> = input.variables ?? CREDENTIALS;
  const maskedHeaders: string[] = [];
  const context: PluginBeforeRequestContext<SigV4Options> = {
    request,
    options: { region: 'us-east-1', service: 'execute-api', ...input.options },
    var: ((name: string) => variables[name]) as PluginBeforeRequestContext['var'],
    logger,
    pluginConfig: fakePluginConfig(input.config),
    target: { api: 'petstore', ...input.target },
    maskHeader: (name) => {
      maskedHeaders.push(name);
    },
    bodyBytes: () => (request.body ? Buffer.from(input.wireBody ?? '') : undefined),
    cache: undefined as never,
    http: undefined as never,
    cookies: undefined as never,
  };
  for (const member of input.without ?? []) delete (context as unknown as Record<string, unknown>)[member];
  await sigv4.before!(context);
  return { request, logger, maskedHeaders };
};

const scopeOf = (request: Request): string => /Credential=[^/]+\/\d{8}\/([^,]+),/.exec(request.headers.authorization)![1];

const asReceived = (request: Request, body = ''): ReceivedRequest => {
  const url = new URL(request.url);
  return {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers: { host: url.host, ...request.headers },
    body: Buffer.from(body),
  };
};

let server: Server;
let origin: string;
let received: ReceivedRequest | undefined;

beforeAll(async () => {
  server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      received = {
        method: incoming.method!,
        url: incoming.url!,
        headers: incoming.headers as Record<string, string>,
        body: Buffer.concat(chunks),
      };
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** `wireBody` is written out by each case: it stands for the bytes the app gives and sends. */
const signAndSend = async (input: SignInput & { path: string; contentType?: string }) => {
  const signed = await sign({ ...input, request: { ...input.request, url: `${origin}${input.path}` } });
  const { request } = signed;
  expect(request.query).toEqual({});
  await fetch(request.url, {
    method: request.method,
    headers: { ...request.headers, ...(input.contentType ? { 'content-type': input.contentType } : {}) },
    body: input.wireBody,
  });
  return { ...signed, received: received! };
};

const EXPECTED_VANILLA = 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, '
  + 'SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31';

describe('AWS get-vanilla vector', () => {
  it('is reproduced by the middleware and accepted by the verifier', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2015-08-30T12:36:00Z') });
    const { request } = await sign({ options: { service: 'service' } });

    expect(request.headers).toEqual({ 'x-amz-date': '20150830T123600Z', authorization: EXPECTED_VANILLA });
    expect(verifySignature(asReceived(request), SECRET_ACCESS_KEY)).toBe(true);
  });
});

describe('the independent verifier', () => {
  it('refuses anything altered after signing', async () => {
    const { request } = await sign({ request: { method: 'POST', url: 'https://example.amazonaws.com/pets?a=1' } });
    const genuine = asReceived(request);

    expect(verifySignature(genuine, SECRET_ACCESS_KEY)).toBe(true);
    expect(verifySignature(genuine, 'another')).toBe(false);
    expect(verifySignature({ ...genuine, method: 'PUT' }, SECRET_ACCESS_KEY)).toBe(false);
    expect(verifySignature({ ...genuine, url: '/pets?a=2' }, SECRET_ACCESS_KEY)).toBe(false);
    expect(verifySignature({ ...genuine, url: '/cats?a=1' }, SECRET_ACCESS_KEY)).toBe(false);
    expect(verifySignature({ ...genuine, body: Buffer.from('x') }, SECRET_ACCESS_KEY)).toBe(false);
    const unsigned = { ...genuine, headers: { ...genuine.headers, 'x-amz-extra': '1' } };
    expect(verifySignature(unsigned, SECRET_ACCESS_KEY)).toBe(false);
  });
});

describe('query and path', () => {
  const queries: [string, Record<string, string>][] = [
    ['space', { name: 'a b' }],
    ['asterisk', { name: '*' }],
    ['tilde', { name: '~' }],
    ['plus', { name: 'a+b' }],
    ['accented letter', { name: 'é' }],
    ['slash', { name: 'a/b' }],
    ['reserved characters', { "na me!'()": '=&#?' }],
    ['names found on every object', { constructor: 'a', toString: 'b' }],
    ['empty value', { name: '' }],
  ];

  it.each(queries)('signs a query with a %s', async (_label, query) => {
    const { received } = await signAndSend({ path: '/pets', request: { query } });

    expect(received.url).not.toContain('+');
    expect(Object.fromEntries(new URL(received.url, origin).searchParams)).toEqual(query);
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });

  it('keeps repeated keys, from the URL and from the query', async () => {
    const { received } = await signAndSend({ path: '/pets?tag=b&tag=a%20c&limit=1', request: { query: { tag: 'd' } } });

    expect(new URL(received.url, origin).searchParams.getAll('tag')).toEqual(['b', 'a c', 'd']);
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });

  it.each(['/pets/a b', '/pets/a%2Fb', '/pets/é/*', "/pets/(1)!'", '/pets//1/'])('signs the path %s', async (path) => {
    const { received } = await signAndSend({ path });

    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });
});

describe('bodies and headers', () => {
  const bodies: [string, Request['body'], string | undefined, string | undefined][] = [
    ['JSON', { contentType: 'application/json', data: { name: 'Rex é', age: 3 } }, '{"name":"Rex é","age":3}', 'application/json'],
    ['form', { contentType: 'application/x-www-form-urlencoded', data: { name: 'a b+c', tag: 'é' } }, 'name=a+b%2Bc&tag=%C3%A9', 'application/x-www-form-urlencoded'],
    ['text', { contentType: 'text/plain', data: 'hello\nworld é' }, 'hello\nworld é', 'text/plain'],
    ['empty text', { contentType: 'text/plain', data: '' }, '', 'text/plain'],
    ['absent', undefined, undefined, undefined],
  ];

  it.each(bodies)('signs a %s body without changing it', async (_label, body, wireBody, contentType) => {
    const { request, received } = await signAndSend({
      path: '/pets',
      request: { method: 'post', body },
      wireBody,
      contentType,
    });

    expect(request.body).toEqual(body);
    expect(received.body.toString()).toBe(wireBody ?? '');
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });

  it('signs the bytes the app gives, not its own serialization of the body', async () => {
    const wireBody = '{ "name": "Rex" }';
    const { received } = await signAndSend({
      path: '/pets',
      request: { method: 'POST', body: { contentType: 'application/json', data: { name: 'Rex' } } },
      wireBody,
      contentType: 'application/json',
    });

    expect(received.body.toString()).toBe(wireBody);
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });

  it('refuses a multipart body before touching the request', async () => {
    const headers = { Authorization: 'Bearer example' };
    const body = { contentType: 'multipart/form-data', data: [] };

    await expect(sign({ request: { method: 'POST', headers, body } })).rejects.toThrow(
      'A multipart body cannot be signed',
    );
    expect(headers).toEqual({ Authorization: 'Bearer example' });
  });

  it.each(['s3', 'S3', ' s3 '])('refuses to sign for the service "%s" before touching the request', async (service) => {
    const headers = { Authorization: 'Bearer example' };

    await expect(sign({ request: { headers }, options: { service } })).rejects.toThrow(
      'The sigv4 middleware does not sign S3 requests',
    );
    expect(headers).toEqual({ Authorization: 'Bearer example' });
  });

  it('ignores spaces around the options', async () => {
    const { request } = await sign({ options: { region: ' eu-west-1 ', service: ' execute-api ' } });

    expect(scopeOf(request)).toBe('eu-west-1/execute-api/aws4_request');
  });

  it('signs host and x-amz headers only', async () => {
    const { received, request } = await signAndSend({
      path: '/pets',
      request: { headers: { 'X-Amz-Meta-Name': '  a   b ', 'X-Request-Id': '42' } },
    });

    expect(request.headers['X-Request-Id']).toBe('42');
    expect(received.headers.authorization).toContain('SignedHeaders=host;x-amz-date;x-amz-meta-name,');
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });

  it('signs a host header set on the request', async () => {
    const { request } = await sign({ request: { headers: { Host: 'api.example.com' } } });

    expect(verifySignature(asReceived(request), SECRET_ACCESS_KEY)).toBe(true);
  });

  it('replaces an Authorization header with a warning', async () => {
    const { received, logger } = await signAndSend({
      path: '/pets',
      request: { headers: { AUTHORIZATION: 'Bearer example' } },
    });

    expect(received.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(logger.entries).toEqual([
      { level: 'warn', message: 'The Authorization header was replaced by the SigV4 signature', args: [] },
    ]);
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });

  it('signs and sends the session token, without logging anything', async () => {
    const { received, logger } = await signAndSend({
      path: '/pets',
      variables: { ...CREDENTIALS, AWS_SESSION_TOKEN: SESSION_TOKEN },
    });

    expect(received.headers['x-amz-security-token']).toBe(SESSION_TOKEN);
    expect(received.headers.authorization).toContain('x-amz-security-token');
    expect(logger.entries).toEqual([]);
    expect(verifySignature(received, SECRET_ACCESS_KEY)).toBe(true);
  });
});

describe('region', () => {
  const host = 'https://abc123.execute-api.eu-west-3.amazonaws.com/prod';
  const variables = { ...CREDENTIALS, AWS_REGION: 'ap-south-1' };

  it('takes the option first', async () => {
    const { request } = await sign({ request: { url: host }, options: { region: 'us-west-2' }, variables });

    expect(scopeOf(request)).toBe('us-west-2/execute-api/aws4_request');
  });

  it.each([
    [host, 'eu-west-3'],
    ['https://abc123.execute-api.cn-north-1.amazonaws.com.cn/prod', 'cn-north-1'],
    ['https://api.example.com/prod', 'ap-south-1'],
  ])('reads %s as %s', async (url, region) => {
    const { request } = await sign({ request: { url }, options: { region: '' }, variables });

    expect(scopeOf(request)).toBe(`${region}/execute-api/aws4_request`);
    expect(verifySignature(asReceived(request), SECRET_ACCESS_KEY)).toBe(true);
  });

  it('names the three ways to give one when there is none', async () => {
    await expect(sign({ options: { region: undefined } })).rejects.toThrow(
      /region option.*execute-api\.<region>.*AWS_REGION/,
    );
  });
});

describe('region setting of the environment', () => {
  const config: FakeConfig = {
    environment: { prod: { region: 'eu-central-1' }, blank: { region: '' }, placeholder: { region: '${AWS::Region}' } },
  };
  const variables = { ...CREDENTIALS, AWS_REGION: 'ap-south-1' };
  const custom = 'https://api.example.com/prod';

  const signRegion = async (input: SignInput) => {
    const { request } = await sign({ config, variables, ...input, options: { region: '', ...input.options } });
    return scopeOf(request).split('/')[0];
  };

  it('wins over AWS_REGION', async () => {
    expect(await signRegion({ request: { url: custom }, target: { environment: 'prod' } })).toBe('eu-central-1');
  });

  it('comes after the option and the host name', async () => {
    const url = 'https://abc123.execute-api.eu-west-3.amazonaws.com/prod';
    const target = { environment: 'prod' };

    expect(await signRegion({ request: { url }, target })).toBe('eu-west-3');
    expect(await signRegion({ request: { url: custom }, target, options: { region: 'us-west-2' } })).toBe('us-west-2');
  });

  it.each([undefined, 'blank', 'unconfigured', 'placeholder'])('is skipped for the environment %s', async (environment) => {
    expect(await signRegion({ request: { url: custom }, target: { environment } })).toBe('ap-south-1');
  });
});

describe('masking', () => {
  it('masks the signature and the session token', async () => {
    const { maskedHeaders, logger } = await sign();

    expect(maskedHeaders).toEqual(['authorization', 'x-amz-security-token']);
    expect(logger.entries).toEqual([]);
  });
});

describe('on API Craft 0.4.0-beta.0', () => {
  it.each([undefined, { contentType: 'text/plain', data: 'hello' }])(
    'refuses to sign, before touching the request (body %o)',
    async (body) => {
      const headers = { Authorization: 'Bearer example' };
      const request = { method: 'POST', headers, body };

      await expect(sign({ request, without: ['target', 'maskHeader', 'bodyBytes'] })).rejects.toThrow(
        'needs API Craft 0.4.0-beta.5 (desktop 0.5.0-beta.5) or later',
      );
      expect(headers).toEqual({ Authorization: 'Bearer example' });
    },
  );
});

describe('credentials', () => {
  const partial: [Record<string, string>, string][] = [
    [{ AWS_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY }, 'Set AWS_ACCESS_KEY_ID in this environment'],
    [{ AWS_ACCESS_KEY_ID: ACCESS_KEY_ID }, 'Set AWS_SECRET_ACCESS_KEY in this environment'],
    [{ ...CREDENTIALS, AWS_SECRET_ACCESS_KEY: '' }, 'Set AWS_SECRET_ACCESS_KEY in this environment'],
    [{}, 'Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in this environment'],
  ];

  it.each(partial)('names what is missing from %o', async (variables, message) => {
    const target = { environment: 'prod' };

    await expect(sign({ variables, target })).rejects.toThrow(`${message} (as a secret) to sign requests`);
  });

  it('asks to select an environment when none is', async () => {
    await expect(sign({ variables: {} })).rejects.toThrow(
      'Select an environment that holds AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (as a secret) to sign requests',
    );
  });

  it('never reads the process environment', async () => {
    vi.stubEnv('AWS_ACCESS_KEY_ID', ACCESS_KEY_ID);
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', SECRET_ACCESS_KEY);
    vi.stubEnv('AWS_SESSION_TOKEN', SESSION_TOKEN);
    vi.stubEnv('AWS_REGION', 'eu-west-1');

    await expect(sign({ variables: {} })).rejects.toThrow('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY');
    await expect(sign({ options: { region: '' } })).rejects.toThrow('No signing region');
    const { request } = await sign();
    expect(request.headers['x-amz-security-token']).toBeUndefined();
  });
});
