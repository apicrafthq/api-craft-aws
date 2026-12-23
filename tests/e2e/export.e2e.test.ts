import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCraftrSandbox, type CraftrSandbox } from '../support/craftr';
import { loadFixture } from '../support/fakeContext';
import { API, craftr, createPetstoreProject, readProjectJson, writeProjectJson } from './petstoreProject';

const licenseFile = process.env.API_CRAFT_LICENSE_FILE;
const isSkipped = licenseFile === undefined;

if (isSkipped && process.env.GITHUB_ACTIONS === 'true') {
  process.stdout.write('::notice::Export end-to-end tests skipped: no test licence is available\n');
}

const ENVIRONMENT = 'petstore-example-com';
const PRESETS = [
  { profile: 'rest-api', apiType: 'rest' },
  { profile: 'http-api', apiType: 'http' },
] as const;

const apiConfig = {
  integration: 'lambda',
  functionName: 'petstore-{operationId}',
  authorizers: {
    petstore_auth: { type: 'jwt', issuer: 'https://auth.example.com', audience: ['petstore'] },
    api_key: { type: 'lambda', functionName: 'petstore-authorizer' },
  },
};

// What each operation of the fixtures must require once exported, given the settings of these tests.
const expectedSecurity: Record<string, Record<string, string[]>[]> = {
  'post /pet': [{ petstore_auth: ['write:pets'] }],
  'get /pet/findByStatus': [{ petstore_auth: ['read:pets'] }],
  'get /pet/{petId}': [{ api_key: [] }],
  'delete /pet/{petId}': [{ sigv4: [] }],
  'get /store/inventory': [],
  'get /user/{username}': [{ petstore_auth: ['read:pets'] }],
};

const installLicense = async (sandbox: CraftrSandbox): Promise<void> => {
  const result = await sandbox.run(['license', 'install', '--file', resolve(licenseFile!)]);
  let installed = false;
  try {
    installed = JSON.parse(result.stdout).ok === true;
  } catch {
    // Neither the output nor the parse error may be shown: they can quote the licence.
  }
  if (result.exitCode !== 0 || !installed) {
    throw new Error(`craftr license install did not accept API_CRAFT_LICENSE_FILE (exit code ${result.exitCode})`);
  }
};

const createExportProject = async (sandbox: CraftrSandbox, definition: unknown): Promise<void> => {
  await installLicense(sandbox);
  await createPetstoreProject(sandbox, definition);
  for (const { profile } of PRESETS) await craftr(sandbox, ['plugin', 'preset', 'apply', `aws:${profile}`]);

  const apiPath = `apis/${API}/api.json`;
  writeProjectJson(sandbox, apiPath, { ...readProjectJson(sandbox, apiPath), plugins: { aws: apiConfig } });
};

const runExport = async (sandbox: CraftrSandbox, profile: string, parameters: string[] = []) => {
  const result = await sandbox.run(['export', 'run', profile, ...parameters.flatMap((value) => ['--param', value])]);
  expect(result.stdout, result.stderr).not.toBe('');
  const [entry] = JSON.parse(result.stdout);
  return { exitCode: result.exitCode, entry };
};

const validateExport = async (sandbox: CraftrSandbox, profile: string) => {
  const result = await sandbox.run(['export', 'validate', profile]);
  expect(result.stdout, result.stderr).not.toBe('');
  return { exitCode: result.exitCode, ...JSON.parse(result.stdout) };
};

const functionUri = (apiType: 'rest' | 'http', region: string, account: string, functionName: string): string => {
  const functionArn = `arn:\${AWS::Partition}:lambda:${region}:${account}:function:${functionName}`;
  return apiType === 'http'
    ? functionArn
    : `arn:\${AWS::Partition}:apigateway:${region}:lambda:path/2015-03-31/functions/${functionArn}/invocations`;
};

const expectedSchemes = (apiType: 'rest' | 'http', region: string, account: string, authorizerName: string) => {
  const authorizerUri = functionUri('rest', region, account, authorizerName);
  const jwt = { issuer: 'https://auth.example.com', audience: 'petstore' };
  const header = { type: 'apiKey', name: 'Authorization', in: 'header' };
  const sigv4 = { ...header, 'x-amazon-apigateway-authtype': 'awsSigv4' };
  if (apiType === 'rest') {
    return {
      petstore_auth: {
        ...header,
        'x-amazon-apigateway-authtype': 'jwt',
        'x-amazon-apigateway-authorizer': {
          type: 'jwt',
          jwtConfiguration: {
            issuers: [{ issuer: jwt.issuer, audiences: [jwt.audience] }],
            defaultAlgorithms: ['RS256', 'ES256'],
          },
        },
      },
      api_key: {
        ...header,
        'x-amazon-apigateway-authtype': 'custom',
        'x-amazon-apigateway-authorizer': {
          type: 'request',
          authorizerUri,
          identitySource: 'method.request.header.Authorization',
        },
      },
      sigv4,
    };
  }
  return {
    petstore_auth: {
      type: 'oauth2',
      'x-amazon-apigateway-authorizer': {
        type: 'jwt',
        jwtConfiguration: { issuer: jwt.issuer, audience: [jwt.audience] },
        identitySource: '$request.header.Authorization',
      },
    },
    api_key: {
      ...header,
      'x-amazon-apigateway-authorizer': {
        type: 'request',
        authorizerUri,
        identitySource: '$request.header.Authorization',
        authorizerPayloadFormatVersion: '2.0',
        enableSimpleResponses: true,
      },
    },
    sigv4,
  };
};

const describeWithLicense = isSkipped ? describe.skip : describe;
const skipReason = isSkipped ? ' (skipped: set API_CRAFT_LICENSE_FILE to run)' : '';

describeWithLicense.each(['petstore-30', 'petstore-31'] as const)(
  `export presets through craftr on %s${skipReason}`,
  (fixture) => {
    let sandbox: CraftrSandbox;

    beforeAll(async () => {
      sandbox = createCraftrSandbox();
      await createExportProject(sandbox, loadFixture(fixture));

      const resourcePath = `apis/${API}/resources/Pet/_resource.json`;
      const resource = readProjectJson(sandbox, resourcePath);
      resource.plugins = { aws: { functionName: 'pets-{operationId}' } };
      resource.operations.delete = {
        ...resource.operations.delete,
        plugins: { aws: { authorizer: 'iam', timeoutMs: 5000 } },
      };
      writeProjectJson(sandbox, resourcePath, resource);

      const environmentPath = `apis/${API}/environments/${ENVIRONMENT}.json`;
      writeProjectJson(sandbox, environmentPath, {
        ...readProjectJson(sandbox, environmentPath),
        plugins: { aws: { region: 'eu-west-3', accountId: '000000000000', functionQualifier: 'live' } },
      });
    });

    afterAll(() => sandbox?.dispose());

    describe.each(PRESETS)('$profile', ({ profile, apiType }) => {
      const file = `dist/${profile}.json`;

      it('validates without error', async () => {
        const validation = await validateExport(sandbox, profile);

        expect(validation.diagnostics.filter(({ severity }: { severity: string }) => severity === 'error')).toEqual([]);
        expect(validation).toMatchObject({ exitCode: 0, valid: true });
      });

      it('writes the definition without an environment', async () => {
        const { exitCode, entry } = await runExport(sandbox, profile);

        expect(entry).toMatchObject({ profile, status: 'success' });
        expect(exitCode).toBe(0);
        const definition = readProjectJson(sandbox, file);
        expect(definition.openapi).toBe('3.0.3');
        expect(definition.security).toBeUndefined();
        expect(definition.components.securitySchemes).toEqual(
          expectedSchemes(apiType, '${AWS::Region}', '${AWS::AccountId}', 'petstore-authorizer'),
        );
        const operations = Object.entries<Record<string, any>>(definition.paths).flatMap(([path, pathItem]) =>
          Object.entries(pathItem).map(([method, operation]) => [`${method} ${path}`, operation] as const),
        );
        expect(Object.fromEntries(operations.map(([name, operation]) => [name, operation.security]))).toEqual(
          expectedSecurity,
        );
        expect(operations.map(([, operation]) => operation['x-amazon-apigateway-integration']?.type)).toEqual(
          operations.map(() => 'aws_proxy'),
        );
        expect(definition.paths['/pet'].post['x-amazon-apigateway-integration'].uri).toBe(
          functionUri(apiType, '${AWS::Region}', '${AWS::AccountId}', 'pets-addPet'),
        );
        expect(definition.paths['/store/inventory'].get['x-amazon-apigateway-integration'].uri).toBe(
          functionUri(apiType, '${AWS::Region}', '${AWS::AccountId}', 'petstore-getInventory'),
        );
        expect(definition.paths['/pet/{petId}'].delete['x-amazon-apigateway-integration'].timeoutInMillis).toBe(5000);

        expect(entry.deliveries.flatMap(({ files }: { files: unknown[] }) => files)).toHaveLength(1);
        expect(entry.deliveries[0].meta).toEqual({
          apiType,
          operations: 6,
          definitionBytes: statSync(join(sandbox.directory, file)).size,
        });
        expect(entry.outputWarnings.map(({ message }: { message: string }) => message)).toEqual(
          apiType === 'rest' ? [expect.stringContaining('REST APIs do not support format')] : [],
        );
      });

      it('applies the environment given as a run parameter', async () => {
        const { exitCode, entry } = await runExport(sandbox, profile, [`environment=${ENVIRONMENT}`]);

        expect(entry).toMatchObject({ profile, status: 'success' });
        expect(exitCode).toBe(0);
        const definition = readProjectJson(sandbox, file);
        expect(definition.paths['/pet'].post['x-amazon-apigateway-integration'].uri).toBe(
          functionUri(apiType, 'eu-west-3', '000000000000', 'pets-addPet:live'),
        );
        expect(definition.components.securitySchemes).toEqual(
          expectedSchemes(apiType, 'eu-west-3', '000000000000', 'petstore-authorizer:live'),
        );
      });
    });
  },
);

describeWithLicense(`an export breaking an API Gateway rule${skipReason}`, () => {
  let sandbox: CraftrSandbox;

  beforeAll(async () => {
    const definition = loadFixture('petstore-30');
    definition.paths!['/files/{path+}/meta'] = {
      get: {
        operationId: 'getFileMetadata',
        parameters: [{ name: 'path+', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Successful operation' } },
      },
    };
    sandbox = createCraftrSandbox();
    mkdirSync(join(sandbox.directory, 'dist'));
    await createExportProject(sandbox, definition);
  });

  afterAll(() => sandbox?.dispose());

  it.each(PRESETS)('$profile reports the finding, then writes no file', async ({ profile }) => {
    const validation = await validateExport(sandbox, profile);
    const finding = validation.diagnostics.find(
      ({ code, severity }: { code: string; severity: string }) => code === 'EXPORT_OUTPUT_PROBLEM' && severity === 'error',
    );

    expect(validation).toMatchObject({ exitCode: 1, valid: false });
    expect(finding?.message).toContain('only allowed as the last segment');

    const { exitCode, entry } = await runExport(sandbox, profile);

    expect(exitCode).toBe(1);
    expect(entry).toMatchObject({ profile, status: 'failed' });
    expect(entry.error.message).toContain(finding.message);
    expect(existsSync(join(sandbox.directory, 'dist', `${profile}.json`))).toBe(false);
  });
});

describeWithLicense(`a step stopping the export${skipReason}`, () => {
  let sandbox: CraftrSandbox;

  beforeAll(async () => {
    sandbox = createCraftrSandbox();
    mkdirSync(join(sandbox.directory, 'dist'));
    await createExportProject(sandbox, loadFixture('petstore-30'));

    const apiPath = `apis/${API}/api.json`;
    const unprotected = { integration: apiConfig.integration, functionName: apiConfig.functionName };
    writeProjectJson(sandbox, apiPath, { ...readProjectJson(sandbox, apiPath), plugins: { aws: unprotected } });

    const profile = readProjectJson(sandbox, 'apis/exports/rest-api.json');
    writeProjectJson(sandbox, 'apis/exports/checked.json', {
      ...profile,
      transforms: [{ use: 'aws:check-limits', options: { apiType: 'rest' } }],
      output: { kind: 'openapi', format: 'json', destination: { type: 'path', path: './dist/checked.json' } },
    });
  });

  afterAll(() => sandbox?.dispose());

  it('is reported by validate and run when an authorizer is missing', async () => {
    const validation = await validateExport(sandbox, 'rest-api');
    const finding = validation.diagnostics.find(({ code }: { code: string }) => code === 'EXPORT_STEP_FAILED');

    expect(validation).toMatchObject({ exitCode: 1, valid: false });
    expect(finding).toMatchObject({ severity: 'error', target: { kind: 'step' } });
    expect(finding.message).toContain('without a configured authorizer');

    const { exitCode, entry } = await runExport(sandbox, 'rest-api');

    expect(exitCode).toBe(1);
    expect(entry.error.message).toContain(finding.message);
    expect(existsSync(join(sandbox.directory, 'dist/rest-api.json'))).toBe(false);
  });

  it('lists the findings of check-limits on its step, then writes no file', async () => {
    const validation = await validateExport(sandbox, 'checked');
    const findings = validation.diagnostics.filter(({ code }: { code: string }) => code === 'EXPORT_STEP_PROBLEM');

    expect(validation).toMatchObject({ exitCode: 1, valid: false });
    expect(findings.map(({ severity }: { severity: string }) => severity)).toEqual(
      expect.arrayContaining(['warning', 'error']),
    );

    const { exitCode, entry } = await runExport(sandbox, 'checked');

    expect(exitCode).toBe(1);
    expect(entry.error.diagnostics).toEqual(findings);
    expect(existsSync(join(sandbox.directory, 'dist/checked.json'))).toBe(false);
  });
});
