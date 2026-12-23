import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import type { GatewayOperation } from '../../config/types';

const OPERATION_KEY = 'x-amazon-apigateway-request-validator';
const DEFINITIONS_KEY = 'x-amazon-apigateway-request-validators';

const VALIDATORS = {
  params: { validateRequestBody: false, validateRequestParameters: true },
  body: { validateRequestBody: true, validateRequestParameters: false },
  all: { validateRequestBody: true, validateRequestParameters: true },
};

export const writeRequestValidators = (spec: OpenAPIDocument, operations: GatewayOperation[]): void => {
  const definitions: Record<string, unknown> = {};
  for (const { operation, settings: { requestValidation } } of operations) {
    if (!requestValidation || requestValidation === 'none' || operation[OPERATION_KEY] !== undefined) continue;
    operation[OPERATION_KEY] = requestValidation;
    definitions[requestValidation] = VALIDATORS[requestValidation];
  }
  if (Object.keys(definitions).length === 0) return;
  spec[DEFINITIONS_KEY] = { ...definitions, ...(spec[DEFINITIONS_KEY] as Record<string, unknown> | undefined) };
};
