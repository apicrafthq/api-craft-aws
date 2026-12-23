# AWS API Gateway plugin for API Craft

An [API Craft](https://api-craft.dev) plugin for AWS API Gateway REST and HTTP APIs. It turns an API of your project into an OpenAPI definition that API Gateway can import, and signs your requests with AWS Signature Version 4.

| What | Name | Plan |
|---|---|---|
| Export presets | `aws:rest-api`, `aws:http-api` | Pro |
| Export steps | `aws:openapi-30`, `aws:integrations`, `aws:authorizers`, `aws:check-limits` | Pro |
| Export output | `aws:openapi` | Pro |
| SigV4 middleware | `aws:sigv4` | Free |
| Config preset | `aws:iam-auth` | Free |
| Settings per API, resource, operation and environment | `plugins.aws` | Free |
| Operation sidebar | API Gateway | Free |

This is a beta. It needs craftr 0.4.0-beta.1 or later, or the desktop app 0.5.0-beta.1 or later. No output has been imported into AWS yet.

## Install

In your project:

```sh
craftr plugin add github:apicrafthq/api-craft-aws@v0.1.0-beta.0
craftr project trust
```

`project trust` lets the plugin run. A plugin runs with your user's rights: read the source or trust its publisher first. The Free plan allows 2 plugins per project.

`craftr plugin update` only follows stable tags. To move to another beta, use `craftr plugin update aws --tag <tag>`.

## Five minutes: a REST API with Lambda

This needs a Pro license and a Petstore definition, such as [`tests/fixtures/petstore-30.json`](tests/fixtures/petstore-30.json).

1. Create the project and the API, then install the plugin as above.

   ```sh
   craftr project init shop
   craftr api create --api petstore
   craftr schema import --api petstore --yes petstore-30.json
   ```

2. In `apis/petstore/api.json`, add this key next to the existing ones:

   ```json
   "plugins": {
     "aws": {
       "integration": "lambda",
       "functionName": "petstore-{operationId}",
       "authorizer": "iam"
     }
   }
   ```

   Every operation now calls a Lambda function named after its `operationId` and requires IAM authentication.

3. Copy the export preset into the project and run it:

   ```sh
   craftr plugin preset apply aws:rest-api
   craftr export run rest-api
   ```

   The definition is written to `dist/rest-api.json`. No account id or region is needed: API Gateway fills `${AWS::Region}` and `${AWS::AccountId}` at import.

4. Import it:

   ```sh
   aws apigateway import-rest-api --body fileb://dist/rest-api.json
   ```

The export warns about three things here, listed in the result of `craftr export run` under `diagnostics` and `outputWarnings`:

- `"authorizer": "iam"` replaces the Petstore's OAuth2 security. An operation with an `x-api-key` scheme keeps it: `GET /pet/{petId}` requires both IAM and an API key.
- IAM does not check scopes.
- The Petstore schemas use keywords that REST APIs do not support.

The export creates neither the Lambda functions, their invoke permissions, nor a deployment stage.

## HTTP APIs

```sh
craftr plugin preset apply aws:http-api
craftr export run http-api
aws apigatewayv2 import-api --body file://dist/http-api.json --fail-on-warnings
```

For a REST API, you can also pass `--fail-on-warnings` to `import-rest-api`. Expect it to fail while the export reports `schema-keywords` or `model-name` warnings.

## Documentation

- [Configuration](docs/configuration.md): settings, authorizers, export presets and steps.
- [Signing requests](docs/sigv4.md): the `aws:sigv4` middleware and AWS credentials.
- [Checks](docs/checks.md): what is refused before API Gateway sees it.

## Limits

- Exports need a Pro license.
- Not covered: SAM, CloudFormation, CORS, VPC links, AWS service integrations, mapping templates, resource policies.
- Settings do not inherit from parent resources.
- The presets have no `sources`: in a project with several APIs, add them to the export profile, such as `"sources": { "petstore": { "api": "petstore" } }`.
- AWS profiles and SSO are not read. See [credentials](docs/sigv4.md#credentials).

## Develop

```sh
pnpm install --frozen-lockfile
scripts/install-craftr.sh
pnpm lint && pnpm typecheck && pnpm test && pnpm pack:plugin && pnpm test:e2e
```

To try a local build, copy `api-craft-plugin.tgz` into a project and run `craftr plugin add file:api-craft-plugin.tgz`. The path must be inside the project.

## License

[MIT](LICENSE)
