import { describe, expect, it } from 'vitest';
import { cognitoUserPoolArn, lambdaFunctionArn, lambdaInvocationUri } from '../../src/config/arn';

describe('lambdaFunctionArn', () => {
  it('leaves region and account to the import when unset', () => {
    expect(lambdaFunctionArn('get-pet', {}, {})).toBe(
      'arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:get-pet',
    );
  });

  it('uses the region, account and qualifier of the environment', () => {
    const environment = { region: 'eu-west-1', accountId: '000000000000', functionQualifier: 'live' };

    expect(lambdaFunctionArn('get-pet', environment, {})).toBe(
      'arn:${AWS::Partition}:lambda:eu-west-1:000000000000:function:get-pet:live',
    );
  });

  it('replaces every token', () => {
    const arn = lambdaFunctionArn('{stage}-{resource}-{operationId}', { stage: 'prod' }, { operationId: 'getPet', resource: 'pet' });

    expect(arn.endsWith(':function:prod-pet-getPet')).toBe(true);
  });

  it('refuses a token without a value and names the operation', () => {
    expect(() => lambdaFunctionArn('{stage}-pet', {}, { operationId: 'getPet' })).toThrow(
      'Function name "{stage}-pet" of operation "getPet" needs {stage}, which has no value',
    );
    expect(() => lambdaFunctionArn('{operationId}', {}, {})).toThrow('needs {operationId}');
  });

  it.each(['{env}', '{operationID}', '{}'])('refuses the unknown token %s', (token) => {
    expect(() => lambdaFunctionArn(`${token}-pet`, { stage: 'prod' }, { operationId: 'getPet' })).toThrow(`unknown token ${token}`);
  });

  it('keeps an ARN as is', () => {
    const arn = 'arn:aws:lambda:eu-west-1:000000000000:function:get-pet';

    expect(lambdaFunctionArn(arn, { region: 'us-east-1', functionQualifier: 'live' }, {})).toBe(arn);
  });
});

describe('lambdaInvocationUri', () => {
  it('wraps the function ARN', () => {
    expect(lambdaInvocationUri('<function>', {})).toBe(
      'arn:${AWS::Partition}:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/<function>/invocations',
    );
  });
});

describe('cognitoUserPoolArn', () => {
  it('builds the user pool ARN', () => {
    expect(cognitoUserPoolArn('eu-west-1_example', { region: 'eu-west-1' })).toBe(
      'arn:${AWS::Partition}:cognito-idp:eu-west-1:${AWS::AccountId}:userpool/eu-west-1_example',
    );
  });
});
