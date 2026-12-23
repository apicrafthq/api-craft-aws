import type { OpenAPIHttpMethod, OpenAPIOperation } from '@apicrafthq/plugin-sdk';

export type GatewayType = 'rest' | 'http';

export interface IntegrationSettings {
  integration?: 'lambda' | 'http' | 'mock';
  functionName?: string; // name or full ARN; tokens {stage}, {operationId}, {resource}
  authorizer?: string; // security scheme name, 'iam' or 'none'
  apiKeyRequired?: boolean; // REST only
  requestValidation?: 'none' | 'params' | 'body' | 'all'; // REST only
  timeoutMs?: number;
}

export interface ApiSettings extends IntegrationSettings {
  backendUrl?: string;
  authorizers?: Record<string, AuthorizerSettings>;
}

export interface OperationSettings extends IntegrationSettings {
  backendPath?: string; // defaults to the operation's path
}

export interface EnvironmentSettings {
  name?: string; // of the environment, not a stored setting
  stage?: string;
  region?: string; // absent: ${AWS::Region}
  accountId?: string; // absent: ${AWS::AccountId}
  backendUrl?: string; // wins over the API's
  functionQualifier?: string; // Lambda alias or version
  authorizers?: Record<string, AuthorizerSettings>; // replaces the API's, name by name
}

export type AuthorizerSettings =
  | { type: 'lambda'; functionName: string; identitySource?: string[]; ttlSeconds?: number }
  | { type: 'cognito'; userPoolIds: string[] } // REST only
  | { type: 'jwt'; issuer: string; audience: string[] };

export interface GatewayOperation {
  method: OpenAPIHttpMethod;
  path: string;
  operation: OpenAPIOperation; // the live object of the spec, mutate it in place
  resource?: string;
  settings: OperationSettings; // api < resource < operation, key by key
}

export interface GatewaySettings {
  environment: EnvironmentSettings;
  backendUrl?: string;
  authorizers: Record<string, AuthorizerSettings>;
  operations: GatewayOperation[];
}
