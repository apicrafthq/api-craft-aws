import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import type { Problem } from '../../support/problems';
import type { LimitOptions } from '../checkLimits';
import { groupedProblem } from '../problem';
import { listOperations, listPaths } from '../operations';

const LITERAL_SEGMENT = /^[A-Za-z0-9_\-.,:]*$/;
const PARAMETER_SEGMENT = /^\{[A-Za-z0-9_\-.,:]+\+?\}$/;
const GREEDY_SEGMENT = /^\{[^{}]+\+\}$/;

const segmentsOf = (path: string): string[] => path.split('/').filter((segment) => segment !== '');

const invalidCharacters = (paths: string[]): string[] =>
  paths.filter((path) =>
    segmentsOf(path).some((segment) => !LITERAL_SEGMENT.test(segment) && !PARAMETER_SEGMENT.test(segment)),
  );

const misplacedGreedy = (paths: string[]): string[] =>
  paths.filter((path) => segmentsOf(path).slice(0, -1).some((segment) => GREEDY_SEGMENT.test(segment)));

const siblingParameters = (paths: string[]): string[] => {
  const parameters = new Map<string, Set<string>>();
  for (const path of paths) {
    const segments = segmentsOf(path);
    segments.forEach((segment, index) => {
      if (!segment.startsWith('{') || !segment.endsWith('}')) return;
      const parent = `/${segments.slice(0, index).join('/')}`;
      parameters.set(parent, (parameters.get(parent) ?? new Set()).add(segment));
    });
  }
  return [...parameters]
    .filter(([, names]) => names.size > 1)
    .map(([parent, names]) => `under ${parent}: ${[...names].join(' and ')}`);
};

const countPathNodes = (paths: string[]): number => {
  const nodes = new Set(['/']);
  for (const path of paths) {
    const segments = segmentsOf(path);
    segments.forEach((_segment, index) => nodes.add(`/${segments.slice(0, index + 1).join('/')}`));
  }
  return nodes.size;
};

export const checkPaths = (spec: OpenAPIDocument, { apiType, maxResources }: LimitOptions): Problem[] => {
  const paths = listPaths(spec);
  const operations = listOperations(spec);
  const count = apiType === 'rest' ? countPathNodes(paths) : operations.length;
  const counted = apiType === 'rest' ? 'resources (distinct path nodes, root included)' : 'routes (operations)';
  return [
    ...(apiType === 'rest'
      ? groupedProblem(
        'path-characters',
        'error',
        'A REST API path takes letters, digits and _ - . , : only, and a {parameter} must be a whole segment: rename these paths',
        invalidCharacters(paths),
      )
      : []),
    ...groupedProblem(
      'greedy-position',
      'error',
      'A {name+} parameter is only allowed as the last segment: move it to the end or remove the +',
      misplacedGreedy(paths),
    ),
    ...(apiType === 'rest'
      ? groupedProblem(
        'sibling-parameters',
        'error',
        'A REST API takes one parameter name under a parent path: use the same name in all these paths',
        siblingParameters(paths),
      )
      : []),
    ...(count > maxResources
      ? [{
        rule: 'resource-count',
        severity: 'error' as const,
        message: `The API has ${count} ${counted}, over maxResources (${maxResources}): split the API, or, this quota being adjustable, have AWS raise it and raise maxResources`,
        locations: [],
      }]
      : []),
    ...groupedProblem(
      'unsupported-method',
      'error',
      'API Gateway has no TRACE method: remove these operations',
      operations.filter(({ method }) => method === 'trace').map(({ location }) => location),
    ),
  ];
};
