import type { ExportStepContext } from '@apicrafthq/plugin-sdk';

export const reportWarning = (context: ExportStepContext<any>, message: string): void => {
  // API Craft 0.4.0-beta.0 has no `report`.
  if (context.report) context.report({ severity: 'warning', message });
  else context.logger.warn(message);
};
