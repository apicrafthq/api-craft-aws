import type { ExportProfilePreset } from '@apicrafthq/plugin-sdk';
import type { GatewayType } from '../config/types';

const gatewayPreset = (apiType: GatewayType): ExportProfilePreset => ({
  version: 1,
  params: {
    environment: { description: 'Environment whose API Gateway settings apply', default: '' },
  },
  transforms: [
    { use: 'builtin:select' },
    { use: 'aws:openapi-30' },
    { use: 'aws:integrations', options: { apiType, environment: '{{params.environment}}' } },
    { use: 'aws:authorizers', options: { apiType, environment: '{{params.environment}}' } },
  ],
  output: {
    kind: 'aws:openapi',
    apiType,
    format: 'json',
    destination: { type: 'path', path: `./dist/${apiType}-api.json` },
  },
});

export const exportPresets: Record<string, ExportProfilePreset> = {
  'rest-api': gatewayPreset('rest'),
  'http-api': gatewayPreset('http'),
};
