import type { UIContext, UIContribution, UIElement, UITone } from '@apicrafthq/plugin-sdk';
import { mergeSettings, readFields, type MergedSettings, type SettingsLevel } from '../config/mergeSettings';
import { configSchema } from '../config/schemas';

const INTEGRATION_NAMES = { lambda: 'Lambda', http: 'HTTP', mock: 'Mock' } as const;

const ORIGIN_TEXTS: Record<SettingsLevel, string> = {
  api: 'From the API',
  resource: 'From the resource',
  operation: 'Set on this operation',
};

const badge = (text: string, tone: UITone): UIElement => ({ type: 'badge', text, tone });
const text = (content: string): UIElement => ({ type: 'text', text: content });
const mutedText = (content: string): UIElement => ({ type: 'text', text: content, muted: true });
const warningBanner = (content: string): UIElement => ({ type: 'banner', text: content, tone: 'warning' });
const originText = (level: SettingsLevel | undefined): UIElement[] => (level ? [mutedText(ORIGIN_TEXTS[level])] : []);

const describeIntegration = ({ settings, origins }: MergedSettings, hasApiSettings: boolean): UIElement[] => {
  if (settings.integration) {
    return [badge(INTEGRATION_NAMES[settings.integration], 'info'), ...originText(origins.integration)];
  }
  if (!hasApiSettings && Object.keys(settings).length === 0) return [mutedText('No API Gateway settings')];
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

const describeAuthorizer = ({ settings, origins }: MergedSettings): UIElement[] => {
  const { authorizer } = settings;
  if (!authorizer) return [mutedText("Authorizer from the spec's security")];
  const authorizerBadge =
    authorizer === 'none' ? badge('Open', 'warning') : badge(authorizer === 'iam' ? 'IAM' : authorizer, 'info');
  return [authorizerBadge, ...originText(origins.authorizer)];
};

const describeApiKey = ({ settings }: MergedSettings): UIElement[] =>
  settings.apiKeyRequired ? [mutedText('API key required (REST only)')] : [];

const render = ({ target, value, pluginConfig }: UIContext<'operation.sidebar'>): UIElement[] => {
  const apiValue = pluginConfig.api(target.api);
  const merged = mergeSettings(apiValue, pluginConfig.resource(target.api, target.resource), value);
  const hasApiSettings = Object.keys(readFields(apiValue, configSchema.perApi)).length > 0;
  return [
    ...describeIntegration(merged, hasApiSettings),
    ...describeTarget(merged),
    ...describeAuthorizer(merged),
    ...describeApiKey(merged),
    { type: 'group', label: 'API Gateway', keys: ['integration', 'functionName', 'backendPath', 'authorizer'] },
  ];
};

export const operationSidebar = {
  slot: 'operation.sidebar',
  label: 'API Gateway',
  render,
} satisfies UIContribution;
