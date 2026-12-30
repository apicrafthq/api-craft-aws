import type { MiddlewareModule, PluginBeforeRequestContext } from '@apicrafthq/plugin-sdk';
import { readFields } from '../config/mergeSettings';
import { configSchema } from '../config/schemas';
import type { EnvironmentSettings } from '../config/types';
import { resolveRegion } from './region';
import { signRequest, type SigningScope } from './signRequest';

export interface SigV4Options {
  region?: string;
  service: string;
}

type ReadVariable = (name: string) => string;

const readCredentials = (read: ReadVariable, hasEnvironment: boolean): SigningScope['credentials'] => {
  const accessKeyId = read('AWS_ACCESS_KEY_ID');
  const secretAccessKey = read('AWS_SECRET_ACCESS_KEY');
  const sessionToken = read('AWS_SESSION_TOKEN');
  const missing = [
    ...(accessKeyId ? [] : ['AWS_ACCESS_KEY_ID']),
    ...(secretAccessKey ? [] : ['AWS_SECRET_ACCESS_KEY']),
  ];
  if (missing.length > 0) {
    const names = missing.join(' and ');
    throw new Error(hasEnvironment
      ? `Set ${names} in this environment (as a secret) to sign requests`
      : `Select an environment that holds ${names} (as a secret) to sign requests`);
  }
  return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
};

const readRegionSetting = ({ target, pluginConfig }: PluginBeforeRequestContext<SigV4Options>): string => {
  if (!target.environment) return '';
  const value = pluginConfig.environment(target.api, target.environment);
  const settings: EnvironmentSettings = readFields(value, configSchema.perEnvironment);
  const region = settings.region?.trim() ?? '';
  // A placeholder such as ${AWS::Region} is only resolved at import.
  return region.includes('${') ? '' : region;
};

const readBody = (context: PluginBeforeRequestContext<SigV4Options>): Uint8Array | undefined => {
  if (context.request.body?.contentType === 'multipart/form-data') throw new Error('A multipart body cannot be signed');
  return context.bodyBytes();
};

const before = async (context: PluginBeforeRequestContext<SigV4Options>): Promise<void> => {
  // API Craft 0.4.0-beta.0 loads this plugin, and would store the signed headers in clear.
  if (!context.maskHeader) {
    throw new Error('The sigv4 middleware needs API Craft 0.4.0-beta.5 (desktop 0.5.0-beta.5) or later');
  }
  const service = context.options.service.trim() || 'execute-api';
  if (service.toLowerCase() === 's3') throw new Error('The sigv4 middleware does not sign S3 requests');
  const read: ReadVariable = (name) => String(context.var(name) ?? '');
  const credentials = readCredentials(read, Boolean(context.target.environment));
  const region = resolveRegion({
    option: context.options.region?.trim(),
    hostname: new URL(context.request.url).hostname,
    setting: readRegionSetting(context),
    variable: read('AWS_REGION'),
  });

  const body = readBody(context);
  const { replacedAuthorization } = await signRequest(context.request, body, { region, service, credentials });
  context.maskHeader('authorization');
  context.maskHeader('x-amz-security-token');
  if (replacedAuthorization) context.logger.warn('The Authorization header was replaced by the SigV4 signature');
};

export const sigv4: MiddlewareModule<SigV4Options> = {
  options: {
    region: {
      type: 'string',
      title: 'Region',
      description: 'Signing region; when empty, from the host name, the environment settings or AWS_REGION.',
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
