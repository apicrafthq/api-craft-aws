import type { OptionSchema, PluginConfigSchemas } from '@apicrafthq/plugin-sdk';

export const apiTypeOption = {
  type: 'string',
  title: 'API type',
  description: 'The kind of API Gateway API: REST or HTTP.',
  enum: ['rest', 'http'],
  default: 'rest',
} satisfies OptionSchema;

export const environmentOption = {
  type: 'string',
  title: 'Environment',
  description: 'Environment whose API Gateway settings apply; empty for none.',
  default: '',
  'x-source': 'environments',
} satisfies OptionSchema;

export const maxResourcesOption = {
  type: 'integer',
  title: 'Maximum resources',
  description: 'Resource quota of a REST API, or route quota of an HTTP API.',
  default: 300,
} satisfies OptionSchema;

const integrationFields: Record<string, OptionSchema> = {
  integration: {
    type: 'string',
    title: 'Integration',
    description: 'What API Gateway calls behind the route.',
    enum: ['lambda', 'http', 'mock'],
  },
  functionName: {
    type: 'string',
    title: 'Function name',
    description: 'Lambda name or ARN; accepts {stage}, {operationId} and {resource}.',
  },
  authorizer: {
    type: 'string',
    title: 'Authorizer',
    description: "A security scheme name, 'iam' or 'none'.",
  },
  apiKeyRequired: {
    type: 'boolean',
    title: 'API key required',
    description: 'Requires an x-api-key header. REST only.',
  },
  requestValidation: {
    type: 'string',
    title: 'Request validation',
    description: 'What API Gateway validates before the integration. REST only.',
    enum: ['none', 'params', 'body', 'all'],
  },
  timeoutMs: {
    type: 'integer',
    title: 'Timeout (ms)',
    description: 'Integration timeout in milliseconds.',
  },
};

const backendUrlField: OptionSchema = {
  type: 'string',
  title: 'Backend URL',
  description: 'Base URL called by HTTP integrations.',
};

const authorizersField: OptionSchema = {
  title: 'Authorizers',
  description: 'Lambda, Cognito and JWT authorizers, keyed by security scheme name.',
  'x-widget': 'json',
};

export const configSchema = {
  perApi: {
    ...integrationFields,
    backendUrl: backendUrlField,
    authorizers: authorizersField,
  },
  perResource: integrationFields,
  perOperation: {
    ...integrationFields,
    backendPath: {
      type: 'string',
      title: 'Backend path',
      description: "Path called on the backend; the operation's path when empty.",
    },
  },
  perEnvironment: {
    stage: {
      type: 'string',
      title: 'Stage',
      description: 'Stage name, available as {stage} in function names.',
    },
    region: {
      type: 'string',
      title: 'Region',
      description: 'AWS region, also used to sign requests; resolved at import when empty.',
    },
    accountId: {
      type: 'string',
      title: 'Account ID',
      description: 'AWS account; resolved at import when empty.',
    },
    backendUrl: backendUrlField,
    functionQualifier: {
      type: 'string',
      title: 'Function qualifier',
      description: 'Lambda alias or version.',
    },
    authorizers: authorizersField,
  },
} satisfies PluginConfigSchemas;
