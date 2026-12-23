import { describeEnvironment, refuseMalformed } from './settingValues';
import type { EnvironmentSettings } from './types';

const FUNCTION_NAME_TOKENS = ['stage', 'operationId', 'resource'];

const regionOf = (environment: EnvironmentSettings): string => {
  refuseMalformed('region', environment.region, describeEnvironment(environment));
  return environment.region || '${AWS::Region}';
};

const accountOf = (environment: EnvironmentSettings): string => {
  refuseMalformed('accountId', environment.accountId, describeEnvironment(environment));
  return environment.accountId || '${AWS::AccountId}';
};

export const lambdaFunctionArn = (
  functionName: string,
  environment: EnvironmentSettings,
  tokens: { operationId?: string; resource?: string },
): string => {
  if (functionName.startsWith('arn:')) return functionName;
  const values: Record<string, string | undefined> = { stage: environment.stage, ...tokens };
  const name = functionName.replace(/\{([^{}]*)\}/g, (token, key: string) => {
    if (!FUNCTION_NAME_TOKENS.includes(key)) {
      throw new Error(`Function name "${functionName}" has an unknown token ${token}: use {stage}, {operationId} or {resource}`);
    }
    const value = values[key];
    if (value) return value;
    const subject = tokens.operationId
      ? ` of operation "${tokens.operationId}"`
      : tokens.resource ? ` of an operation of resource "${tokens.resource}"` : '';
    throw new Error(`Function name "${functionName}"${subject} needs ${token}, which has no value`);
  });
  const qualifier = environment.functionQualifier ? `:${environment.functionQualifier}` : '';
  return `arn:\${AWS::Partition}:lambda:${regionOf(environment)}:${accountOf(environment)}:function:${name}${qualifier}`;
};

export const lambdaInvocationUri = (functionArn: string, environment: EnvironmentSettings): string =>
  `arn:\${AWS::Partition}:apigateway:${regionOf(environment)}:lambda:path/2015-03-31/functions/${functionArn}/invocations`;

export const cognitoUserPoolArn = (userPoolId: string, environment: EnvironmentSettings): string =>
  `arn:\${AWS::Partition}:cognito-idp:${regionOf(environment)}:${accountOf(environment)}:userpool/${userPoolId}`;
