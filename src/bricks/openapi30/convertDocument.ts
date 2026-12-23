import type { OpenAPIDocument, OpenAPIHttpMethod } from '@apicrafthq/plugin-sdk';
import { isRecord } from '../../config/mergeSettings';
import { convertSchema } from './convertSchema';
import { checkReference, checkTargets, isReference } from './references';
import type { Report } from './report';

type Node = Record<string, unknown>;
type Convert = (value: unknown, location: string, report: Report) => unknown;

const HTTP_METHODS: OpenAPIHttpMethod[] = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

const mapValues = (value: unknown, location: string, report: Report, convert: Convert): unknown => {
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, convert(entry, `${location}.${key}`, report)]),
  );
};

// For the objects whose keys mix names and `x-` extensions
const mapEntries = (value: unknown, location: string, report: Report, convert: Convert): unknown =>
  mapValues(value, location, report, (entry, entryLocation) =>
    entryLocation.startsWith(`${location}.x-`) ? entry : convert(entry, entryLocation, report),
  );

const mapList = (value: unknown, location: string, report: Report, convert: Convert): unknown =>
  Array.isArray(value) ? value.map((entry, index) => convert(entry, `${location}.${index}`, report)) : value;

const convertFields = (node: Node, location: string, report: Report, fields: Record<string, Convert>): Node =>
  Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      Object.hasOwn(fields, key) ? fields[key](value, `${location}.${key}`, report) : value,
    ]),
  );

/** A Reference Object is checked and loses the 3.1 `summary` and `description` overrides. */
const referable =
  (convert: (node: Node, location: string, report: Report) => Node): Convert =>
  (value, location, report) => {
    if (isReference(value)) {
      checkReference(value.$ref, location, report);
      return { $ref: value.$ref };
    }
    return isRecord(value) ? convert(value, location, report) : value;
  };

const convertHeader: Convert = referable((header, location, report) =>
  convertFields(header, location, report, {
    schema: convertSchema,
    content: convertContent,
    examples: convertExamples,
  }),
);

const convertHeaders: Convert = (value, location, report) => mapValues(value, location, report, convertHeader);

const convertEncoding: Convert = (value, location, report) =>
  mapValues(value, location, report, (encoding, encodingLocation) =>
    isRecord(encoding) ? convertFields(encoding, encodingLocation, report, { headers: convertHeaders }) : encoding,
  );

const convertContent: Convert = (value, location, report) =>
  mapValues(value, location, report, (media, mediaLocation) =>
    isRecord(media)
      ? convertFields(media, mediaLocation, report, {
          schema: convertSchema,
          encoding: convertEncoding,
          examples: convertExamples,
        })
      : media,
  );

const convertExample: Convert = referable((example) => example);

const convertExamples: Convert = (value, location, report) => mapValues(value, location, report, convertExample);

const convertRequestBody: Convert = referable((body, location, report) =>
  convertFields(body, location, report, { content: convertContent }),
);

const convertLink: Convert = referable((link) => link);

const convertResponse: Convert = referable((response, location, report) =>
  convertFields(response, location, report, {
    headers: convertHeaders,
    content: convertContent,
    links: (links, linksLocation) => mapValues(links, linksLocation, report, convertLink),
  }),
);

const convertParameters: Convert = (value, location, report) => mapList(value, location, report, convertHeader);

const convertOperation: Convert = (value, location, report) => {
  if (!isRecord(value)) return value;
  const operation = convertFields(value, location, report, {
    parameters: convertParameters,
    requestBody: convertRequestBody,
    responses: (responses, responsesLocation) => mapEntries(responses, responsesLocation, report, convertResponse),
    callbacks: (callbacks, callbacksLocation) => mapValues(callbacks, callbacksLocation, report, convertCallback),
  });
  if (!isRecord(operation.responses) || Object.keys(operation.responses).length === 0) {
    operation.responses = { default: { description: 'Default response' } };
  }
  return operation;
};

const convertPathItem: Convert = (value, location, report) => {
  if (!isRecord(value)) return value;
  checkReference(value.$ref, location, report);
  return convertFields(value, location, report, {
    parameters: convertParameters,
    ...Object.fromEntries(HTTP_METHODS.map((method) => [method, convertOperation])),
  });
};

const convertCallback: Convert = referable(
  (callback, location, report) => mapEntries(callback, location, report, convertPathItem) as Node,
);

const convertSecuritySchemes: Convert = (value, location, report) => {
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).filter(([name, scheme]) => {
      if (isReference(scheme)) checkReference(scheme.$ref, `${location}.${name}`, report);
      if (!isRecord(scheme) || scheme.type !== 'mutualTLS') return true;
      report.removed('mutualTLS security schemes', `${location}.${name}`);
      return false;
    }),
  );
};

const COMPONENTS: Record<string, Convert> = {
  schemas: convertSchema,
  responses: convertResponse,
  parameters: convertHeader,
  examples: convertExample,
  requestBodies: convertRequestBody,
  headers: convertHeader,
  links: convertLink,
  callbacks: convertCallback,
};

const convertComponents = (components: Node, report: Report): Node => {
  const { pathItems, ...kept } = components;
  if (pathItems !== undefined) report.removed('components.pathItems', 'components.pathItems');
  return convertFields(kept, 'components', report, {
    ...Object.fromEntries(
      Object.entries(COMPONENTS).map(([section, convert]): [string, Convert] => [
        section,
        (value, location) => mapValues(value, location, report, convert),
      ]),
    ),
    securitySchemes: convertSecuritySchemes,
  });
};

const convertInfo = (info: OpenAPIDocument['info'], report: Report): OpenAPIDocument['info'] => {
  const { summary, license, ...kept } = info;
  if (summary !== undefined) report.removed('info.summary', 'info.summary');
  if (license === undefined) return kept;
  const { identifier, ...keptLicense } = license;
  if (identifier !== undefined) report.removed('license.identifier', 'info.license.identifier');
  return { ...kept, license: keptLicense };
};

export const convertDocument = (spec: OpenAPIDocument, report: Report): OpenAPIDocument => {
  const { jsonSchemaDialect, webhooks, info, paths, components, ...kept } = spec;
  if (jsonSchemaDialect !== undefined) report.removed('jsonSchemaDialect', 'jsonSchemaDialect');
  if (webhooks !== undefined) report.removed('webhooks', 'webhooks');
  const converted: OpenAPIDocument = {
    ...kept,
    openapi: '3.0.3',
    info: convertInfo(info, report),
    paths: mapEntries(paths ?? {}, 'paths', report, convertPathItem) as OpenAPIDocument['paths'],
    ...(components && { components: convertComponents(components as Node, report) }),
  };
  checkTargets(converted, report);
  return converted;
};
