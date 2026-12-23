import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import type { Problem } from '../../support/problems';
import type { LimitOptions } from '../checkLimits';
import { groupedProblem } from '../problem';
import { walkDocument } from '../walkDocument';

const MAXIMUM_DEFINITION_BYTES = 6 * 1024 * 1024;

const externalReferences = (spec: OpenAPIDocument): string[] => {
  const references: string[] = [];
  walkDocument(spec, ({ value, pointer }) => {
    const reference = value.$ref;
    if (typeof reference === 'string' && !reference.startsWith('#')) references.push(`${pointer} -> ${reference}`);
  });
  return references;
};

export const checkDocument = (spec: OpenAPIDocument, { apiType }: LimitOptions): Problem[] => {
  const problems: Problem[] = [];
  if (!/^3\.0\.\d+$/.test(String(spec.openapi))) {
    problems.push({
      rule: 'openapi-version',
      severity: 'error',
      message: `API Gateway imports OpenAPI 3.0, not ${spec.openapi}: add the aws:openapi-30 step to the profile`,
      locations: [],
    });
  }
  problems.push(...groupedProblem(
    'external-reference',
    'error',
    'API Gateway cannot follow a $ref to another file: move the target into this definition',
    externalReferences(spec),
  ));
  if (apiType !== 'rest') return problems;

  // Measured as the JSON file is written.
  const bytes = Buffer.byteLength(`${JSON.stringify(spec, null, 2)}\n`);
  if (bytes > MAXIMUM_DEFINITION_BYTES) {
    problems.push({
      rule: 'definition-size',
      severity: 'error',
      message: `The definition is ${bytes} bytes as JSON, over the ${MAXIMUM_DEFINITION_BYTES} byte limit of a REST API: remove operations, schemas or examples, or split the API`,
      locations: [],
    });
  }
  if (spec.security && spec.security.length > 0) {
    problems.push({
      rule: 'root-security',
      severity: 'warning',
      message: 'REST APIs ignore the root security: add the aws:authorizers step, or set security on each operation',
      locations: [],
    });
  }
  return problems;
};
