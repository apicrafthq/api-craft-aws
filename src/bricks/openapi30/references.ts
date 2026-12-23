import { isRecord } from '../../config/mergeSettings';
import type { Report } from './report';

const isUnsupported = (reference: string): boolean =>
  reference.includes('/$defs/') ||
  reference.includes('#/components/pathItems/') ||
  (reference.startsWith('#') && reference !== '#' && !reference.startsWith('#/'));

const refuse = (reference: string, location: string): Error =>
  new Error(`Cannot convert to OpenAPI 3.0: ${location} references "${reference}". Move the target to components.`);

export const checkReference = (reference: unknown, location: string, report: Report): void => {
  if (typeof reference !== 'string') return;
  if (isUnsupported(reference)) throw refuse(reference, location);
  report.references.set(reference, location);
};

export const resolveReference = (document: unknown, reference: string): unknown => {
  if (!reference.startsWith('#/')) return undefined;
  let node = document;
  for (const segment of reference.slice(2).split('/')) {
    const key = decodeURIComponent(segment).replaceAll('~1', '/').replaceAll('~0', '~');
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
};

/** Refuses the local references whose target the conversion removed or moved. */
export const checkTargets = (converted: unknown, report: Report): void => {
  for (const [reference, location] of report.references) {
    if (resolveReference(report.root, reference) === undefined) continue;
    if (resolveReference(converted, reference) === undefined) throw refuse(reference, location);
  }
};

export const isReference = (value: unknown): value is Record<string, unknown> & { $ref: string } =>
  isRecord(value) && typeof value.$ref === 'string';
