import type { MiddlewareModule, PluginBeforeRequestContext } from '@apicrafthq/plugin-sdk';
import { resolveRegion } from './region';
import { signRequest, type SigningScope } from './signRequest';

export interface SigV4Options {
  region?: string;
  service: string;
}

type ReadVariable = (name: string) => string;

const readCredentials = (read: ReadVariable): SigningScope['credentials'] => {
  const accessKeyId = read('AWS_ACCESS_KEY_ID');
  const secretAccessKey = read('AWS_SECRET_ACCESS_KEY');
  const sessionToken = read('AWS_SESSION_TOKEN');
  const missing = [
    ...(accessKeyId ? [] : ['AWS_ACCESS_KEY_ID']),
    ...(secretAccessKey ? [] : ['AWS_SECRET_ACCESS_KEY']),
  ];
  if (missing.length > 0) {
    throw new Error(`Set ${missing.join(' and ')} in this environment (as a secret) to sign requests`);
  }
  return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
};

const before = async (context: PluginBeforeRequestContext<SigV4Options>): Promise<void> => {
  const service = context.options.service.trim() || 'execute-api';
  if (service.toLowerCase() === 's3') throw new Error('The sigv4 middleware does not sign S3 requests');
  const read: ReadVariable = (name) => String(context.var(name) ?? '');
  const credentials = readCredentials(read);
  const region = resolveRegion(context.options.region?.trim(), new URL(context.request.url).hostname, read('AWS_REGION'));

  const { replacedAuthorization } = await signRequest(context.request, { region, service, credentials });
  if (replacedAuthorization) context.logger.warn('The Authorization header was replaced by the SigV4 signature');
};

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
  before,
};
