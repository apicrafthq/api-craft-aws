import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { repositoryDirectory, type CraftrResult, type CraftrSandbox } from '../support/craftr';

export const API = 'petstore';

export const craftr = async (
  sandbox: CraftrSandbox,
  commandArguments: string[],
  environment?: Record<string, string>,
): Promise<CraftrResult> => {
  const result = await sandbox.run(commandArguments, environment);
  expect(result.exitCode, `craftr ${commandArguments.join(' ')}\n${result.stderr}`).toBe(0);
  return result;
};

export const readProjectJson = (sandbox: CraftrSandbox, path: string): Record<string, any> =>
  JSON.parse(readFileSync(join(sandbox.directory, path), 'utf8'));

export const writeProjectJson = (sandbox: CraftrSandbox, path: string, value: unknown): void =>
  writeFileSync(join(sandbox.directory, path), `${JSON.stringify(value, null, 2)}\n`);

/** A trusted project holding one API imported from the given definition, with the packed plugin added. */
export const createPetstoreProject = async (sandbox: CraftrSandbox, definition: unknown): Promise<void> => {
  await craftr(sandbox, ['plugin', 'pack', repositoryDirectory]);
  copyFileSync(join(repositoryDirectory, 'api-craft-plugin.tgz'), join(sandbox.directory, 'aws.tgz'));
  writeProjectJson(sandbox, `${API}.openapi.json`, definition);

  await craftr(sandbox, ['project', 'init', 'shop']);
  await craftr(sandbox, ['api', 'create', '--api', API]);
  await craftr(sandbox, ['schema', 'import', `${API}.openapi.json`, '--api', API, '--yes']);
  await craftr(sandbox, ['plugin', 'add', 'file:aws.tgz']);
  await craftr(sandbox, ['project', 'trust']);
};
