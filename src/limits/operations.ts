import type { OpenAPIDocument, OpenAPIHttpMethod, OpenAPIOperation } from '@apicrafthq/plugin-sdk';
import { isRecord } from '../config/mergeSettings';

const HTTP_METHODS: OpenAPIHttpMethod[] = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

export interface ListedOperation {
  method: OpenAPIHttpMethod | 'any';
  operation: OpenAPIOperation;
  location: string;
}

export const listPaths = (spec: OpenAPIDocument): string[] =>
  Object.keys(spec.paths ?? {}).filter((path) => path.startsWith('/'));

export const listOperations = (spec: OpenAPIDocument): ListedOperation[] =>
  listPaths(spec).flatMap((path) => {
    const pathItem = spec.paths?.[path];
    const anyMethod = pathItem?.['x-amazon-apigateway-any-method'];
    return [
      ...HTTP_METHODS.map((method) => ({ method, operation: pathItem?.[method] })),
      { method: 'any' as const, operation: isRecord(anyMethod) ? (anyMethod as OpenAPIOperation) : undefined },
    ].flatMap(({ method, operation }) =>
      operation ? [{ method, operation, location: `${method.toUpperCase()} ${path}` }] : [],
    );
  });
