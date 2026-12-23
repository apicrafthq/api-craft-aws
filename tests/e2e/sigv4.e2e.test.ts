import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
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
  const received: ReceivedRequest[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received.push({
          method: request.method!,
          url: request.url!,
          headers: request.headers as Record<string, string>,
          body: Buffer.concat(chunks),
        });
        response.setHeader('content-type', 'application/json');
        response.end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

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
    });

    mkdirSync(join(sandbox.directory, `apis/${API}/requests`), { recursive: true });
    writeProjectJson(sandbox, `apis/${API}/requests/add-pet.json`, {
      version: 1,
      name: 'add-pet',
      operation: { method: 'POST', url: '/pet/a b?z=1' },
      params: { query: { q: { value: 'x y*~+é/', enabled: true } } },
      body: { contentType: 'application/json', data: { name: 'Rex' } },
    });
    writeProjectJson(sandbox, `apis/${API}/requests/add-form.json`, {
      version: 1,
      name: 'add-form',
      operation: { method: 'POST', url: '/pet' },
      body: { contentType: 'application/x-www-form-urlencoded', data: { name: 'Rex the dog', tag: 'a&b' } },
    });
  });

  afterAll(async () => {
    server?.close();
    sandbox?.dispose();
  });

  beforeEach(() => {
    received.length = 0;
  });

  const run = (request: string, environment: Record<string, string>) =>
    sandbox.run(['req', 'run', request, '--api', API, '--env', ENVIRONMENT], environment);

  it('signs the request the server receives, in place of the bearer token', async () => {
    const result = await run('add-pet', { ...variables, ...credentials });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(received).toHaveLength(1);
    expect(received[0].url).toContain('/v1/pet/a%20b?z=1&q=x%20y');
    expect(received[0].headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-3\/execute-api\/aws4_request/,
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
