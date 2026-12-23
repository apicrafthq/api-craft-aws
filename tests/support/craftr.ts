import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryDirectory = fileURLToPath(new URL('../..', import.meta.url));

const craftrBinary = join(repositoryDirectory, '.cache', 'craftr');

export interface CraftrResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CraftrSandbox {
  /** Working directory of every run, empty at creation. */
  directory: string;
  run: (commandArguments: string[], environment?: Record<string, string>) => Promise<CraftrResult>;
  dispose: () => void;
}

export const createCraftrSandbox = (): CraftrSandbox => {
  if (!existsSync(craftrBinary)) throw new Error('craftr is missing: run scripts/install-craftr.sh');
  const root = mkdtempSync(join(tmpdir(), 'api-craft-aws-craftr-'));
  const folder = (name: string): string => {
    const path = join(root, name);
    mkdirSync(path);
    return path;
  };
  // Nothing else is inherited, so no API Craft setting of the machine reaches a test.
  const isolated = {
    PATH: process.env.PATH ?? '',
    HOME: folder('home'),
    XDG_CONFIG_HOME: folder('config'),
    XDG_CACHE_HOME: folder('cache'),
    XDG_DATA_HOME: folder('data'),
    XDG_STATE_HOME: folder('state'),
    API_CRAFT_CACHE_DIR: folder('api-craft-cache'),
  };
  const directory = folder('project');
  return {
    directory,
    run: (commandArguments, environment = {}) =>
      new Promise((resolve, reject) => {
        const options = { cwd: directory, env: { ...environment, ...isolated }, maxBuffer: 32 * 1024 * 1024 };
        execFile(craftrBinary, commandArguments, options, (error, stdout, stderr) => {
          if (error && typeof error.code !== 'number') reject(error);
          else resolve({ exitCode: error ? (error.code as number) : 0, stdout, stderr });
        });
      }),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
};
