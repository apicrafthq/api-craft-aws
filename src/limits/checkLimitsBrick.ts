import type { PluginBrick } from '@apicrafthq/plugin-sdk';
import { apiTypeOption, maxResourcesOption } from '../config/schemas';
import type { GatewayType } from '../config/types';
import { describeProblem, formatProblems } from '../support/problems';
import { checkLimits, limitsTitle } from './checkLimits';

export interface CheckLimitsOptions {
  apiType: GatewayType;
  maxResources: number;
  failOnWarnings: boolean;
}

export const checkLimitsBrick: PluginBrick<CheckLimitsOptions> = {
  options: {
    apiType: apiTypeOption,
    maxResources: maxResourcesOption,
    failOnWarnings: {
      type: 'boolean',
      title: 'Fail on warnings',
      description: 'Stops the export on warnings too.',
      default: false,
    },
  },
  transform: (spec, { api, options, logger, report }) => {
    const problems = checkLimits(spec, options);
    // API Craft 0.4.0-beta.0 has no `report`; with it, an error finding fails the run.
    if (report) {
      for (const problem of problems) {
        const severity = options.failOnWarnings ? 'error' : problem.severity;
        report({ severity, message: describeProblem(problem) });
      }
      return spec;
    }
    const failing = problems.filter(({ severity }) => severity === 'error' || options.failOnWarnings);
    if (failing.length > 0) throw new Error(formatProblems(limitsTitle(options.apiType, api.slug), failing));
    for (const problem of problems) logger.warn(describeProblem(problem));
    return spec;
  },
};
