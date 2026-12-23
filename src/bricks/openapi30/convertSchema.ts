import { isRecord } from '../../config/mergeSettings';
import { checkReference, resolveReference } from './references';
import { createReport, type Probe, type Report } from './report';

type Schema = Record<string, unknown>;

const KEPT_KEYWORDS = new Set([
  '$ref', 'additionalProperties', 'allOf', 'anyOf', 'default', 'deprecated', 'description', 'discriminator', 'enum',
  'exclusiveMaximum', 'exclusiveMinimum', 'externalDocs', 'format', 'items', 'maximum', 'maxItems', 'maxLength',
  'maxProperties', 'minimum', 'minItems', 'minLength', 'minProperties', 'multipleOf', 'not', 'oneOf',
  'pattern', 'properties', 'readOnly', 'required', 'title', 'type', 'uniqueItems', 'writeOnly', 'xml', 'example',
]);

const CONVERTED_KEYWORDS = new Set(['const', 'examples', 'contentEncoding', 'prefixItems']);

const removedKind = (keyword: string): string => {
  if (['if', 'then', 'else'].includes(keyword)) return 'if/then/else';
  return keyword.startsWith('unevaluated') ? 'unevaluated*' : keyword;
};

const isNullSchema = (schema: unknown): boolean => {
  if (!isRecord(schema) || schema.$ref !== undefined) return false;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.every((type) => type === 'null')) return true;
  return schema.const === null || (Array.isArray(schema.enum) && schema.enum.length === 1 && schema.enum[0] === null);
};

// `nullable` only works next to a `type`
const allowOnlyNull = (schema: Schema): void => {
  Object.assign(schema, { type: schema.type ?? 'string', nullable: true, enum: [null] });
};

const addConstraint = (schema: Schema, keyword: string, value: unknown): void => {
  if (schema[keyword] === undefined) schema[keyword] = value;
  else schema.allOf = [...((schema.allOf as unknown[] | undefined) ?? []), { [keyword]: value }];
};

const convertBound = (schema: Schema, bound: 'minimum' | 'maximum', exclusive: 'exclusiveMinimum' | 'exclusiveMaximum') => {
  const limit = schema[exclusive];
  if (typeof limit !== 'number') return;
  const inclusive = schema[bound];
  const isInclusiveStricter =
    typeof inclusive === 'number' && (bound === 'minimum' ? inclusive > limit : inclusive < limit);
  if (isInclusiveStricter) {
    delete schema[exclusive];
    return;
  }
  schema[bound] = limit;
  schema[exclusive] = true;
};

const convertType = (schema: Schema): void => {
  const { type } = schema;
  if (type === 'null') {
    delete schema.type;
    allowOnlyNull(schema);
    return;
  }
  if (!Array.isArray(type)) return;
  const types = [...new Set(type.filter((entry) => entry !== 'null'))];
  const acceptsNull = type.includes('null');
  delete schema.type;
  if (types.length === 0) {
    allowOnlyNull(schema);
  } else if (types.length === 1) {
    schema.type = types[0];
    if (acceptsNull) schema.nullable = true;
  } else {
    addConstraint(
      schema,
      'anyOf',
      types.map((entry) => ({
        type: entry,
        ...(entry === 'array' && { items: {} }),
        ...(acceptsNull && { nullable: true }),
      })),
    );
  }
};

const probeSchema = (schema: unknown, root: unknown): Probe => {
  const report = createReport(root, true);
  convertSchema(schema, '', report);
  return { isLossy: report.hasWarnings(), references: [...report.references.keys()] };
};

// Also follows references: a component can lose constraints too
const isLoosened = (schema: unknown, report: Report): boolean => {
  const visited = new Set<string>();
  const leadsToLoss = ({ isLossy, references }: Probe): boolean => isLossy || references.some(follow);
  const follow = (reference: string): boolean => {
    if (report.loose.has(reference)) return true;
    if (report.exact.has(reference) || visited.has(reference)) return false;
    visited.add(reference);
    let probe = report.probes.get(reference);
    if (!probe) {
      probe = probeSchema(resolveReference(report.root, reference), report.root);
      report.probes.set(reference, probe);
    }
    const isLoose = leadsToLoss(probe);
    if (isLoose) report.loose.add(reference);
    return isLoose;
  };
  const isLoose = leadsToLoss(probeSchema(schema, report.root));
  // Inside a cycle, "not found" is only final once the whole walk is over
  if (!isLoose) for (const reference of visited) report.exact.add(reference);
  return isLoose;
};

const convertPrefixItems = (source: Schema, result: Schema, prefix: unknown[], items: unknown[]): void => {
  const isClosedByLength = typeof source.maxItems === 'number' && source.maxItems <= prefix.length;
  const isOpen = (source.items === undefined || source.items === true) && !isClosedByLength;
  const rest = isRecord(source.items) ? [result.items] : [];
  result.items = isOpen ? {} : { anyOf: [...items, ...rest] };
};

export const convertSchema = (schema: unknown, location: string, report: Report): unknown => {
  if (typeof schema === 'boolean') return schema ? {} : { not: {} };
  if (!isRecord(schema)) return schema;

  const convert = (value: unknown, key: string) => convertSchema(value, `${location}.${key}`, report);
  const convertList = (values: unknown[], key: string) => values.map((value, index) => convert(value, `${key}.${index}`));

  const isInexact = (value: unknown) => !report.isProbe && isLoosened(value, report);

  const result: Schema = {};
  let acceptsNull = false;
  let looseOneOf: unknown[] | undefined;

  for (const [keyword, value] of Object.entries(schema)) {
    if (keyword.startsWith('x-')) {
      result[keyword] = value;
    } else if (keyword === 'nullable') {
      // Dropping it loses no constraint, so a probe does not count it
      if (!report.isProbe) report.warn('Removed nullable: OpenAPI 3.1 ignores it, write type: [T, "null"]', location);
    } else if (!KEPT_KEYWORDS.has(keyword)) {
      if (!CONVERTED_KEYWORDS.has(keyword)) report.removed(removedKind(keyword), location);
    } else if (keyword === 'properties' && isRecord(value)) {
      result[keyword] = Object.fromEntries(
        Object.entries(value).map(([name, property]) => [name, convert(property, `properties.${name}`)]),
      );
    } else if (keyword === 'items') {
      result[keyword] = convert(value, keyword);
    } else if (keyword === 'not') {
      const negated = convert(value, keyword);
      if (isInexact(value)) report.warn('Removed not: its schema cannot be converted exactly', location);
      else result[keyword] = negated;
    } else if (keyword === 'additionalProperties') {
      result[keyword] = typeof value === 'boolean' ? value : convert(value, keyword);
    } else if ((keyword === 'anyOf' || keyword === 'oneOf') && Array.isArray(value)) {
      acceptsNull ||= value.some(isNullSchema);
      const branches = convertList(value, keyword);
      // Two branches matching the same value would refuse it
      if (keyword === 'oneOf' && value.some(isInexact)) looseOneOf = branches;
      else result[keyword] = branches;
    } else if (keyword === 'allOf' && Array.isArray(value)) {
      result[keyword] = convertList(value, keyword);
    } else {
      if (keyword === '$ref') checkReference(value, location, report);
      if (keyword === 'discriminator' && isRecord(value) && isRecord(value.mapping)) {
        for (const reference of Object.values(value.mapping)) checkReference(reference, location, report);
      }
      result[keyword] = value;
    }
  }

  if (looseOneOf) {
    addConstraint(result, 'anyOf', looseOneOf);
    report.warn('Replaced oneOf with anyOf: a branch became more permissive', location);
  }
  if (schema.const !== undefined) {
    result.enum = [schema.const];
    if (schema.const === null) allowOnlyNull(result);
  }
  if (Array.isArray(schema.examples) && schema.examples.length > 0 && result.example === undefined) {
    result.example = schema.examples[0];
  }
  if (schema.contentEncoding !== undefined) {
    if (String(schema.contentEncoding).toLowerCase() === 'base64') result.format ??= 'byte';
    else report.removed('contentEncoding', location);
  }
  if (Array.isArray(schema.prefixItems) && schema.prefixItems.length > 0) {
    convertPrefixItems(schema, result, schema.prefixItems, convertList(schema.prefixItems, 'prefixItems'));
    report.warn('Replaced prefixItems: OpenAPI 3.0 has no tuples, so item positions are lost', location);
  }
  // Without the patterns, it would apply to the properties they covered
  if (schema.patternProperties !== undefined) delete result.additionalProperties;
  if (Array.isArray(result.required) && result.required.length === 0) delete result.required;
  convertBound(result, 'minimum', 'exclusiveMinimum');
  convertBound(result, 'maximum', 'exclusiveMaximum');
  if (acceptsNull && schema.type === undefined) result.nullable = true;
  convertType(result);
  if (result.type === 'array') result.items ??= {};

  const { $ref, ...siblings } = result;
  if ($ref === undefined || Object.keys(siblings).length === 0) return result;
  return { ...siblings, allOf: [...((siblings.allOf as unknown[] | undefined) ?? []), { $ref }] };
};
