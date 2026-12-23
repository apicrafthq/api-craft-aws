import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VARIABLE = 'API_CRAFT_AWS_TEST_ROOT';

export const createTemporaryDirectory = (prefix: string): string => {
  const root = process.env[VARIABLE];
  if (!root) throw new Error(`${VARIABLE} is not set: list this file in the globalSetup of vitest`);
  const directory = mkdtempSync(join(root, prefix));
  // A worker can outlive a killed main process, and write again after its cleanup.
  process.once('exit', () => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

// An interrupted run skips the hooks of the tests, and a sandbox can hold a licence.
export default (): (() => void) => {
  const root = mkdtempSync(join(tmpdir(), 'api-craft-aws-tests-'));
  process.env[VARIABLE] = root;
  const remove = (): void => rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  process.on('exit', remove);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      remove();
      // A craftr still stopping can write its folders again.
      spawn('sh', ['-c', 'sleep 2; rm -rf "$0"', root], { detached: true, stdio: 'ignore' }).unref();
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    });
  }
  return remove;
};
