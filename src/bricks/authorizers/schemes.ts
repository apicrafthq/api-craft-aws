import type { OpenAPISchemaObject } from '@apicrafthq/plugin-sdk';
import { cognitoUserPoolArn, lambdaFunctionArn, lambdaInvocationUri } from '../../config/arn';
import { isRecord } from '../../config/mergeSettings';
import type { AuthorizerSettings, EnvironmentSettings, GatewayType } from '../../config/types';

export const IAM_SCHEME_NAME = 'sigv4';
export const API_KEY_SCHEME_NAME = 'api_key';

export const iamScheme = (): OpenAPISchemaObject => ({
  type: 'apiKey',
  name: 'Authorization',
  in: 'header',
  'x-amazon-apigateway-authtype': 'awsSigv4',
});

export const apiKeyScheme = (): OpenAPISchemaObject => ({ type: 'apiKey', name: 'x-api-key', in: 'header' });

/** An API key scheme REST APIs understand without any extension. */
export const isNativeApiKey = (scheme: unknown): scheme is OpenAPISchemaObject =>
  isRecord(scheme)
  && scheme.type === 'apiKey'
  && scheme.in === 'header'
  && typeof scheme.name === 'string'
  && scheme.name.toLowerCase() === 'x-api-key'
  && !Object.keys(scheme).some((key) => key.startsWith('x-amazon-apigateway-'));

const IDENTITY_PARAMETER = /^(?:method\.request|\$request)\.(header|querystring)\.(.+)$/;

// REST mapping expressions are written without `$`, HTTP ones with it.
const OTHER_API_IDENTITY: Record<GatewayType, RegExp> = {
  rest: /^\$(?:request|context|stageVariables)\./,
  http: /^(?:method\.request|context|stageVariables)\./,
};

const lambdaScheme = (
  name: string,
  authorizer: Extract<AuthorizerSettings, { type: 'lambda' }>,
  apiType: GatewayType,
  environment: EnvironmentSettings,
): OpenAPISchemaObject => {
  const sources = authorizer.identitySource
    ?? [apiType === 'rest' ? 'method.request.header.Authorization' : '$request.header.Authorization'];
  const misplaced = sources.find((source) => OTHER_API_IDENTITY[apiType].test(source));
  if (misplaced !== undefined) {
    throw new Error(`Authorizer "${name}": identity source "${misplaced}" is not valid on ${apiType.toUpperCase()} APIs`);
  }
  const parameter = sources.length === 1 ? IDENTITY_PARAMETER.exec(sources[0]!) : null;
  const functionArn = lambdaFunctionArn(authorizer.functionName, environment, {});
  return {
    type: 'apiKey',
    name: parameter?.[2] ?? 'Unused',
    in: parameter?.[1] === 'querystring' ? 'query' : 'header',
    ...(apiType === 'rest' ? { 'x-amazon-apigateway-authtype': 'custom' } : {}),
    'x-amazon-apigateway-authorizer': {
      type: 'request',
      authorizerUri: lambdaInvocationUri(functionArn, environment),
      identitySource: sources.join(', '),
      ...(apiType === 'http' ? { authorizerPayloadFormatVersion: '2.0', enableSimpleResponses: true } : {}),
      ...(authorizer.ttlSeconds === undefined ? {} : { authorizerResultTtlInSeconds: authorizer.ttlSeconds }),
    },
  };
};

export const authorizerScheme = (
  name: string,
  authorizer: AuthorizerSettings,
  apiType: GatewayType,
  environment: EnvironmentSettings,
): OpenAPISchemaObject => {
  if (authorizer.type === 'lambda') return lambdaScheme(name, authorizer, apiType, environment);
  if (authorizer.type === 'cognito') {
    if (apiType === 'http') {
      throw new Error(`Authorizer "${name}": Cognito authorizers exist on REST APIs only, use a jwt authorizer on HTTP APIs`);
    }
    return {
      type: 'apiKey',
      name: 'Authorization',
      in: 'header',
      'x-amazon-apigateway-authtype': 'cognito_user_pools',
      'x-amazon-apigateway-authorizer': {
        type: 'cognito_user_pools',
        providerARNs: authorizer.userPoolIds.map((userPoolId) => cognitoUserPoolArn(userPoolId, environment)),
      },
    };
  }
  if (apiType === 'http') {
    return {
      type: 'oauth2',
      'x-amazon-apigateway-authorizer': {
        type: 'jwt',
        jwtConfiguration: { issuer: authorizer.issuer, audience: [...authorizer.audience] },
        identitySource: '$request.header.Authorization',
      },
    };
  }
  return {
    type: 'apiKey',
    name: 'Authorization',
    in: 'header',
    'x-amazon-apigateway-authtype': 'jwt',
    'x-amazon-apigateway-authorizer': {
      type: 'jwt',
      jwtConfiguration: {
        issuers: [{ issuer: authorizer.issuer, audiences: [...authorizer.audience] }],
        defaultAlgorithms: ['RS256', 'ES256'],
      },
    },
  };
};
