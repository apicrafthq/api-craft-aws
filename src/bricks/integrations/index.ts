import type { PluginBrick } from '@apicrafthq/plugin-sdk';
import { apiTypeOption, environmentOption } from '../../config/schemas';
import type { GatewayType } from '../../config/types';

export interface IntegrationsOptions {
  apiType: GatewayType;
  environment: string;
}

export const integrations: PluginBrick<IntegrationsOptions> = {
  options: { apiType: apiTypeOption, environment: environmentOption },
  transform: () => {
    throw new Error('Not implemented');
  },
};
