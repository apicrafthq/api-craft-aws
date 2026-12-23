import type { ApiConfigPreset } from '@apicrafthq/plugin-sdk';

export const configPresets: Record<string, ApiConfigPreset> = {
  'iam-auth': {
    defaults: {
      middlewares: {
        before: [{ plugin: 'aws', exportName: 'sigv4', options: { service: 'execute-api' } }],
      },
    },
  },
};
