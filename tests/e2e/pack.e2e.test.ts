import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCraftrSandbox, repositoryDirectory, type CraftrSandbox } from '../support/craftr';

describe('plugin pack', () => {
  let sandbox: CraftrSandbox;

  beforeAll(() => {
    sandbox = createCraftrSandbox();
  });

  afterAll(() => sandbox?.dispose());

  it('records every contribution in the manifest of the archive', async () => {
    const result = await sandbox.run(['plugin', 'pack', repositoryDirectory]);
    expect(result.exitCode, result.stderr).toBe(0);

    const archive = join(repositoryDirectory, 'api-craft-plugin.tgz');
    const manifest = JSON.parse(execFileSync('tar', ['-xOzf', archive, 'api-craft-plugin.json'], { encoding: 'utf8' }));

    expect(manifest.name).toBe('aws');
    expect(manifest.contributions).toEqual({
      bricks: ['openapi-30', 'integrations', 'authorizers', 'check-limits'],
      outputs: { openapi: { inputs: 'each', artifactKind: 'file' } },
      middlewares: { sigv4: { phases: ['before'] } },
      presets: { exports: ['rest-api', 'http-api'], config: ['iam-auth'] },
      ui: [{ slot: 'operation.sidebar', label: 'API Gateway' }],
      config: expect.arrayContaining(['api', 'resource', 'operation', 'environment']),
    });
    expect(manifest.contributions.config).toHaveLength(4);
  });
});
