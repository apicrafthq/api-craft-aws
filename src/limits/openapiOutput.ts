import type { OutputKind } from '@apicrafthq/plugin-sdk';
import { apiTypeOption, maxResourcesOption } from '../config/schemas';
import type { GatewayType } from '../config/types';

export interface OpenapiOutputOptions {
  apiType: GatewayType;
  format: 'json' | 'yaml';
  maxResources: number;
}

export const openapiOutput: OutputKind<OpenapiOutputOptions, 'each'> = {
  inputs: 'each',
  artifactKind: 'file',
  optionsSchema: {
    apiType: apiTypeOption,
    format: {
      type: 'string',
      title: 'Format',
      description: 'Format of the definition file.',
      enum: ['json', 'yaml'],
      default: 'json',
    },
    maxResources: maxResourcesOption,
  },
  inspect: async () => {
    throw new Error('Not implemented');
  },
  produce: async () => {
    throw new Error('Not implemented');
  },
};
