import type { PluginBrick } from '@apicrafthq/plugin-sdk';
import { reportWarning } from '../../support/reportWarning';
import { convertDocument } from './convertDocument';
import { createReport } from './report';

export const openapi30: PluginBrick = {
  transform: (spec, context) => {
    if (/^3\.0(\.|$)/.test(spec.openapi)) return spec;
    if (!/^3\.1(\.|$)/.test(spec.openapi)) {
      throw new Error(`openapi-30 only accepts OpenAPI 3.0 or 3.1, not "${spec.openapi}"`);
    }
    const report = createReport(spec);
    const converted = convertDocument(spec, report);
    report.publish((message) => reportWarning(context, message));
    return converted;
  },
};
