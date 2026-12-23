import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import type { Problem } from '../../support/problems';
import type { LimitOptions } from '../checkLimits';
import { groupedProblem } from '../problem';
import { listOperations } from '../operations';

const MAXIMUM_AUTHORIZERS = 10;
const MAXIMUM_SCOPES = 10;

export const checkSecurity = (spec: OpenAPIDocument, { apiType }: LimitOptions): Problem[] => {
  const authorizers = Object.entries(spec.components?.securitySchemes ?? {})
    .filter(([, scheme]) => scheme['x-amazon-apigateway-authorizer'] !== undefined)
    .map(([name]) => name);
  const tooManyAuthorizers = groupedProblem(
    'authorizer-count',
    'warning',
    `The API has ${authorizers.length} authorizers, over the default quota of ${MAXIMUM_AUTHORIZERS}: merge authorizers, or, this quota being adjustable, request an increase`,
    authorizers.length > MAXIMUM_AUTHORIZERS ? authorizers : [],
  );
  if (apiType !== 'http') return tooManyAuthorizers;

  const secured = listOperations(spec).map(({ operation, location }) => ({
    location,
    requirements: operation.security ?? spec.security ?? [],
  }));
  return [
    ...tooManyAuthorizers,
    ...groupedProblem(
      'scope-count',
      'error',
      `An HTTP API route takes at most ${MAXIMUM_SCOPES} scopes: remove scopes from these operations`,
      secured
        .filter(({ requirements }) => new Set(requirements.flatMap(Object.values).flat()).size > MAXIMUM_SCOPES)
        .map(({ location }) => location),
    ),
    ...groupedProblem(
      'security-alternatives',
      'error',
      'An HTTP API route takes one authorizer: keep a single security requirement naming one scheme on these operations',
      secured
        .filter(({ requirements }) =>
          requirements.length > 1 || requirements.some((requirement) => Object.keys(requirement).length > 1))
        .map(({ location }) => location),
    ),
  ];
};
