import { describe, expect, it } from 'vitest';
import { refuseMalformed } from '../../src/config/settingValues';

type Key = Parameters<typeof refuseMalformed>[0];

describe('refuseMalformed', () => {
  it.each<[Key, string]>([
    ['region', 'not a region!'],
    ['region', 'eu-west'],
    ['region', 'EU-WEST-1'],
    ['region', 'eu-west-1 '],
    ['accountId', 'abc'],
    ['accountId', '12345678901'],
    ['accountId', '1234567890123'],
    ['accountId', ' 000000000000'],
    ['backendUrl', 'not a url'],
    ['backendUrl', 'petstore.example.com'],
    ['backendUrl', 'ftp://petstore.example.com'],
    ['backendUrl', 'https://'],
    ['backendUrl', 'https://petstore.example.com '],
    ['backendUrl', ' https://petstore.example.com'],
    ['backendUrl', 'https://petstore.example.com/x y'],
    ['backendUrl', 'https://petstore.example.com\t'],
    ['backendUrl', 'https://petstore.example.com\n'],
    ['backendUrl', 'https://petstore.example.com/{petId} '],
  ])('refuses the %s %j', (key, value) => {
    expect(() => refuseMalformed(key, value, 'the API')).toThrow(`The ${key} of the API must be`);
  });

  it.each<[Key, string | undefined]>([
    ...[
      'us-east-1', 'ap-southeast-7', 'mx-central-1', 'us-gov-west-1', 'cn-northwest-1', 'us-iso-east-1', 'us-isob-east-1',
      'us-isof-south-1', 'eu-isoe-west-1', 'eusc-de-east-1', '${AWS::Region}', '{{region}}', '{{ region }}',
    ].map((region): [Key, string] => ['region', region]),
    ['accountId', '000000000000'],
    ['accountId', '${AWS::AccountId}'],
    ['backendUrl', 'http://localhost:3000/v1'],
    ['backendUrl', 'HTTPS://petstore.example.com'],
    ['backendUrl', 'https://petstore.example.com/{petId}'],
    ['backendUrl', 'http://${stageVariables.host}/v1'],
    ['backendUrl', '${stageVariables.backendUrl}'],
    ['backendUrl', undefined],
  ])('accepts the %s %j', (key, value) => {
    expect(() => refuseMalformed(key, value, 'the API')).not.toThrow();
  });
});
