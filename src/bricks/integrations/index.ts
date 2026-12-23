import type { PluginBrick } from '@apicrafthq/plugin-sdk';
import { apiTypeOption, environmentOption } from '../../config/schemas';
import { resolveSettings } from '../../config/resolveSettings';
import type { GatewayType } from '../../config/types';
import { formatProblems, type Problem } from '../../support/problems';
import { reportWarning } from '../../support/reportWarning';
import { buildIntegration } from './buildIntegration';
import { writeRequestValidators } from './requestValidation';

export interface IntegrationsOptions {
  apiType: GatewayType;
  environment: string;
}

const INTEGRATION_KEY = 'x-amazon-apigateway-integration';

export const integrations: PluginBrick<IntegrationsOptions> = {
  options: { apiType: apiTypeOption, environment: environmentOption },
  transform: (spec, context) => {
    const { apiType, environment } = context.options;
    const gateway = resolveSettings(spec, context, environment);
    const problems = new Map<string, Problem>();

    for (const gatewayOperation of gateway.operations) {
      const { method, path, operation } = gatewayOperation;
      if (operation[INTEGRATION_KEY] !== undefined) continue;
      try {
        const integration = buildIntegration(gatewayOperation, gateway, apiType);
        if (integration) operation[INTEGRATION_KEY] = integration;
      } catch (error) {
        const { message } = error as Error;
        const problem = problems.get(message) ?? { rule: 'integration', severity: 'error', message, locations: [] };
        problem.locations.push(`${method.toUpperCase()} ${path}`);
        problems.set(message, problem);
      }
    }
    if (problems.size > 0) {
      throw new Error(formatProblems('Cannot write the API Gateway integrations:', [...problems.values()]));
    }

    if (apiType === 'rest') {
      writeRequestValidators(spec, gateway.operations);
    } else if (gateway.operations.some(({ settings }) => settings.requestValidation && settings.requestValidation !== 'none')) {
      reportWarning(context, 'HTTP APIs have no request validation: the requestValidation setting is ignored');
    }
    return spec;
  },
};
