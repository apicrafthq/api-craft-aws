import type { OpenAPIDocument, OpenAPISchemaObject, PluginBrick } from '@apicrafthq/plugin-sdk';
import { isRecord } from '../../config/mergeSettings';
import { resolveSettings } from '../../config/resolveSettings';
import { apiTypeOption, environmentOption } from '../../config/schemas';
import type { GatewayType } from '../../config/types';
import { describeProblem } from '../../support/problems';
import { reportWarning } from '../../support/reportWarning';
import { selectSecurity, type SchemeUse } from './selectSecurity';

export interface AuthorizersOptions {
  apiType: GatewayType;
  environment: string;
}

// Operations held there would not be visited, yet would lose the root security.
const refuseHiddenOperations = (spec: OpenAPIDocument): void => {
  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    if (!isRecord(pathItem)) continue;
    const key = ['$ref', 'x-amazon-apigateway-any-method'].find((candidate) => Object.hasOwn(pathItem, candidate));
    if (key) throw new Error(`Path ${path}: "${key}" is not supported, its operations cannot be protected`);
  }
};

export const authorizers: PluginBrick<AuthorizersOptions> = {
  options: { apiType: apiTypeOption, environment: environmentOption },
  transform: (spec, context) => {
    refuseHiddenOperations(spec);
    const { apiType, environment } = context.options;
    const gateway = resolveSettings(spec, context, environment);
    const selectionContext = {
      apiType,
      gateway,
      rootSecurity: spec.security,
      specSchemes: spec.components?.securitySchemes ?? {},
    };

    const written = new Map<string, OpenAPISchemaObject>();
    const register = ({ name, definition }: SchemeUse): void => {
      const previous = written.get(name);
      if (previous && JSON.stringify(previous) !== JSON.stringify(definition)) {
        throw new Error(`Two different security schemes are named "${name}": rename the authorizer or the scheme of the spec`);
      }
      written.set(name, definition);
    };

    const warnings = new Map<string, string[]>();
    const paths = { ...spec.paths };
    // Every selection reads the spec as received: operations or path items may be shared objects.
    for (const gatewayOperation of gateway.operations) {
      const { method, path, operation } = gatewayOperation;
      const { uses, warnings: selectionWarnings } = selectSecurity(gatewayOperation, selectionContext);
      uses.forEach(register);
      for (const { message, location } of selectionWarnings) {
        warnings.set(message, [...(warnings.get(message) ?? []), location]);
      }
      const security = uses.length === 0 ? [] : [Object.fromEntries(uses.map(({ name, scopes }) => [name, scopes]))];
      paths[path] = { ...paths[path], [method]: { ...operation, security } };
    }

    for (const [message, locations] of warnings) {
      reportWarning(context, describeProblem({ rule: 'authorizers', severity: 'warning', message, locations }));
    }

    if (spec.paths) spec.paths = paths;
    if (written.size > 0) {
      spec.components = {
        ...spec.components,
        securitySchemes: { ...spec.components?.securitySchemes, ...Object.fromEntries(written) },
      };
    }
    delete spec.security;
    return spec;
  },
};
