# Checks

The plugin checks a definition against what API Gateway accepts.

| Where | When to use it | Errors | Warnings |
|---|---|---|---|
| Output `aws:openapi` | You export a file for API Gateway. The presets use it. | Stop the export; no file is written. | Listed with the run result. |
| Step `aws:check-limits` | Your profile ends with another output, such as `openapi`. | Listed on the step; no file is written. | Listed on the step; report them as errors with `failOnWarnings`. |

Put `aws:check-limits` after the steps that write integrations and authorizers: an operation without an integration is an error.

```json
{ "use": "aws:check-limits", "options": { "apiType": "rest" } }
```

`craftr export validate <profile>` lists the findings of the steps and of the `aws:openapi` output without writing anything. A step that stops the export, such as `aws:integrations` on a missing function name, is listed too, and the checks after it do not run.

## Rules

| Rule | APIs | Severity | Refused or reported | AWS |
|---|---|---|---|---|
| `openapi-version` | both | error | Not OpenAPI 3.0. Add `aws:openapi-30`. | [REST][rest-notes], [HTTP][http-openapi] |
| `missing-integration` | both | error | An operation without integration. | |
| `unsupported-integration` | HTTP | error | A `mock` integration, which only REST APIs have. | |
| `path-characters` | REST | error | A segment with characters other than letters, digits and `_ - . , :`, or a parameter that is not a whole segment. | [notes][rest-notes] |
| `greedy-position` | both | error | `{name+}` before the last segment. | [routes][http-routes] |
| `sibling-parameters` | REST | error | Two parameter names under one parent path. Not confirmed on an AWS account. | [re:Post][siblings] |
| `external-reference` | both | error | A `$ref` to another file. | [notes][rest-notes] |
| `definition-size` | REST | error | Over 6 MB as JSON. | [quotas][rest-quotas] |
| `resource-count` | both | error | More than `maxResources` path nodes, root included (REST), or operations (HTTP). | [REST][rest-quotas], [HTTP][http-quotas] |
| `integration-timeout` | REST | error / warning | Under 50 ms; over 29,000 ms needs a raised quota. | [quotas][rest-quotas] |
| `integration-timeout` | HTTP | error | Under 50 ms or over 30,000 ms. | [quotas][http-quotas] |
| `authorizer-count` | both | warning | Over 10 authorizers. | [REST][rest-quotas], [HTTP][http-quotas] |
| `scope-count` | HTTP | error | Over 10 scopes on a route. | [quotas][http-quotas] |
| `security-alternatives` | HTTP | error | Several requirements or schemes on one operation. | [OpenAPI][http-openapi] |
| `unsupported-method` | both | error | `TRACE`. | |
| `model-name` | REST | warning | A schema name that is not only letters and digits. | [notes][rest-notes] |
| `schema-keywords` | REST | warning | `discriminator`, `nullable`, `example`, `readOnly`, `default`, `exclusiveMinimum`, formats `int32`, `int64`, `decimal`. | [notes][rest-notes] |
| `root-security` | REST | warning | Root `security`, which REST APIs ignore. Add `aws:authorizers`. | [notes][rest-notes] |

A message names the first 5 locations and counts the rest. The thresholds are the plugin's: AWS quotas change and some can be raised.

[rest-notes]: https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-known-issues.html
[http-openapi]: https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-open-api.html
[http-routes]: https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-routes.html
[siblings]: https://repost.aws/questions/QUHKiX9wvdT36OXS04wP3ikw/can-you-have-multiple-dynamic-paths-in-api-gateway-defined-by-an-openapi-spec
[rest-quotas]: https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html
[http-quotas]: https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-quotas.html
