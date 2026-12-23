import type { Problem } from '../support/problems';

export const groupedProblem = (
  rule: string,
  severity: Problem['severity'],
  message: string,
  locations: string[],
): Problem[] => (locations.length === 0 ? [] : [{ rule, severity, message, locations }]);
