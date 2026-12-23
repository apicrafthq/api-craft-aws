import { stat } from 'node:fs/promises';
import type { OutputKind } from '@apicrafthq/plugin-sdk';
import { apiTypeOption, maxResourcesOption } from '../config/schemas';
import type { GatewayType } from '../config/types';
import { describeProblem, formatProblems } from '../support/problems';
import { checkLimits, limitsTitle } from './checkLimits';
import { listOperations } from './operations';

export interface OpenapiOutputOptions {
  apiType: GatewayType;
  format: 'json' | 'yaml';
  maxResources: number;
}

export const openapiOutput: OutputKind<OpenapiOutputOptions, 'each'> = {
  inputs: 'each',
  artifactKind: 'file',
  optionsSchema: {
    apiType: apiTypeOption,
    format: {
      type: 'string',
      title: 'Format',
      description: 'Format of the definition file.',
      enum: ['json', 'yaml'],
      default: 'json',
    },
    maxResources: maxResourcesOption,
  },
  inspect: async ({ spec }, { options }) =>
    checkLimits(spec, options).map((problem) => ({ severity: problem.severity, message: describeProblem(problem) })),
  // An export run does not call `inspect`.
  produce: async ({ spec, api }, { options, specFile }) => {
    const problems = checkLimits(spec, options);
    const errors = problems.filter(({ severity }) => severity === 'error');
    if (errors.length > 0) throw new Error(formatProblems(limitsTitle(options.apiType, api.slug), errors));
    const from = await specFile({ format: options.format });
    return {
      from,
      warnings: problems.map(describeProblem),
      meta: {
        apiType: options.apiType,
        operations: listOperations(spec).length,
        definitionBytes: (await stat(from)).size,
      },
    };
  },
};
