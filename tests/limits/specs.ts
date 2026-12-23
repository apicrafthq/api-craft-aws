import type { OpenAPIDocument, OpenAPIOperation, OpenAPIPathItem } from '@apicrafthq/plugin-sdk';
import { checkLimits, type LimitOptions } from '../../src/limits/checkLimits';

export const operation = (extra: Partial<OpenAPIOperation> & Record<string, unknown> = {}): OpenAPIOperation => ({
  responses: { '200': { description: 'OK' } },
  'x-amazon-apigateway-integration': { type: 'aws_proxy' },
  ...extra,
});

export const specOf = (extra: Partial<OpenAPIDocument> = {}): OpenAPIDocument => ({
  openapi: '3.0.3',
  info: { title: 'Petstore', version: '1.0.0' },
  paths: { '/pet': { get: operation() } },
  ...extra,
});

export const pathsOf = (...paths: string[]): OpenAPIDocument =>
  specOf({ paths: Object.fromEntries(paths.map((path): [string, OpenAPIPathItem] => [path, { get: operation() }])) });

export const rest: LimitOptions = { apiType: 'rest', maxResources: 300 };
export const http: LimitOptions = { apiType: 'http', maxResources: 300 };

export const problemsOf = (spec: OpenAPIDocument, options: LimitOptions, rule: string) =>
  checkLimits(spec, options).filter((problem) => problem.rule === rule);
