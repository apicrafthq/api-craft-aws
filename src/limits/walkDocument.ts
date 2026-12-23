import type { OpenAPIDocument } from '@apicrafthq/plugin-sdk';
import { isRecord } from '../config/mergeSettings';

export interface DocumentNode {
  value: Record<string, unknown>;
  pointer: string;
  isSchema: boolean;
}

// The keys of these objects are names, so a key such as "default" there is not a keyword.
const NAME_MAPS = new Set([
  '$defs', 'callbacks', 'content', 'definitions', 'encoding', 'headers', 'links', 'parameters', 'pathItems',
  'paths', 'patternProperties', 'properties', 'requestBodies', 'responses', 'schemas', 'securitySchemes',
  'x-amazon-apigateway-integrations',
]);

const DATA_KEYS = new Set(['const', 'default', 'enum', 'example', 'value']);

// API Gateway reads only its own extensions: the others are data.
const isForeignExtension = (key: string): boolean => key.startsWith('x-') && !key.startsWith('x-amazon-apigateway-');

const escapeSegment = (segment: string): string => segment.replace(/~/g, '~0').replace(/\//g, '~1');

/** Calls `visit` on every object of the document that is not plain data. */
export const walkDocument = (spec: OpenAPIDocument, visit: (node: DocumentNode) => void): void => {
  const walk = (value: unknown, pointer: string, isSchema: boolean, namedBy?: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${pointer}/${index}`, isSchema));
      return;
    }
    if (!isRecord(value)) return;
    if (namedBy === undefined) visit({ value, pointer, isSchema });
    for (const [key, child] of Object.entries(value)) {
      const childPointer = `${pointer}/${escapeSegment(key)}`;
      if (namedBy !== undefined) {
        walk(child, childPointer, isSchema || namedBy === 'schemas');
      } else if (key === 'examples') {
        // A schema holds a list of values; elsewhere it is a map of Example Objects.
        if (isRecord(child)) {
          for (const [name, example] of Object.entries(child)) {
            walk(example, `${childPointer}/${escapeSegment(name)}`, false);
          }
        }
      } else if (!DATA_KEYS.has(key) && !isForeignExtension(key)) {
        const childIsSchema = !key.startsWith('x-') && (isSchema || key === 'schema');
        walk(child, childPointer, childIsSchema, NAME_MAPS.has(key) && isRecord(child) ? key : undefined);
      }
    }
  };
  walk(spec, '#', false);
};
