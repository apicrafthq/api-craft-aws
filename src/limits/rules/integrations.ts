import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { isRecord } from '../../config/mergeSettings';
import type { GatewayType } from '../../config/types';
import type { Problem } from '../../support/problems';
import type { LimitOptions } from '../checkLimits';
import { groupedProblem } from '../problem';
import { listOperations } from '../operations';

const INTEGRATION = 'x-amazon-apigateway-integration';
const MINIMUM_TIMEOUT = 50;
const REST_DEFAULT_MAXIMUM_TIMEOUT = 29_000;
const HTTP_MAXIMUM_TIMEOUT = 30_000;

const isMock = (integration: unknown): boolean =>
  isRecord(integration) && String(integration.type).toLowerCase() === 'mock';

const checkTimeouts = (timeouts: { timeout: number; location: string }[], apiType: GatewayType): Problem[] => {
  const locationsWhere = (matches: (timeout: number) => boolean): string[] =>
    timeouts.filter(({ timeout }) => matches(timeout)).map(({ timeout, location }) => `${location} (${timeout} ms)`);
  if (apiType === 'http') {
    return groupedProblem(
      'integration-timeout',
      'error',
      `An HTTP API integration timeout goes from ${MINIMUM_TIMEOUT} to ${HTTP_MAXIMUM_TIMEOUT} ms: change timeoutMs`,
      locationsWhere((timeout) => timeout < MINIMUM_TIMEOUT || timeout > HTTP_MAXIMUM_TIMEOUT),
    );
  }
  return [
    ...groupedProblem(
      'integration-timeout',
      'error',
      `An integration timeout is at least ${MINIMUM_TIMEOUT} ms: raise timeoutMs`,
      locationsWhere((timeout) => timeout < MINIMUM_TIMEOUT),
    ),
    ...groupedProblem(
      'integration-timeout',
      'warning',
      `A REST API integration timeout over ${REST_DEFAULT_MAXIMUM_TIMEOUT} ms needs a raised quota (Regional and private APIs): lower timeoutMs or request the increase`,
      locationsWhere((timeout) => timeout > REST_DEFAULT_MAXIMUM_TIMEOUT),
    ),
  ];
};

export const checkIntegrations = (spec: OpenAPIDocument, { apiType }: LimitOptions): Problem[] => {
  const operations = listOperations(spec);
  const timeouts = operations.flatMap(({ operation, location }) => {
    const integration = operation[INTEGRATION];
    const timeout = isRecord(integration) ? integration.timeoutInMillis : undefined;
    return typeof timeout === 'number' ? [{ timeout, location }] : [];
  });
  return [
    ...groupedProblem(
      'missing-integration',
      'error',
      'Every operation needs an integration: set "integration" on the API, resource or operation and add the aws:integrations step',
      operations.filter(({ operation }) => !operation[INTEGRATION]).map(({ location }) => location),
    ),
    ...(apiType === 'http'
      ? groupedProblem(
        'unsupported-integration',
        'error',
        'HTTP APIs have no mock integration: use a lambda or http integration, or export to a REST API',
        operations.filter(({ operation }) => isMock(operation[INTEGRATION])).map(({ location }) => location),
      )
      : []),
    ...checkTimeouts(timeouts, apiType),
  ];
};
