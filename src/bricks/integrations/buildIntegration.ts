import { lambdaFunctionArn, lambdaInvocationUri } from '../../config/arn';
import { describeEnvironment, refuseMalformed } from '../../config/settingValues';
import type { GatewayOperation, GatewaySettings, GatewayType } from '../../config/types';

export type Integration = Record<string, unknown>;

// `${...}` is an API Gateway variable, not a path parameter.
const pathParameterNames = (path: string): string[] =>
  Array.from(path.matchAll(/(?<!\$)\{([^{}]+?)\+?\}/g), (match) => match[1] as string);

const lambdaIntegration = (
  { operation, resource, settings }: GatewayOperation,
  { environment }: GatewaySettings,
  apiType: GatewayType,
): Integration => {
  if (!settings.functionName) throw new Error('A Lambda integration needs a functionName');
  // Problems are grouped by message: one naming no operation yields a single line.
  if (!environment.stage && !settings.functionName.startsWith('arn:') && settings.functionName.includes('{stage}')) {
    throw new Error(`Function name "${settings.functionName}" needs {stage}: export with an environment that sets a stage`);
  }
  const functionArn = lambdaFunctionArn(settings.functionName, environment, {
    operationId: operation.operationId,
    resource,
  });
  const common = { type: 'aws_proxy', httpMethod: 'POST' };
  return apiType === 'rest'
    ? { ...common, uri: lambdaInvocationUri(functionArn, environment), passthroughBehavior: 'when_no_match' }
    : { ...common, uri: functionArn, payloadFormatVersion: '2.0' };
};

const httpIntegration = (
  { method, path, settings }: GatewayOperation,
  { backendUrl, environment }: GatewaySettings,
  apiType: GatewayType,
): Integration => {
  if (!backendUrl) throw new Error('An HTTP integration needs a backendUrl');
  const level = environment.backendUrl === undefined ? 'the API' : describeEnvironment(environment);
  refuseMalformed('backendUrl', backendUrl, level);
  const backendPath = (settings.backendPath ?? path).replace(/^\/?/, '/');
  const operationParameters = pathParameterNames(path);
  for (const [subject, value] of [['Backend URL', backendUrl], ['Backend path', backendPath]] as const) {
    const unknown = pathParameterNames(value).find((name) => !operationParameters.includes(name));
    if (unknown !== undefined) {
      throw new Error(`${subject} "${value}" uses {${unknown}}, which is not a parameter of the operation's path`);
    }
  }
  const uri = `${backendUrl.replace(/\/+$/, '')}${backendPath}`.replace(/(?<!\$)\{([^{}]+)\+\}/g, '{$1}');
  const integration = { type: 'http_proxy', httpMethod: method.toUpperCase(), uri };
  if (apiType === 'http') return { ...integration, payloadFormatVersion: '1.0' };

  const backendParameters = pathParameterNames(uri);
  const forwarded = operationParameters.filter((name) => backendParameters.includes(name));
  if (forwarded.length === 0) return integration;
  return {
    ...integration,
    requestParameters: Object.fromEntries(
      forwarded.map((name) => [`integration.request.path.${name}`, `method.request.path.${name}`]),
    ),
  };
};

const mockIntegration = ({ operation }: GatewayOperation, apiType: GatewayType): Integration => {
  if (apiType === 'http') throw new Error('Mock integrations are not supported by HTTP APIs');
  const status = Object.keys(operation.responses ?? {}).find((code) => /^2\d\d$/.test(code)) ?? '200';
  // API Gateway refuses an integration response whose status the method does not declare.
  operation.responses = { ...operation.responses };
  operation.responses[status] ??= { description: 'Mock response' };
  return {
    type: 'mock',
    requestTemplates: { 'application/json': `{"statusCode": ${status}}` },
    responses: { default: { statusCode: status } },
  };
};

export const buildIntegration = (
  gatewayOperation: GatewayOperation,
  gateway: GatewaySettings,
  apiType: GatewayType,
): Integration | undefined => {
  const { integration, timeoutMs } = gatewayOperation.settings;
  if (!integration) return undefined;
  const built = integration === 'lambda'
    ? lambdaIntegration(gatewayOperation, gateway, apiType)
    : integration === 'http'
      ? httpIntegration(gatewayOperation, gateway, apiType)
      : mockIntegration(gatewayOperation, apiType);
  return timeoutMs === undefined ? built : { ...built, timeoutInMillis: timeoutMs };
};
