import type { OpenAPISchemaObject, OpenAPISecurityRequirement } from '@apicrafthq/plugin-sdk';
import { isRecord } from '../../config/mergeSettings';
import type { GatewayOperation, GatewaySettings, GatewayType } from '../../config/types';
import {
  API_KEY_SCHEME_NAME,
  IAM_SCHEME_NAME,
  apiKeyScheme,
  authorizerScheme,
  iamScheme,
  isNativeApiKey,
} from './schemes';

export interface SchemeUse {
  name: string;
  scopes: string[];
  definition: OpenAPISchemaObject;
  /** How the gateway checks scopes: any one of them, or none at all. */
  scopeCheck?: 'any' | 'none';
}

export interface SelectionWarning {
  message: string;
  location: string;
}

export interface SecuritySelection {
  /** The schemes of the single requirement to write; empty for an open operation. */
  uses: SchemeUse[];
  warnings: SelectionWarning[];
}

export interface SelectionContext {
  apiType: GatewayType;
  gateway: GatewaySettings;
  rootSecurity: unknown;
  specSchemes: Record<string, unknown>;
}

const readAlternatives = (security: unknown, subject: string): OpenAPISecurityRequirement[] => {
  if (security === undefined) return [];
  const isRequirement = (value: unknown): boolean =>
    isRecord(value)
    && Object.values(value).every((scopes) => Array.isArray(scopes) && scopes.every((scope) => typeof scope === 'string'));
  if (!Array.isArray(security) || !security.every(isRequirement)) {
    throw new Error(`${subject}: "security" must be a list of requirements, each giving a list of scopes per scheme`);
  }
  return security as OpenAPISecurityRequirement[];
};

export const isMissingAuthorizer = (setting: string, authorizers: Record<string, unknown>): boolean =>
  setting !== 'none' && setting !== 'iam' && !Object.hasOwn(authorizers, setting);

export const quote = (names: string[]): string => names.map((name) => `"${name}"`).join(', ');

export interface RequirementContext {
  apiType: GatewayType;
  isConfigured: (name: string) => boolean;
  specSchemes: Record<string, unknown>;
}

export type RequirementChoice =
  | { outcome: 'open' }
  | { outcome: 'chosen'; requirement: OpenAPISecurityRequirement }
  | { outcome: 'missing'; names: string[] }
  | { outcome: 'together'; names: string[] };

const isNativeRequirement = (name: string, { apiType, isConfigured, specSchemes }: RequirementContext): boolean =>
  apiType === 'rest' && !isConfigured(name) && Object.hasOwn(specSchemes, name) && isNativeApiKey(specSchemes[name]);

export const chooseRequirement = (
  alternatives: OpenAPISecurityRequirement[],
  context: RequirementContext,
): RequirementChoice => {
  if (alternatives.every((requirement) => Object.keys(requirement).length === 0)) return { outcome: 'open' };

  const { apiType, isConfigured } = context;
  const isNative = (name: string): boolean => isNativeRequirement(name, context);
  const isUsable = (requirement: OpenAPISecurityRequirement): boolean => {
    const names = Object.keys(requirement);
    if (names.length === 0) return false;
    if (apiType === 'http') return names.length === 1 && isConfigured(names[0]!);
    return names.every((name) => isConfigured(name) || isNative(name)) && names.filter(isConfigured).length <= 1;
  };
  const usable = alternatives.filter(isUsable);
  const chosen = usable.find((requirement) => Object.keys(requirement).some(isConfigured)) ?? usable[0];
  if (chosen) return { outcome: 'chosen', requirement: chosen };

  const names = [...new Set(alternatives.flatMap((requirement) => Object.keys(requirement)))];
  const missing = names.filter((name) => !isConfigured(name) && !isNative(name));
  return missing.length > 0 ? { outcome: 'missing', names: missing } : { outcome: 'together', names };
};

/** Why the spec's security stops an export; `missing` names the authorizers that each lift the refusal on their own. */
export const findRefusal = (
  alternatives: OpenAPISecurityRequirement[],
  context: RequirementContext,
): { outcome: 'missing'; names: string[] } | { outcome: 'together' } | undefined => {
  const choice = chooseRequirement(alternatives, context);
  if (choice.outcome === 'open' || choice.outcome === 'chosen') return undefined;
  const names = choice.names.filter((added) => chooseRequirement(alternatives, {
    ...context,
    isConfigured: (name) => name === added || context.isConfigured(name),
  }).outcome === 'chosen');
  return names.length > 0 ? { outcome: 'missing', names } : { outcome: 'together' };
};

export const selectSecurity = (
  { method, path, operation, settings }: GatewayOperation,
  { apiType, gateway, rootSecurity, specSchemes }: SelectionContext,
): SecuritySelection => {
  const location = `${method.toUpperCase()} ${path}`;
  const alternatives = readAlternatives(operation.security ?? rootSecurity, location);
  const isConfigured = (name: string): boolean => Object.hasOwn(gateway.authorizers, name);
  const requirementContext: RequirementContext = { apiType, isConfigured, specSchemes };
  const isNative = (name: string): boolean => isNativeRequirement(name, requirementContext);

  const useAuthorizer = (name: string, scopes: string[]): SchemeUse => {
    const authorizer = gateway.authorizers[name]!;
    const definition = authorizerScheme(name, authorizer, apiType, gateway.environment);
    return authorizer.type === 'lambda'
      ? { name, scopes: [], definition, scopeCheck: 'none' }
      : { name, scopes: [...scopes], definition, scopeCheck: 'any' };
  };

  const useNative = (name: string): SchemeUse =>
    ({ name, scopes: [], definition: specSchemes[name] as OpenAPISchemaObject });

  const scopeWarnings = (uses: SchemeUse[], requiredScopes: string[]): SelectionWarning[] => {
    const warnings = uses
      .filter(({ scopeCheck, scopes }) => scopeCheck === 'any' && scopes.length > 1)
      .map(({ scopes }) => ({
        message: 'API Gateway accepts a token holding any one of the scopes, while OpenAPI requires all of them',
        location: `${location} (${scopes.join(', ')})`,
      }));
    if (requiredScopes.length > 0 && uses.some(({ scopeCheck }) => scopeCheck === 'none')) {
      warnings.push({
        message: 'A Lambda authorizer or IAM does not check scopes: the function or the IAM policy must check them',
        location: `${location} (${requiredScopes.join(', ')})`,
      });
    }
    return warnings;
  };

  const scopesOf = (requirements: OpenAPISecurityRequirement[], names?: string[]): string[] =>
    [...new Set(requirements.flatMap((requirement) =>
      Object.entries(requirement).flatMap(([name, scopes]) => (!names || names.includes(name) ? scopes : []))))];

  const selectFromSettings = (setting: string): SecuritySelection => {
    if (setting === 'none') return { uses: [], warnings: [] };
    if (isMissingAuthorizer(setting, gateway.authorizers)) {
      throw new Error(`${location}: authorizer "${setting}" is not configured in the API or the environment`);
    }
    const schemeName = setting === 'iam' ? IAM_SCHEME_NAME : setting;
    const mention = alternatives.find((requirement) => Object.hasOwn(requirement, schemeName));
    // Without a requirement naming it, the setting replaces every alternative.
    const replaced = mention ? [mention] : alternatives;
    const use: SchemeUse = setting === 'iam'
      ? { name: schemeName, scopes: [], definition: iamScheme(), scopeCheck: 'none' }
      : useAuthorizer(setting, mention?.[setting] ?? []);

    const others = [...new Set(replaced.flatMap((requirement) => Object.keys(requirement)))]
      .filter((name) => name !== schemeName);
    const kept = others.filter((name) => isNative(name) && replaced.every((requirement) => Object.hasOwn(requirement, name)));
    const dropped = others.filter((name) => !kept.includes(name) && !(settings.apiKeyRequired && isNative(name)));

    const warnings = scopeWarnings([use], scopesOf(replaced));
    if (dropped.length > 0) {
      const described = dropped.map((name) => {
        const scopes = scopesOf(replaced, [name]);
        return scopes.length > 0 ? `"${name}" (${scopes.join(', ')})` : `"${name}"`;
      });
      warnings.push({
        message: 'The "authorizer" setting drops security the spec requires',
        location: `${location} drops ${described.join(', ')}`,
      });
    }
    return { uses: [use, ...kept.map(useNative)], warnings };
  };

  const selectFromSpec = (): SecuritySelection => {
    const choice = chooseRequirement(alternatives, requirementContext);
    if (choice.outcome === 'open') return { uses: [], warnings: [] };
    if (choice.outcome === 'missing') {
      throw new Error(
        `${location} requires ${quote(choice.names)}, without a configured authorizer: add one of that name to the authorizers, `
        + 'or set "authorizer" to a configured name, "iam" or "none"',
      );
    }
    if (choice.outcome === 'together') {
      throw new Error(`${location} requires ${quote(choice.names)} together: API Gateway applies a single authorizer per operation`);
    }
    const chosen = choice.requirement;

    const uses = Object.entries(chosen).map(([name, scopes]) =>
      (isConfigured(name) ? useAuthorizer(name, scopes) : useNative(name)));
    const warnings = scopeWarnings(uses, scopesOf([chosen], Object.keys(chosen).filter(isConfigured)));
    if (alternatives.length > 1) {
      warnings.push({
        message: 'API Gateway applies a single security requirement, the other alternatives are dropped',
        location: `${location} keeps ${quote(Object.keys(chosen))}`,
      });
    }
    return { uses, warnings };
  };

  const selection = settings.authorizer === undefined ? selectFromSpec() : selectFromSettings(settings.authorizer);
  if (!settings.apiKeyRequired) return selection;
  if (apiType === 'http') throw new Error(`${location}: "apiKeyRequired" is available on REST APIs only`);
  if (selection.uses.some(({ definition }) => isNativeApiKey(definition))) return selection;
  const declared = specSchemes[API_KEY_SCHEME_NAME];
  const definition = isNativeApiKey(declared) ? declared : apiKeyScheme();
  return { ...selection, uses: [...selection.uses, { name: API_KEY_SCHEME_NAME, scopes: [], definition }] };
};
