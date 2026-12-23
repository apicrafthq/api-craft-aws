import { describe, expect, it } from 'vitest';
import { reportWarning } from '../../src/support/reportWarning';
import { fakeStepContext } from '../support/fakeContext';

describe('brick warnings', () => {
  it('are reported on the step, not logged', () => {
    const context = fakeStepContext();
    reportWarning(context, 'Check the Petstore');

    expect(context.findings).toEqual([{ severity: 'warning', message: 'Check the Petstore' }]);
    expect(context.logger.entries).toEqual([]);
  });

  it('are logged on API Craft 0.4.0-beta.0', () => {
    const context = fakeStepContext();
    delete (context as unknown as Record<string, unknown>).report;
    reportWarning(context, 'Check the Petstore');

    expect(context.logger.entries).toEqual([{ level: 'warn', message: 'Check the Petstore', args: [] }]);
  });
});
