import type {
  OpenAPISecurityRequirement,
  OperationSecurity,
  UIContext,
  UIContribution,
  UIElement,
  UITone,
} from '@apicrafthq/plugin-sdk';
import {
  chooseRequirement,
  findRefusal,
  isMissingAuthorizer,
  quote,
} from '../bricks/authorizers/selectSecurity';
import { isRecord, mergeSettings, readFields, type MergedSettings, type SettingsLevel } from '../config/mergeSettings';
import { configSchema } from '../config/schemas';
import type { GatewayType } from '../config/types';

const INTEGRATION_NAMES = { lambda: 'Lambda', http: 'HTTP', mock: 'Mock' } as const;

const ORIGIN_TEXTS: Record<SettingsLevel, string> = {
  api: 'From the API',
  resource: 'From the resource',
  operation: 'Set on this operation',
};

const EDITED_KEYS = ['integration', 'functionName', 'backendPath', 'authorizer'] as const;

const badge = (text: string, tone: UITone): UIElement => ({ type: 'badge', text, tone });
const text = (content: string): UIElement => ({ type: 'text', text: content });
const mutedText = (content: string): UIElement => ({ type: 'text', text: content, muted: true });
const warningBanner = (content: string): UIElement => ({ type: 'banner', text: content, tone: 'warning' });
const originText = (level: SettingsLevel | undefined): UIElement[] => (level ? [mutedText(ORIGIN_TEXTS[level])] : []);

const describeIntegration = ({ settings, origins }: MergedSettings, hasGatewaySettings: boolean): UIElement[] => {
  if (settings.integration) {
    return [badge(INTEGRATION_NAMES[settings.integration], 'info'), ...originText(origins.integration)];
  }
  if (!hasGatewaySettings) return [mutedText('No API Gateway settings')];
  return [warningBanner('No integration: an export for API Gateway will refuse this operation')];
};

const describeTarget = ({ settings }: MergedSettings): UIElement[] => {
  if (settings.integration === 'lambda') {
    return settings.functionName
      ? [text(`Function: ${settings.functionName}`)]
      : [warningBanner('No function name: an export for API Gateway will refuse this operation')];
  }
  if (settings.integration === 'http') return [text(`Backend path: ${settings.backendPath ?? "the operation's path"}`)];
  return [];
};

const describeRefusal = (
  refusal: ReturnType<typeof findRefusal>,
  requirements: OpenAPISecurityRequirement[],
  subject: string,
): string | undefined => {
  if (!refusal) return undefined;
  if (refusal.outcome === 'missing') {
    return `The spec's security names ${quote(refusal.names)}, without an entry in the API's authorizers: `
      + `an export for ${subject} will refuse this operation unless its environment defines one`;
  }
  const combinations = requirements
    .map((requirement) => Object.keys(requirement))
    .filter((names) => names.length > 0)
    .map((names) => names.map((name) => quote([name])).join(' and '))
    .join(', or ');
  return `The spec's security requires ${combinations} together, but API Gateway applies a single authorizer: `
    + `an export for ${subject} will refuse this operation`;
};

// The API type is not known here: each one gets its own warning unless both would read the same.
const securityWarnings = (
  requirements: OpenAPISecurityRequirement[],
  schemes: OperationSecurity['schemes'],
  authorizers: Record<string, unknown>,
): UIElement[] => {
  const refusalFor = (apiType: GatewayType) => findRefusal(requirements, {
    apiType,
    isConfigured: (name) => Object.hasOwn(authorizers, name),
    specSchemes: schemes,
  });
  const rest = refusalFor('rest');
  const http = refusalFor('http');
  const messages = JSON.stringify(rest) === JSON.stringify(http)
    ? [describeRefusal(rest, requirements, 'API Gateway')]
    : [describeRefusal(rest, requirements, 'a REST API'), describeRefusal(http, requirements, 'an HTTP API')];
  return messages.flatMap((message) => (message ? [warningBanner(message)] : []));
};

const describeSpecSecurity = (
  security: OperationSecurity | null | undefined,
  authorizers: Record<string, unknown>,
  hasGatewaySettings: boolean,
  apiKeyRequired: boolean,
): UIElement[] => {
  const fromSpec = mutedText("Authorizer from the spec's security");
  if (!security) return [fromSpec];
  const requirements = security.requirements ?? [];
  const isOpen = chooseRequirement(requirements, {
    apiType: 'rest',
    isConfigured: (name) => Object.hasOwn(authorizers, name),
    specSchemes: security.schemes,
  }).outcome === 'open';
  if (isOpen) return [mutedText(`No security required by the spec${apiKeyRequired ? '' : ': open'}`)];
  // Without settings the API may never be exported, only used to sign requests.
  return [fromSpec, ...(hasGatewaySettings ? securityWarnings(requirements, security.schemes, authorizers) : [])];
};

const describeAuthorizer = (
  { settings, origins }: MergedSettings,
  apiAuthorizers: unknown,
  security: OperationSecurity | null | undefined,
  hasGatewaySettings: boolean,
): UIElement[] => {
  const { authorizer } = settings;
  const authorizers = isRecord(apiAuthorizers) ? apiAuthorizers : {};
  if (!authorizer) return describeSpecSecurity(security, authorizers, hasGatewaySettings, Boolean(settings.apiKeyRequired));
  const authorizerBadge =
    authorizer === 'none' ? badge('Open', 'warning') : badge(authorizer === 'iam' ? 'IAM' : authorizer, 'info');
  // No environment is selected here, and one may define the entry.
  const missingEntry = isMissingAuthorizer(authorizer, authorizers)
    ? [warningBanner(
      `No "${authorizer}" entry in the API's authorizers: an export for API Gateway will refuse this operation `
        + 'unless its environment defines one',
    )]
    : [];
  return [authorizerBadge, ...originText(origins.authorizer), ...missingEntry];
};

const describeApiKey = ({ settings }: MergedSettings): UIElement[] =>
  settings.apiKeyRequired ? [mutedText('API key required (REST only)')] : [];

const render = ({ target, value, pluginConfig, security }: UIContext<'operation.sidebar'>): UIElement[] => {
  const apiValue = pluginConfig.api(target.api);
  const merged = mergeSettings(apiValue, pluginConfig.resource(target.api, target.resource), value);
  const apiSettings = readFields(apiValue, configSchema.perApi);
  const hasGatewaySettings = Object.keys(apiSettings).length > 0 || Object.keys(merged.settings).length > 0;
  return [
    ...describeIntegration(merged, hasGatewaySettings),
    ...describeTarget(merged),
    ...describeAuthorizer(merged, apiSettings.authorizers, security, hasGatewaySettings),
    ...describeApiKey(merged),
    ...EDITED_KEYS.map((key): UIElement => ({ type: 'field', key })),
  ];
};

export const operationSidebar = {
  slot: 'operation.sidebar',
  label: 'API Gateway',
  render,
} satisfies UIContribution;
