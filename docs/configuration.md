# Configuration

## Where settings live

Settings are stored under `plugins.aws`. In the app, edit them in the Plugins section of the API, resource, operation and environment views. In files:

| Level | File | Key |
|---|---|---|
| API | `apis/<api>/api.json` | `plugins.aws` |
| Resource | `apis/<api>/resources/<resource>/_resource.json` | `plugins.aws` |
| Operation | the same `_resource.json` | `operations.<operation>.plugins.aws` |
| Environment | `apis/<api>/environments/<environment>.json` | `plugins.aws` |

`craftr schema read --api <api>` lists the resource and operation names. Edit the files directly: `craftr env write` creates environment variables, not plugin settings.

Values are used as written: `{{variables}}` are not replaced.

For one operation, the API, resource and operation levels are merged key by key. The operation wins over the resource, which wins over the API. Parent resources are not read. An empty string counts as not set.

`_resource.json` of the `Pet` resource, where `get` calls another function:

```json
{
  "version": 1,
  "plugins": { "aws": { "functionName": "pets" } },
  "operations": {
    "get": {
      "plugins": { "aws": { "functionName": "pets-read" } }
    }
  }
}
```

Keep the keys the file already has.

## Settings

| Key | Levels | Values | Meaning |
|---|---|---|---|
| `integration` | API, resource, operation | `lambda`, `http`, `mock` | What API Gateway calls. `mock` is REST only. |
| `functionName` | API, resource, operation | name or ARN | The Lambda function. |
| `authorizer` | API, resource, operation | scheme name, `iam`, `none` | See [Authorizers](#authorizers). |
| `apiKeyRequired` | API, resource, operation | boolean | Requires `x-api-key`. REST only. |
| `requestValidation` | API, resource, operation | `none`, `params`, `body`, `all` | What API Gateway validates. REST only. |
| `timeoutMs` | API, resource, operation | integer | Integration timeout. |
| `backendUrl` | API, environment | `http` or `https` URL | Base URL of `http` integrations. The environment wins. |
| `backendPath` | operation | path | Path on the backend. Default: the operation's path. |
| `authorizers` | API, environment | JSON object | See [Authorizers](#authorizers). |
| `stage` | environment | text | Value of `{stage}` in function names. |
| `region` | environment | region name, such as `eu-west-1` | Default: `${AWS::Region}`, filled at import. Also used to [sign requests](sigv4.md#options). |
| `accountId` | environment | 12 digits | Default: `${AWS::AccountId}`, filled at import. |
| `functionQualifier` | environment | text | Lambda alias or version. |

The forms of the app accept any text. The export refuses a malformed `region`, `accountId` or `backendUrl` only where it uses it: `backendUrl` for `http` integrations, `region` and `accountId` in the Lambda and Cognito ARNs. The steps `aws:integrations` and `aws:authorizers` always refuse a malformed `authorizers` object. A value holding a placeholder, such as `${AWS::Region}` or `${stageVariables.host}`, is not checked. The [checks](checks.md) refuse a `timeoutMs` that API Gateway does not accept.

## Environments

`apis/petstore/environments/prod.json`:

```json
{
  "level": "production",
  "baseUrl": "https://petstore.example.com/v1",
  "plugins": {
    "aws": { "stage": "prod", "region": "eu-west-1", "functionQualifier": "live" }
  }
}
```

```sh
craftr export run rest-api --param environment=prod
```

Without `--param`, no environment applies. Naming an environment that does not exist, or has no `plugins.aws`, is an error. An environment that extends another merges its `plugins.aws` key by key; `authorizers` is one key.

## Integrations

| `integration` | REST API | HTTP API |
|---|---|---|
| `lambda` | Lambda proxy | Lambda proxy, payload format 2.0 |
| `http` | HTTP proxy to `backendUrl` + path | HTTP proxy, payload format 1.0 |
| `mock` | Returns the first 2xx status of the operation, else 200 | Refused |

- In `functionName`, `{stage}`, `{operationId}` and `{resource}` are replaced. A value starting with `arn:` is used as is, without `functionQualifier`.
- A `{parameter}` in `backendUrl` or `backendPath` must be a parameter of the operation's path. `{name+}` is written `{name}` in the backend URL.
- An operation without `integration` gets none, and the [checks](checks.md) refuse it.
- An `x-amazon-apigateway-integration` already in the definition is kept unchanged, `timeoutMs` included.
- `requestValidation` on an HTTP API is ignored with a warning.

## Authorizers

For each operation:

1. If `authorizer` is set, it decides. `none` opens the operation. `iam` requires AWS signatures. Another value names an entry of `authorizers`.
2. Otherwise the operation's `security` applies, else the definition's root `security`. Each scheme name must have an entry of the same name in `authorizers`. On REST APIs, an `apiKey` scheme on the `x-api-key` header needs none.

A required scheme without an authorizer stops the export. An operation is open only with `authorizer: none`, or when its spec requires nothing.

`none` set on the API or a resource opens every operation below it that does not set its own `authorizer`.

| Case | Result |
|---|---|
| Several security alternatives | One is kept, with a warning. |
| Two authorizers required together | Refused. |
| Any two schemes together on an HTTP API | Refused. |
| `authorizer` is `iam` or a name, and replaces what the spec requires | Warning. On REST, an `x-api-key` scheme required by all the replaced alternatives stays. |
| `authorizer` is `none` | Removes everything the spec requires, API keys included, without a warning. Only `apiKeyRequired` still adds a key. |
| Scopes with a JWT or Cognito authorizer | Kept. API Gateway accepts any one of them: warning if several. |
| Scopes with a Lambda authorizer or `iam` | Removed, with a warning: your function or policy must check them. |
| `apiKeyRequired` on an HTTP API | Refused. |
| Path item with `$ref` or `x-amazon-apigateway-any-method` | Refused. |
| Two different security schemes with one name | Refused. |

The root `security` is removed from the exported definition.

### The `authorizers` object

Its keys are security scheme names. Set it on the API; an environment replaces entries name by name. Unknown keys are refused.

| `type` | APIs | Keys |
|---|---|---|
| `lambda` | REST, HTTP | `functionName` (required), `identitySource` (list), `ttlSeconds` |
| `cognito` | REST | `userPoolIds` (required, list) |
| `jwt` | REST, HTTP | `issuer` (required), `audience` (required, list) |

```json
"plugins": {
  "aws": {
    "authorizers": {
      "petstore_auth": {
        "type": "jwt",
        "issuer": "https://issuer.example.com",
        "audience": ["petstore"]
      },
      "session": {
        "type": "lambda",
        "functionName": "petstore-authorizer-{stage}",
        "identitySource": ["method.request.header.Authorization"],
        "ttlSeconds": 300
      }
    }
  }
}
```

Cognito:

```json
"petstore_auth": { "type": "cognito", "userPoolIds": ["eu-west-1_Example"] }
```

Lambda authorizers:

- `functionName` accepts `{stage}` only.
- `identitySource` defaults to `method.request.header.Authorization` (REST) or `$request.header.Authorization` (HTTP). Write it in the syntax of the API type.
- HTTP authorizers use payload format 2.0 with simple responses.

## Export presets and steps

`craftr plugin preset apply aws:rest-api` (or `aws:http-api`) creates `apis/exports/rest-api.json`, which you can edit. It runs:

1. `builtin:select`, which leaves out operations marked `x-internal`.
2. `aws:openapi-30`
3. `aws:integrations`
4. `aws:authorizers`
5. Output `aws:openapi`, to `./dist/rest-api.json` or `./dist/http-api.json`.

| Step or output | Option | Default |
|---|---|---|
| `aws:integrations`, `aws:authorizers` | `apiType`: `rest`, `http` | `rest` |
| | `environment` | none |
| `aws:check-limits` | `apiType` | `rest` |
| | `maxResources` | 300 |
| | `failOnWarnings` | `false` |
| Output `aws:openapi` | `apiType` | `rest` |
| | `format`: `json`, `yaml` | `json` |
| | `maxResources` | 300 |

Keep `apiType` the same on every step and on the output.

`craftr export run` lists the warnings of the steps in `diagnostics` and those of the output in `outputWarnings`. The Export panel of the app shows them too.

`craftr export validate` uses the default parameter values and writes nothing. It lists the warnings and errors of the steps, a step that stops the export such as `aws:authorizers` on a missing authorizer, and the findings of the output.

### `aws:openapi-30`

API Gateway imports OpenAPI 3.0 only. A 3.0 definition passes unchanged; a 3.1 one becomes 3.0.3; any other version is refused.

What 3.0 cannot express is removed or loosened, with a warning: the result may accept more than your definition. This includes `webhooks`, `if/then/else`, `patternProperties`, `unevaluated*`, `contains`, `dependentSchemas`, `propertyNames`, tuple positions (`prefixItems`), some `not` and `oneOf`, and `mutualTLS` schemes. A `$ref` into `$defs`, `webhooks`, `components.pathItems` or to an anchor stops the export.

In two rare cases the result can be stricter: contradictory schemas under `not` or `oneOf`, and a `not` referencing the `items` of a tuple.

## Operation sidebar

In an operation's Definition tab, the API Gateway block shows:

- the integration and the level it comes from;
- the function name (tokens not replaced) or backend path;
- the authorizer and its level, `Open` for `none`;
- whether an API key is required;
- a warning when `authorizer` names a scheme that the API's `authorizers` do not hold: an environment can still define it;
- without `authorizer`, that its spec requires no security, and that the operation is then open unless an API key is required;
- without `authorizer`, a warning when an export would refuse the spec's security: a scheme without an entry in the API's `authorizers`, or several authorizers required together. It names the API type when only one refuses, or both for a different reason. A missing entry is named when defining it alone lifts the refusal. As above, an environment can still define it. No such warning shows while the API, resource and operation hold no setting: the API may only use request signing;
- fields for `integration`, `functionName`, `backendPath` and `authorizer`.

Of the definition, it reads the security only: a hand-written integration does not show. It does not know the environment or the steps of your export profile, which can change the answer.

The security warnings and the open notice need an API Craft that gives the operation's security to plugins. An older one shows `Authorizer from the spec's security` without checking it.
