import type { ScriptLogger } from '@apicrafthq/plugin-sdk';
import { describeProblem } from '../../support/problems';

/** What converting one referenced schema loses, and where it leads. */
export interface Probe {
  isLossy: boolean;
  references: string[];
}

export interface Report {
  /** The source document, to follow local references. */
  root: unknown;
  /** A probe only looks for what a schema loses. */
  isProbe: boolean;
  references: Map<string, string>;
  probes: Map<string, Probe>;
  /** References from which nothing is lost, or something is. */
  exact: Set<string>;
  loose: Set<string>;
  warn: (message: string, location: string) => void;
  removed: (kind: string, location: string) => void;
  hasWarnings: () => boolean;
  log: (logger: ScriptLogger) => void;
}

export const createReport = (root: unknown = {}, isProbe = false): Report => {
  const locations = new Map<string, string[]>();
  const warn = (message: string, location: string): void => {
    locations.set(message, [...(locations.get(message) ?? []), location]);
  };
  return {
    root,
    isProbe,
    references: new Map(),
    probes: new Map(),
    exact: new Set(),
    loose: new Set(),
    warn,
    removed: (kind, location) => warn(`Removed ${kind}: OpenAPI 3.0 does not support it`, location),
    hasWarnings: () => locations.size > 0,
    log: (logger) => {
      for (const [message, found] of locations) {
        logger.warn(describeProblem({ rule: 'openapi-30', severity: 'warning', message, locations: found }));
      }
    },
  };
};
