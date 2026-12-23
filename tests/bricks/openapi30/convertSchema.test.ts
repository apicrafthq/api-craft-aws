import { describe, expect, it } from 'vitest';
import { convertSchema } from '../../../src/bricks/openapi30/convertSchema';
import { createReport } from '../../../src/bricks/openapi30/report';
import { recordingLogger } from '../../support/fakeContext';

const convert = (schema: unknown) => {
  const report = createReport();
  const logger = recordingLogger();
  const result = convertSchema(schema, 'schema', report);
  report.log(logger);
  return { result, warnings: logger.entries.map((entry) => entry.message) };
};

const converted = (schema: unknown) => convert(schema).result;

describe('types and null', () => {
  it('turns a nullable type list into nullable', () => {
    expect(converted({ type: ['string', 'null'] })).toEqual({ type: 'string', nullable: true });
    expect(converted({ type: ['string'] })).toEqual({ type: 'string' });
  });

  it('turns several types into anyOf', () => {
    expect(converted({ type: ['string', 'integer'] })).toEqual({ anyOf: [{ type: 'string' }, { type: 'integer' }] });
    expect(converted({ type: ['array', 'object', 'null'] })).toEqual({
      anyOf: [
        { type: 'array', items: {}, nullable: true },
        { type: 'object', nullable: true },
      ],
    });
  });

  it('keeps an existing anyOf next to several types', () => {
    expect(converted({ type: ['string', 'integer'], anyOf: [{ minLength: 1 }] })).toEqual({
      anyOf: [{ minLength: 1 }],
      allOf: [{ anyOf: [{ type: 'string' }, { type: 'integer' }] }],
    });
  });

  it.each(['anyOf', 'oneOf'])('keeps null accepted by the null branch of %s', (keyword) => {
    expect(converted({ [keyword]: [{ $ref: '#/components/schemas/User' }, { type: 'null' }] })).toEqual({
      [keyword]: [{ $ref: '#/components/schemas/User' }, { type: 'string', nullable: true, enum: [null] }],
      nullable: true,
    });
  });

  it('keeps a schema that only accepts null', () => {
    const onlyNull = { type: 'string', nullable: true, enum: [null] };
    expect(converted({ type: 'null' })).toEqual(onlyNull);
    expect(converted({ const: null })).toEqual(onlyNull);
    expect(converted({ anyOf: [{ type: 'null' }] })).toEqual({ anyOf: [onlyNull], nullable: true });
  });

  it('does not add null to a typed parent', () => {
    expect(converted({ type: 'string', anyOf: [{ type: 'null' }, { minLength: 1 }] })).not.toHaveProperty('nullable');
  });
});

describe('keywords', () => {
  it('turns const into a one-value enum', () => {
    expect(converted({ type: 'string', const: 'dog' })).toEqual({ type: 'string', enum: ['dog'] });
  });

  it('turns examples into example', () => {
    expect(converted({ examples: ['doggie', 'rex'] })).toEqual({ example: 'doggie' });
    expect(converted({ example: 'rex', examples: ['doggie'] })).toEqual({ example: 'rex' });
  });

  it('turns numeric exclusive bounds into bound and boolean', () => {
    expect(converted({ exclusiveMinimum: 0, exclusiveMaximum: 10 })).toEqual({
      minimum: 0,
      exclusiveMinimum: true,
      maximum: 10,
      exclusiveMaximum: true,
    });
    expect(converted({ minimum: 5, exclusiveMinimum: 0 })).toEqual({ minimum: 5 });
    expect(converted({ maximum: 20, exclusiveMaximum: 10 })).toEqual({ maximum: 10, exclusiveMaximum: true });
  });

  it('wraps a $ref with siblings in allOf', () => {
    const reference = '#/components/schemas/Category';
    expect(converted({ $ref: reference, description: 'Kind' })).toEqual({
      description: 'Kind',
      allOf: [{ $ref: reference }],
    });
    expect(converted({ $ref: reference })).toEqual({ $ref: reference });
    expect(converted({ $ref: reference, $comment: 'note' })).toEqual({ $ref: reference });
  });

  it('turns base64 content into format byte', () => {
    expect(converted({ type: 'string', contentEncoding: 'base64' })).toEqual({ type: 'string', format: 'byte' });
    expect(convert({ contentEncoding: 'base32' }).warnings).toHaveLength(1);
  });

  it('replaces boolean schemas, except in additionalProperties', () => {
    expect(converted({ properties: { any: true, none: false }, additionalProperties: false })).toEqual({
      properties: { any: {}, none: { not: {} } },
      additionalProperties: false,
    });
  });

  it.each([{}, { items: true }, { maxItems: 3 }])('leaves an open tuple unrestricted: %o', (rest) => {
    const { result, warnings } = convert({ prefixItems: [{ type: 'string' }, { type: 'integer' }], ...rest });
    expect(result).toMatchObject({ items: {} });
    expect((result as { items: object }).items).toEqual({});
    expect(warnings).toEqual([expect.stringContaining('positions are lost')]);
  });

  it('turns a closed tuple into items.anyOf', () => {
    const prefixItems = [{ type: 'string' }];
    expect(converted({ prefixItems, items: { type: 'boolean' } })).toEqual({
      items: { anyOf: [{ type: 'string' }, { type: 'boolean' }] },
    });
    expect(converted({ prefixItems, items: false })).toEqual({ items: { anyOf: [{ type: 'string' }] } });
    expect(converted({ prefixItems, maxItems: 1 })).toEqual({ maxItems: 1, items: { anyOf: [{ type: 'string' }] } });
    expect(convert({ prefixItems, items: false }).warnings).toHaveLength(1);
  });

  it('ignores an empty prefixItems', () => {
    expect(convert({ prefixItems: [] })).toEqual({ result: {}, warnings: [] });
    expect(converted({ prefixItems: [], items: { type: 'string' } })).toEqual({ items: { type: 'string' } });
  });

  it.each([false, { type: 'integer' }])('drops additionalProperties %o with patternProperties', (additionalProperties) => {
    expect(converted({ patternProperties: { '^x-': { type: 'string' } }, additionalProperties })).toEqual({});
  });

  it.each([
    { contains: { type: 'string' } },
    { type: 'object', properties: { a: { type: 'string', propertyNames: {} } } },
    { prefixItems: [{ type: 'string' }] },
    { not: { if: {} } },
  ])('drops a not that would refuse more: %o', (negated) => {
    const { result, warnings } = convert({ type: 'object', not: negated });
    expect(result).toEqual({ type: 'object' });
    expect(warnings.some((warning) => warning.startsWith('Removed not'))).toBe(true);
  });

  it.each([false, true, {}, { type: ['string', 'null'] }, { const: 'a' }])('keeps an exact not: %o', (negated) => {
    const { result, warnings } = convert({ not: negated });
    expect(result).toHaveProperty('not');
    expect(warnings).toEqual([]);
  });

  it('turns a oneOf with a loosened branch into anyOf', () => {
    const branches = [{ type: 'object', unevaluatedProperties: false }, { type: 'object' }];
    const { result, warnings } = convert({ oneOf: branches, anyOf: [{ minProperties: 1 }] });
    expect(result).toEqual({ anyOf: [{ minProperties: 1 }], allOf: [{ anyOf: [{ type: 'object' }, { type: 'object' }] }] });
    expect(warnings.some((warning) => warning.startsWith('Replaced oneOf'))).toBe(true);
    expect(converted({ oneOf: [{ type: ['string', 'null'] }, { const: 1 }] })).toHaveProperty('oneOf');
  });

  it.each([
    [
      { oneOf: [{ type: 'string', nullable: true }, { type: 'null' }] },
      { oneOf: [{ type: 'string' }, { type: 'string', nullable: true, enum: [null] }], nullable: true },
    ],
    [{ not: { type: 'object', nullable: true } }, { not: { type: 'object' } }],
  ])('drops a leftover nullable without loosening: %o', (schema, expected) => {
    const { result, warnings } = convert(schema);
    expect(result).toEqual(expected);
    expect(warnings).toEqual([expect.stringContaining('Removed nullable')]);
  });

  it('keeps the nullable the conversion writes', () => {
    expect(converted({ type: ['string', 'null'], nullable: false })).toEqual({ type: 'string', nullable: true });
    expect(converted({ oneOf: [{ type: 'string' }, { type: 'null' }], nullable: true })).toEqual({
      oneOf: [{ type: 'string' }, { type: 'string', nullable: true, enum: [null] }],
      nullable: true,
    });
  });

  it('keeps the positions of allOf next to a $ref', () => {
    const reference = '#/components/schemas/Pet';
    expect(converted({ $ref: reference, allOf: [{ type: 'object' }] })).toEqual({
      allOf: [{ type: 'object' }, { $ref: reference }],
    });
  });

  it('adds what 3.0 requires', () => {
    expect(converted({ type: 'array', required: [] })).toEqual({ type: 'array', items: {} });
  });

  it('removes unsupported keywords with one warning per kind', () => {
    const { result, warnings } = convert({
      type: 'object',
      if: {},
      then: {},
      else: {},
      patternProperties: {},
      additionalProperties: false,
      unevaluatedProperties: false,
      unevaluatedItems: false,
      contains: {},
      dependentSchemas: {},
      propertyNames: {},
      properties: { nested: { propertyNames: {} } },
      'x-kept': { const: 1 },
    });
    expect(result).toEqual({ type: 'object', properties: { nested: {} }, 'x-kept': { const: 1 } });
    expect(warnings.map((warning) => warning.split(':')[0])).toEqual([
      'Removed if/then/else',
      'Removed patternProperties',
      'Removed unevaluated*',
      'Removed contains',
      'Removed dependentSchemas',
      'Removed propertyNames',
    ]);
    expect(warnings.at(-1)).toContain('(2 locations: schema, schema.properties.nested)');
  });

  it.each(['#/$defs/Pet', '#/components/schemas/Pet/$defs/Name', '#/components/pathItems/Pet', '#pet'])(
    'refuses the reference %s',
    (reference) => {
      expect(() => converted({ $ref: reference })).toThrow(reference);
      expect(() => converted({ discriminator: { propertyName: 'kind', mapping: { pet: reference } } })).toThrow(reference);
    },
  );
});

describe('names and data', () => {
  it('treats property names as names', () => {
    const properties = { const: { type: 'string' }, examples: { type: 'string' }, 'x-id': { const: 1 } };
    expect(converted({ properties, required: ['const'] })).toEqual({
      properties: { const: { type: 'string' }, examples: { type: 'string' }, 'x-id': { enum: [1] } },
      required: ['const'],
    });
  });

  it('leaves the values of example, default and enum alone', () => {
    const data = { const: 1, type: ['a', 'null'], $ref: '#/$defs/x' };
    expect(converted({ example: data, default: data, enum: [data] })).toEqual({
      example: data,
      default: data,
      enum: [data],
    });
    expect(converted({ const: data })).toEqual({ enum: [data] });
    expect(converted({ examples: [data] })).toEqual({ example: data });
  });
});
