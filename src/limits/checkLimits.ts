import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import type { GatewayType } from '../config/types';
import type { Problem } from '../support/problems';
import { checkDocument } from './rules/document';
import { checkIntegrations } from './rules/integrations';
import { checkPaths } from './rules/paths';
import { checkSchemas } from './rules/schemas';
import { checkSecurity } from './rules/security';

export interface LimitOptions {
  apiType: GatewayType;
  maxResources: number;
}

export const checkLimits = (spec: OpenAPIDocument, options: LimitOptions): Problem[] =>
  [checkDocument, checkPaths, checkIntegrations, checkSecurity, checkSchemas].flatMap((check) => check(spec, options));

export const limitsTitle = (apiType: GatewayType, api: string): string =>
  `API "${api}" does not pass the API Gateway ${apiType.toUpperCase()} API checks:`;
