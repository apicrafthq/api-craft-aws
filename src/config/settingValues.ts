import type { EnvironmentSettings } from './types';

interface ValueRule {
  expected: string;
  accepts: (value: string) => boolean;
}

const RULES = {
  // Wide enough for every partition and for regions yet to open.
  region: {
    expected: 'an AWS region name such as "eu-west-1"',
    accepts: (value) => /^[a-z]{2,}(-[a-z]+)+-\d+$/.test(value),
  },
  accountId: { expected: '12 digits', accepts: (value) => /^\d{12}$/.test(value) },
  backendUrl: {
    expected: 'an http or https URL',
    accepts: (value) => /^https?:\/\//i.test(value) && URL.canParse(value),
  },
} satisfies Record<string, ValueRule>;

// ${AWS::Region}, ${stageVariables.host} or {petId} only get their value later.
const PLACEHOLDERS = /\{[^{}]*\}/g;

export const describeEnvironment = ({ name }: EnvironmentSettings): string => `environment "${name}"`;

export const refuseMalformed = (key: keyof typeof RULES, value: string | undefined, level: string): void => {
  if (value === undefined) return;
  const literal = value.replace(PLACEHOLDERS, '');
  // A URL parser trims or encodes whitespace, while the value is written as is.
  if (!/\s/.test(literal) && (literal !== value || RULES[key].accepts(value))) return;
  throw new Error(`The ${key} of ${level} must be ${RULES[key].expected}, not "${value}"`);
};
