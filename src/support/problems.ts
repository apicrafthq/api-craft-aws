export interface Problem {
  rule: string;
  severity: 'error' | 'warning';
  message: string;
  locations: string[];
}

export const PROBLEM_LOCATIONS_SHOWN = 5;

export const describeProblem = ({ message, locations }: Problem): string => {
  if (locations.length === 0) return message;
  const hidden = locations.length - PROBLEM_LOCATIONS_SHOWN;
  const shown = locations.slice(0, PROBLEM_LOCATIONS_SHOWN).join(', ');
  const count = locations.length === 1 ? '1 location' : `${locations.length} locations`;
  return `${message} (${count}: ${shown}${hidden > 0 ? `, and ${hidden} more` : ''})`;
};

export const formatProblems = (title: string, problems: Problem[]): string =>
  [title, ...problems.map(describeProblem)].join('\n');
