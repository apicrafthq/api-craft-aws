import type { MiddlewareModule } from '@apicrafthq/plugin-sdk';

export interface SigV4Options {
  region?: string;
  service: string;
}

export const sigv4: MiddlewareModule<SigV4Options> = {
  options: {
    region: {
      type: 'string',
      title: 'Region',
      description: 'Signing region; read from the host name or AWS_REGION when empty.',
    },
    service: {
      type: 'string',
      title: 'Service',
      description: 'Signing name of the AWS service.',
      default: 'execute-api',
    },
  },
  before: () => {
    throw new Error('Not implemented');
  },
};
