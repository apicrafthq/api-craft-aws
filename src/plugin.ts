import type { ApiCraftPlugin } from '@apicrafthq/plugin-sdk';
import { authorizers } from './bricks/authorizers';
import { integrations } from './bricks/integrations';
import { openapi30 } from './bricks/openapi30';
import { configSchema } from './config/schemas';
import { checkLimitsBrick } from './limits/checkLimitsBrick';
import { openapiOutput } from './limits/openapiOutput';
import { configPresets } from './presets/config';
import { exportPresets } from './presets/exports';
import { sigv4 } from './sigv4';
import { operationSidebar } from './ui/operationSidebar';

export default {
  bricks: {
    'openapi-30': openapi30,
    integrations,
    authorizers,
    'check-limits': checkLimitsBrick,
  },
  outputs: { openapi: openapiOutput },
  middlewares: { sigv4 },
  presets: { exports: exportPresets, config: configPresets },
  uiContributions: [operationSidebar],
  configSchema,
} satisfies ApiCraftPlugin;
