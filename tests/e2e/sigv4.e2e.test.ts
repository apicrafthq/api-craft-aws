import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCraftrSandbox, type CraftrSandbox } from '../support/craftr';
import { loadFixture } from '../support/fakeContext';
import { verifySignature, type ReceivedRequest } from '../sigv4/verifySignature';
import { API, craftr, createPetstoreProject, readProjectJson, writeProjectJson } from './petstoreProject';

const SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';
const ENVIRONMENT = 'petstore-example-com';

const credentials = {
  API_CRAFT_VAR_AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE',
  API_CRAFT_VAR_AWS_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY,
};

// The imported definition gives the API a bearer auth and an API key, which a run needs a value for.
const variables = {
  API_CRAFT_VAR_ACCESSTOKEN: 'example-token',
  API_CRAFT_VAR_APIKEY: 'example-key',
  API_CRAFT_VAR_AWS_REGION: 'eu-west-3',
};

describe('sigv4 middleware through craftr', () => {
  let sandbox: CraftrSandbox;
  let server: Server;
  let otherServer: Server;
  const received: ReceivedRequest[] = [];
  const receivedElsewhere: ReceivedRequest[] = [];
  let answers: { status: number; location?: string }[] = [];

  const listen = async (log: ReceivedRequest[]): Promise<Server> => {
    const listening = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        log.push({
          method: request.method!,
          url: request.url!,
          headers: request.headers as Record<string, string>,
          body: Buffer.concat(chunks),
        });
        const { status, location } = (log === received ? answers.shift() : undefined) ?? { status: 200 };
        response.writeHead(status, { 'content-type': 'application/json', ...(location ? { location } : {}) });
        response.end('{}');
      });
    });
    await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
    return listening;
  };

  beforeAll(async () => {
    server = await listen(received);
    otherServer = await listen(receivedElsewhere);

    sandbox = createCraftrSandbox();
    await createPetstoreProject(sandbox, loadFixture('petstore-30'));
    await craftr(sandbox, ['plugin', 'preset', 'apply', 'aws:iam-auth', '--api', API]);

    const schemaPath = `apis/${API}/environments/schema.json`;
    const schema = readProjectJson(sandbox, schemaPath);
    for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN']) {
      schema.variables[name] = { type: 'string', required: false, secret: true };
    }
    schema.variables.AWS_REGION = { type: 'string', required: false };
    writeProjectJson(sandbox, schemaPath, schema);

    const environmentPath = `apis/${API}/environments/${ENVIRONMENT}.json`;
    const { port } = server.address() as AddressInfo;
    writeProjectJson(sandbox, environmentPath, {
      ...readProjectJson(sandbox, environmentPath),
      baseUrl: `http://127.0.0.1:${port}/v1`,
      plugins: { aws: { region: 'eu-central-1' } },
    });

    mkdirSync(join(sandbox.directory, `apis/${API}/requests`), { recursive: true });
    writeProjectJson(sandbox, `apis/${API}/requests/add-pet.json`, {
      version: 1,
      name: 'add-pet',
      operation: { method: 'POST', url: '/pet/a b?z=1' },
      params: { query: { q: { value: 'x y*~+é/', enabled: true } } },
      body: { contentType: 'application/json', data: { name: 'Rex' } },
    });
    writeProjectJson(sandbox, `apis/${API}/requests/get-pet.json`, {
      version: 1,
      name: 'get-pet',
      operation: { method: 'GET', url: '/pet' },
    });
    writeProjectJson(sandbox, `apis/${API}/requests/add-form.json`, {
      version: 1,
      name: 'add-form',
      operation: { method: 'POST', url: '/pet' },
      body: { contentType: 'application/x-www-form-urlencoded', data: { name: 'Rex the dog', tag: 'a&b' } },
    });
    const { port: otherPort } = otherServer.address() as AddressInfo;
    const otherHostRequest = {
      version: 1,
      name: 'other-host',
      operation: { method: 'GET', url: `http://localhost:${otherPort}/other-host` },
    };
    writeProjectJson(sandbox, `apis/${API}/requests/other-host.json`, {
      ...otherHostRequest,
      params: { header: { Authorization: { value: 'Bearer own-token', enabled: true } } },
    });
    writeProjectJson(sandbox, `apis/${API}/requests/other-host-signed.json`, {
      ...otherHostRequest,
      name: 'other-host-signed',
      middlewares: { before: [{ plugin: 'aws', exportName: 'sigv4', options: { service: 'execute-api' } }] },
    });
  });

  afterAll(async () => {
    server?.close();
    otherServer?.close();
    sandbox?.dispose();
  });

  beforeEach(() => {
    received.length = 0;
    receivedElsewhere.length = 0;
    answers = [];
  });

  const run = (request: string, environment: Record<string, string>, flags: string[] = []) =>
    sandbox.run(['req', 'run', request, '--api', API, '--env', ENVIRONMENT, ...flags], environment);

  const readResponseHistory = (): string => {
    const directory = join(sandbox.directory, '.api-craft/cache');
    return readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
      .join('\n');
  };

  it('signs the request the server receives, in place of the bearer token', async () => {
    const result = await run('add-pet', { ...variables, ...credentials });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(received).toHaveLength(1);
    expect(received[0].url).toContain('/v1/pet/a%20b?z=1&q=x%20y');
    expect(received[0].headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-central-1\/execute-api\/aws4_request/,
    );
    expect(verifySignature(received[0], SECRET_ACCESS_KEY)).toBe(true);
    expect(verifySignature(received[0], 'another-secret')).toBe(false);
  });

  it('signs a form body and a session token', async () => {
    const result = await run('add-form', {
      ...variables,
      ...credentials,
      API_CRAFT_VAR_AWS_SESSION_TOKEN: 'example-session-token',
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(received[0].headers['x-amz-security-token']).toBe('example-session-token');
    expect(received[0].body.toString()).toBe('name=Rex+the+dog&tag=a%26b');
    expect(verifySignature(received[0], SECRET_ACCESS_KEY)).toBe(true);
  });

  it('keeps the signature and the session token out of the output and the history', async () => {
    const result = await run(
      'add-pet',
      { ...variables, ...credentials, API_CRAFT_VAR_AWS_SESSION_TOKEN: 'example-session-token' },
      ['--full', '-vv'],
    );

    expect(result.exitCode, result.stderr).toBe(0);
    expect(verifySignature(received[0], SECRET_ACCESS_KEY)).toBe(true);
    for (const shown of [result.stdout, result.stderr, readResponseHistory()]) {
      expect(shown).toContain('<MASKED>');
      expect(shown).not.toContain('Signature=');
      expect(shown).not.toContain('example-session-token');
    }
  });

  it('sends a valid signature on every retry', async () => {
    answers = [{ status: 503 }, { status: 503 }];

    const result = await run('get-pet', { ...variables, ...credentials }, ['--retries', '2']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(received).toHaveLength(3);
    for (const attempt of received) expect(verifySignature(attempt, SECRET_ACCESS_KEY)).toBe(true);
  });

  it.each([301, 302, 303, 307, 308])('sends no signature to the other host of a %i redirect', async (status) => {
    const { port } = otherServer.address() as AddressInfo;
    answers = [{ status, location: `http://localhost:${port}/elsewhere` }];

    const result = await run('add-pet', {
      ...variables,
      ...credentials,
      API_CRAFT_VAR_AWS_SESSION_TOKEN: 'example-session-token',
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(verifySignature(received[0], SECRET_ACCESS_KEY)).toBe(true);
    expect(receivedElsewhere).toHaveLength(1);
    expect(receivedElsewhere[0].headers).not.toHaveProperty('authorization');
    expect(receivedElsewhere[0].headers).not.toHaveProperty('x-amz-security-token');
  });

  it('sends neither the signature nor the session token of an inherited sigv4 to another host', async () => {
    const result = await run('other-host', {
      ...variables,
      ...credentials,
      API_CRAFT_VAR_AWS_SESSION_TOKEN: 'example-session-token',
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(received).toEqual([]);
    expect(receivedElsewhere).toHaveLength(1);
    expect(receivedElsewhere[0].headers.authorization).toBe('Bearer own-token');
    expect(receivedElsewhere[0].headers).not.toHaveProperty('x-amz-security-token');
  });

  it('signs for another host when the request cites sigv4 itself', async () => {
    const result = await run('other-host-signed', { ...variables, ...credentials });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(receivedElsewhere).toHaveLength(1);
    expect(verifySignature(receivedElsewhere[0], SECRET_ACCESS_KEY)).toBe(true);
  });

  it('reads credentials from the lines of the secrets file named after the variables', async () => {
    const secretsPath = join(sandbox.directory, `apis/${API}/environments/${ENVIRONMENT}.secrets.env`);
    writeFileSync(secretsPath, `AWS_ACCESS_KEY_ID=AKIDEXAMPLE\nAWS_SECRET_ACCESS_KEY=${SECRET_ACCESS_KEY}\n`);
    try {
      const result = await run('add-pet', variables);

      expect(result.exitCode, result.stderr).toBe(0);
      expect(verifySignature(received[0], SECRET_ACCESS_KEY)).toBe(true);
    } finally {
      rmSync(secretsPath);
    }
  });

  it('names a missing variable and sends nothing', async () => {
    const result = await run('add-pet', {
      ...variables,
      API_CRAFT_VAR_AWS_ACCESS_KEY_ID: credentials.API_CRAFT_VAR_AWS_ACCESS_KEY_ID,
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Set AWS_SECRET_ACCESS_KEY in this environment');
    expect(received).toEqual([]);
  });
});
