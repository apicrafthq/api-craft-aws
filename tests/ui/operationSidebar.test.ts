import type { UIElement } from '@apicrafthq/plugin-sdk';
import { describe, expect, it } from 'vitest';
import { configSchema } from '../../src/config/schemas';
import { operationSidebar } from '../../src/ui/operationSidebar';
import { fakePluginConfig } from '../support/fakeContext';

interface Levels {
  api?: unknown;
  resource?: unknown;
  operation?: unknown;
}

const render = ({ api, resource, operation }: Levels = {}): UIElement[] =>
  operationSidebar.render({
    slot: 'operation.sidebar',
    target: { api: 'petstore', resource: 'pets', operation: 'listPets' },
    value: operation,
    pluginConfig: fakePluginConfig({ api, resource: { pets: resource } }),
    signal: new AbortController().signal,
  });

const fields: UIElement[] = ['integration', 'functionName', 'backendPath', 'authorizer']
  .map((key) => ({ type: 'field', key }));
const specAuthorizer: UIElement = { type: 'text', text: "Authorizer from the spec's security", muted: true };
const muted = (text: string): UIElement => ({ type: 'text', text, muted: true });
const noIntegration: UIElement = {
  type: 'banner',
  text: 'No integration: an export for API Gateway will refuse this operation',
  tone: 'warning',
};

const missingEntry = (name: string): UIElement => ({
  type: 'banner',
  text: `No "${name}" entry in the API's authorizers: an export for API Gateway will refuse this operation `
    + 'unless its environment defines one',
  tone: 'warning',
});
const banners = (elements: UIElement[]): UIElement[] => elements.filter((element) => element.type === 'banner');

describe('operationSidebar', () => {
  it('says that no level holds a setting', () => {
    expect(render()).toEqual([muted('No API Gateway settings'), specAuthorizer, ...fields]);
  });

  it('warns when settings exist without an integration', () => {
    expect(render({ api: { timeoutMs: 1000 } })).toEqual([noIntegration, specAuthorizer, ...fields]);
  });

  it.each([
    { backendUrl: 'https://petstore.example.com' },
    { authorizers: { petAuthorizer: { type: 'jwt', issuer: 'https://issuer.example.com', audience: ['pets'] } } },
  ])('warns about a missing integration when the API only holds %o', (api) => {
    expect(render({ api })).toEqual([noIntegration, specAuthorizer, ...fields]);
  });

  it.each([
    ['operation', { operation: { apiKeyRequired: true, authorizer: 'none' } }],
    ['API', { api: { apiKeyRequired: true }, operation: { authorizer: 'none' } }],
  ])('tells that an open operation still needs the API key set on the %s', (_level, levels) => {
    expect(render(levels)).toEqual([
      noIntegration,
      { type: 'badge', text: 'Open', tone: 'warning' },
      muted('Set on this operation'),
      muted('API key required (REST only)'),
      ...fields,
    ]);
  });

  it('says nothing about an API key that the operation turns off', () => {
    const elements = render({ api: { apiKeyRequired: true }, operation: { apiKeyRequired: false } });
    expect(elements).toEqual([noIntegration, specAuthorizer, ...fields]);
  });

  it.each([
    ['operation', 'Set on this operation'],
    ['resource', 'From the resource'],
    ['api', 'From the API'],
  ])('tells that the integration and authorizer come from the %s', (level, origin) => {
    const elements = render({ [level]: { integration: 'mock', authorizer: 'iam' } });
    expect(elements).toEqual([
      { type: 'badge', text: 'Mock', tone: 'info' },
      muted(origin),
      { type: 'badge', text: 'IAM', tone: 'info' },
      muted(origin),
      ...fields,
    ]);
  });

  it('keeps the closest level for each key', () => {
    const elements = render({
      api: { integration: 'http', authorizer: 'iam' },
      resource: { integration: 'lambda', functionName: 'petstore-{operationId}' },
      operation: { authorizer: 'petAuthorizer' },
    });
    expect(elements).toEqual([
      { type: 'badge', text: 'Lambda', tone: 'info' },
      muted('From the resource'),
      { type: 'text', text: 'Function: petstore-{operationId}' },
      { type: 'badge', text: 'petAuthorizer', tone: 'info' },
      muted('Set on this operation'),
      missingEntry('petAuthorizer'),
      ...fields,
    ]);
  });

  it('warns about a Lambda integration without a function name', () => {
    expect(render({ operation: { integration: 'lambda' } })).toContainEqual({
      type: 'banner',
      text: 'No function name: an export for API Gateway will refuse this operation',
      tone: 'warning',
    });
  });

  it.each([
    [{ integration: 'http', backendPath: '/v2/pets' }, 'Backend path: /v2/pets'],
    [{ integration: 'http' }, "Backend path: the operation's path"],
  ])('shows the backend path of %o', (operation, expected) => {
    const elements = render({ operation });
    expect(elements[0]).toEqual({ type: 'badge', text: 'HTTP', tone: 'info' });
    expect(elements).toContainEqual({ type: 'text', text: expected });
  });

  it('marks an open operation', () => {
    expect(render({ operation: { authorizer: 'none' } })).toContainEqual({ type: 'badge', text: 'Open', tone: 'warning' });
  });

  it.each([null, 'lambda', 42, [], { integration: 'soap', functionName: 3, authorizer: '' }, { unknown: true }])(
    'ignores the malformed value %o at every level',
    (value) => {
      expect(render({ api: value, resource: value, operation: value })).toEqual([
        muted('No API Gateway settings'),
        specAuthorizer,
        ...fields,
      ]);
    },
  );

  it.each(['operation', 'resource', 'api'])('warns about an authorizer set on the %s without an entry', (level) => {
    const elements = render({ [level]: { integration: 'mock', authorizer: 'petAuthorizer' } });

    expect(banners(elements)).toEqual([missingEntry('petAuthorizer')]);
  });

  it.each([undefined, ['petAuthorizer'], { other: {} }])('warns when the API authorizers are %j', (authorizers) => {
    const elements = render({ api: { authorizers }, operation: { integration: 'mock', authorizer: 'petAuthorizer' } });

    expect(banners(elements)).toEqual([missingEntry('petAuthorizer')]);
  });

  it.each(['iam', 'none', 'petAuthorizer'])('does not warn about the authorizer %s', (authorizer) => {
    const elements = render({
      api: { authorizers: { petAuthorizer: { type: 'lambda', functionName: 'authorize' } } },
      operation: { integration: 'mock', authorizer },
    });

    expect(banners(elements)).toEqual([]);
  });

  it('only edits keys of the operation level', () => {
    const keys = render().flatMap((element) => (element.type === 'field' ? [element.key] : []));
    expect(keys).not.toHaveLength(0);
    for (const key of keys) expect(configSchema.perOperation).toHaveProperty(key);
  });
});
