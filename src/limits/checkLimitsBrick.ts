import type { PluginBrick } from '@apicrafthq/plugin-sdk';
import { apiTypeOption, maxResourcesOption } from '../config/schemas';
import type { GatewayType } from '../config/types';

export interface CheckLimitsOptions {
  apiType: GatewayType;
  maxResources: number;
  failOnWarnings: boolean;
}

export const checkLimitsBrick: PluginBrick<CheckLimitsOptions> = {
  options: {
    apiType: apiTypeOption,
    maxResources: maxResourcesOption,
    failOnWarnings: {
      type: 'boolean',
      title: 'Fail on warnings',
      description: 'Stops the export on warnings too.',
      default: false,
    },
  },
  transform: () => {
    throw new Error('Not implemented');
  },
};
