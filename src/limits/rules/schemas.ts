import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import type { Problem } from '../../support/problems';
import type { LimitOptions } from '../checkLimits';
import { groupedProblem } from '../problem';
import { walkDocument } from '../walkDocument';

const UNSUPPORTED_KEYWORDS = ['discriminator', 'nullable', 'example', 'readOnly', 'default', 'exclusiveMinimum'];
const UNSUPPORTED_FORMATS = ['int32', 'int64', 'decimal'];

export const checkSchemas = (spec: OpenAPIDocument, { apiType }: LimitOptions): Problem[] => {
  if (apiType !== 'rest') return [];
  const found = new Set<string>();
  const locations: string[] = [];
  walkDocument(spec, ({ value, pointer, isSchema }) => {
    if (!isSchema) return;
    const keywords = UNSUPPORTED_KEYWORDS.filter((keyword) => Object.hasOwn(value, keyword));
    if (typeof value.format === 'string' && UNSUPPORTED_FORMATS.includes(value.format)) {
      keywords.push(`format ${value.format}`);
    }
    if (keywords.length === 0) return;
    keywords.forEach((keyword) => found.add(keyword));
    locations.push(`${pointer} (${keywords.join(', ')})`);
  });
  const modelNames = Object.keys(spec.components?.schemas ?? {}).filter((name) => !/^[A-Za-z0-9]+$/.test(name));
  return [
    ...groupedProblem(
      'model-name',
      'warning',
      'A REST API model name is letters and digits only: rename these schemas',
      modelNames,
    ),
    ...groupedProblem(
      'schema-keywords',
      'warning',
      `REST APIs do not support ${[...found].join(', ')} in schemas: remove them, or expect the import to ignore them, or to fail when you give the AWS CLI its --fail-on-warnings flag`,
      locations,
    ),
  ];
};
