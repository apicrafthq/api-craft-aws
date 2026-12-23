import { describe, expect, it } from 'vitest';
import { describeProblem, formatProblems, type Problem } from '../../src/support/problems';

const problem = (locations: string[]): Problem => ({ rule: 'rule', severity: 'error', message: 'Fix it', locations });

describe('problems', () => {
  it('counts the locations and shows the first five', () => {
    expect(describeProblem(problem([]))).toBe('Fix it');
    expect(describeProblem(problem(['a']))).toBe('Fix it (1 location: a)');
    expect(describeProblem(problem(['a', 'b', 'c', 'd', 'e', 'f', 'g']))).toBe('Fix it (7 locations: a, b, c, d, e, and 2 more)');
  });

  it('puts one line per problem under the title', () => {
    expect(formatProblems('Title', [problem([]), problem(['a'])])).toBe('Title\nFix it\nFix it (1 location: a)');
  });
});
