import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { openapi30 } from '../../../src/bricks/openapi30';
import { fakeStepContext, loadFixture } from '../../support/fakeContext';

const run = async (spec: unknown) => {
  const context = fakeStepContext({ spec: spec as OpenAPIDocument });
  const result = await openapi30.transform(spec as OpenAPIDocument, context);
  return { result: result as any, warnings: context.logger.entries.map((entry) => entry.message) };
};

const document = (rest: Record<string, unknown>) => ({
  openapi: '3.1.0',
  info: { title: 'Petstore', version: '1.0.0' },
  ...rest,
});

const nullable = { type: ['string', 'null'] };
const converted = { type: 'string', nullable: true };
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });

describe('openapi-30', () => {
  it('returns a 3.0 document unchanged', async () => {
    const spec = loadFixture('petstore-30');
    const { result, warnings } = await run(spec);
    expect(result).toBe(spec);
    expect(warnings).toEqual([]);
  });

  it.each(['2.0', '3.2.0', undefined])('refuses version %s', async (openapi) => {
    await expect(run(document({ openapi }))).rejects.toThrow('only accepts OpenAPI 3.0 or 3.1');
  });

  it('converts the fixture without changing its input, once', async () => {
    const spec = loadFixture('petstore-31');
    const { result, warnings } = await run(spec);
    expect(spec).toEqual(loadFixture('petstore-31'));
    expect(result.openapi).toBe('3.0.3');
    const text = JSON.stringify(result);
    for (const keyword of ['const', 'examples', 'contentEncoding', 'jsonSchemaDialect', 'webhooks', 'identifier']) {
      expect(text).not.toContain(`"${keyword}":`);
    }
    expect(result.info.summary).toBeUndefined();
    expect(text).not.toMatch(/"type":\[|"type":"null"|"exclusive(Minimum|Maximum)":\d/);
    expect(result.components.schemas.Pet.properties).toMatchObject({
      id: { minimum: 0, exclusiveMinimum: true },
      name: { example: 'doggie' },
      category: { description: 'Category of the pet', allOf: [{ $ref: '#/components/schemas/Category' }] },
      nickname: converted,
      species: { enum: ['dog'] },
      picture: { format: 'byte' },
      owner: { anyOf: [{ $ref: '#/components/schemas/User' }, { type: 'string', nullable: true, enum: [null] }], nullable: true },
    });
    expect(warnings).toHaveLength(4);
    const again = await run(result);
    expect(again.result).toEqual(result);
    expect(again.warnings).toEqual([]);
  });

  it('converts every place holding a schema', async () => {
    const header = { schema: nullable };
    const operation = {
      parameters: [{ name: 'a', in: 'query', ...json(nullable) }],
      requestBody: {
        content: { 'multipart/form-data': { schema: nullable, encoding: { file: { headers: { h: header } } } } },
      },
      responses: { 200: { description: 'ok', headers: { h: header }, ...json(nullable) } },
      callbacks: { done: { '{$request.body#/url}': { post: { requestBody: json(nullable) } } } },
    };
    const { result } = await run(
      document({
        paths: { '/pet': { parameters: [{ name: 'b', in: 'query', schema: nullable }], post: operation } },
        components: {
          parameters: { p: { name: 'c', in: 'query', schema: nullable } },
          headers: { h: header },
          requestBodies: { r: json(nullable) },
          responses: { r: { description: 'ok', ...json(nullable) } },
          callbacks: { c: { '/x': { get: { parameters: [{ name: 'd', in: 'query', schema: nullable }] } } } },
        },
      }),
    );
    const text = JSON.stringify(result);
    expect(text).not.toContain('["string","null"]');
    expect(text.match(/"nullable":true/g)).toHaveLength(12);
    expect(result.paths['/pet'].post.callbacks.done['{$request.body#/url}'].post.responses.default).toBeDefined();
  });

  it('adds paths and default responses', async () => {
    expect((await run(document({}))).result.paths).toEqual({});
    const { result } = await run(document({ paths: { '/pet': { get: {} }, 'x-note': { get: 1 } } }));
    expect(result.paths).toEqual({
      '/pet': { get: { responses: { default: { description: 'Default response' } } } },
      'x-note': { get: 1 },
    });
  });

  it('removes what 3.0 does not have, with one warning per kind', async () => {
    const { result, warnings } = await run(
      document({
        info: { title: 'Petstore', version: '1.0.0', summary: 's', license: { name: 'MIT', identifier: 'MIT' } },
        jsonSchemaDialect: 'dialect',
        webhooks: {},
        security: [{ tls: [] }],
        components: { pathItems: {}, securitySchemes: { tls: { type: 'mutualTLS' } } },
      }),
    );
    expect(result).toEqual({
      openapi: '3.0.3',
      info: { title: 'Petstore', version: '1.0.0', license: { name: 'MIT' } },
      paths: {},
      security: [{ tls: [] }],
      components: { securitySchemes: {} },
    });
    expect(warnings).toHaveLength(6);
    expect(warnings).toContain(
      'Removed mutualTLS security schemes: OpenAPI 3.0 does not support it (1 location: components.securitySchemes.tls)',
    );
  });

  it('strips the overrides of a reference object', async () => {
    const reference = { $ref: '#/components/responses/r', summary: 's', description: 'd' };
    const { result } = await run(document({ paths: { '/pet': { get: { responses: { 200: reference } } } } }));
    expect(result.paths['/pet'].get.responses[200]).toEqual({ $ref: '#/components/responses/r' });
  });

  it.each([
    { paths: { '/pet': { $ref: '#/components/pathItems/pet' } } },
    { paths: { '/pet': { get: { requestBody: json({ $ref: '#/$defs/Pet' }) } } } },
  ])('refuses a reference it cannot keep', async (rest) => {
    await expect(run(document(rest))).rejects.toThrow('Cannot convert to OpenAPI 3.0');
  });

  it('sees what a referenced component loses', async () => {
    const reference = { $ref: '#/components/schemas/Loose' };
    const { result } = await run(
      document({
        components: {
          schemas: {
            Loose: { type: 'object', contains: {}, properties: { next: { not: reference } } },
            Holder: { not: reference },
            Choice: { oneOf: [reference, { type: 'string' }] },
            Exact: { type: 'object', properties: { next: { oneOf: [{ $ref: '#/components/schemas/Exact' }] } } },
          },
        },
      }),
    );
    const { Holder, Choice, Exact } = result.components.schemas;
    expect(Holder).toEqual({});
    expect(Choice).toEqual({ anyOf: [reference, { type: 'string' }] });
    expect(Exact.properties.next).toHaveProperty('oneOf');
  });

  it.each([
    ['A', 'B'],
    ['B', 'A'],
  ])('sees a loss anywhere in a cycle, starting from %s', async (first, second) => {
    const to = (name: string) => ({ $ref: `#/components/schemas/${name}` });
    const { result } = await run(
      document({
        components: {
          schemas: {
            Start: { not: to(first) },
            // B is walked while A is still open, so it only finds its way back
            A: { properties: { next: to('B'), other: to('Loose') } },
            B: { properties: { next: to('A') } },
            Loose: { contains: {} },
            Again: { not: to(second) },
            Clean: { not: to('C') },
            C: { properties: { next: to('D') } },
            D: { properties: { next: to('C') } },
            CleanAgain: { not: to('D') },
          },
        },
      }),
    );
    const { Start, Again, Clean, CleanAgain } = result.components.schemas;
    expect([Start, Again]).toEqual([{}, {}]);
    expect([Clean, CleanAgain]).toEqual([{ not: to('C') }, { not: to('D') }]);
  });

  it.each([
    '#/webhooks/newPet/post/requestBody/content/application~1json/schema',
    '#/components/schemas/Pet/prefixItems/0',
    '#/components/schemas/Pet/patternProperties/a',
    '#/components/schemas/Pet/if',
    '#/components/schemas/Pet/not',
    '#/components/schemas/Pet/oneOf/0',
  ])('refuses a reference to what is gone: %s', async (target) => {
    const Pet = {
      prefixItems: [{}],
      patternProperties: { a: {} },
      if: {},
      not: { contains: {} },
      oneOf: [{ contains: {} }],
    };
    const webhooks = { newPet: { post: { requestBody: json({}) } } };
    const spec = document({ webhooks, components: { schemas: { Pet, Other: { $ref: target } } } });
    await expect(run(spec)).rejects.toThrow(target);
  });

  it('keeps references through properties named like keywords', async () => {
    const reference = { $ref: '#/components/schemas/Pet/properties/if/properties/prefixItems' };
    const Pet = { properties: { if: { properties: { prefixItems: { type: 'string' } } } } };
    const { result } = await run(document({ components: { schemas: { Pet, Other: reference } } }));
    expect(result.components.schemas.Other).toEqual(reference);
  });
});
