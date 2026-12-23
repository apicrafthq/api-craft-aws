# Signing requests

The `aws:sigv4` middleware signs a request with AWS Signature Version 4, for routes protected by IAM. It works on the Free plan.

## Example

1. Add the middleware to all requests of an API:

   ```sh
   craftr plugin preset apply aws:iam-auth --api petstore
   ```

   This writes into `apis/petstore/api.json`:

   ```json
   "defaults": {
     "middlewares": {
       "before": [{ "plugin": "aws", "exportName": "sigv4", "options": { "service": "execute-api" } }]
     }
   }
   ```

2. Declare the variables in `apis/petstore/environments/schema.json`, inside `variables`:

   ```json
   "AWS_ACCESS_KEY_ID": { "type": "string", "secret": true },
   "AWS_SECRET_ACCESS_KEY": { "type": "string", "secret": true },
   "AWS_SESSION_TOKEN": { "type": "string", "secret": true },
   "AWS_REGION": { "type": "string" }
   ```

3. Set the values in the app. With craftr, write the values that are not secret, and pass the secrets as process variables so that they stay out of your shell history:

   ```sh
   craftr env write --api petstore <environment> AWS_ACCESS_KEY_ID <key id>
   craftr env write --api petstore <environment> AWS_REGION eu-west-1
   read -rs API_CRAFT_VAR_AWS_SECRET_ACCESS_KEY   # type or paste the secret key
   export API_CRAFT_VAR_AWS_SECRET_ACCESS_KEY
   ```

   Declare the variables first: `craftr env write` puts an undeclared one in the committed environment file.

4. Send a saved request:

   ```sh
   craftr req run <resource>/<request> --api petstore --env <environment>
   ```

## Credentials

The middleware reads API Craft variables only.

| Variable | Required |
|---|---|
| `AWS_ACCESS_KEY_ID` | yes |
| `AWS_SECRET_ACCESS_KEY` | yes |
| `AWS_SESSION_TOKEN` | for temporary credentials |
| `AWS_REGION` | when the region comes from nowhere else |

It does not read `~/.aws`, AWS profiles or SSO, and calls neither STS nor any other service.

Do not paste `AWS_...=value` lines into a `.secrets.env` file: API Craft writes these names differently there. Use the app or `craftr env write`.

### Temporary credentials and CI

A process variable named `API_CRAFT_VAR_<NAME>` overrides a declared variable, without writing it to a file:

```sh
eval "$(aws configure export-credentials --profile <profile> --format env)"
export API_CRAFT_VAR_AWS_ACCESS_KEY_ID="$AWS_ACCESS_KEY_ID"
export API_CRAFT_VAR_AWS_SECRET_ACCESS_KEY="$AWS_SECRET_ACCESS_KEY"
export API_CRAFT_VAR_AWS_SESSION_TOKEN="$AWS_SESSION_TOKEN"
```

In the app, run `aws configure export-credentials --profile <profile> --format env-no-export` and paste each value into its variable. When you go back to long-term keys, empty `AWS_SESSION_TOKEN`.

In CI, map your secrets to the same `API_CRAFT_VAR_` variables.

## Options

| Option | Default | Meaning |
|---|---|---|
| `region` | see below | Signing region. |
| `service` | `execute-api` | Signing name of the AWS service. `s3` is refused. |

The region is the first of:

1. the `region` option;
2. the host name, if it is `<id>.execute-api.<region>.amazonaws.com` (or `.com.cn`);
3. the `AWS_REGION` variable.

A custom domain needs 1 or 3. For one run:

```sh
craftr req run <resource>/<request> --api petstore --env <environment> --set middleware.aws:sigv4.region=us-east-2
```

To send one run unsigned, add `--disable-middleware aws:sigv4`.

## What is signed

The method, path, query, body, `host` and every `x-amz-*` header. An existing `Authorization` header, such as a bearer token inherited from the API, is replaced with a warning.

## Limits

- **Signed headers are stored in clear.** `Authorization` and `X-Amz-Security-Token` appear as sent in the response history under `.api-craft/cache`, in the `--full` result and in the `-vv` trace of `craftr req run`. Do not share them, and do not use `--full` or `-vv` in CI logs.
- `sigv4` must run last. A middleware that changes the request after it breaks the signature, and middlewares added on a resource, operation or request run after those of the API.
- Multipart bodies cannot be signed.
- A `+` written in the URL's query is read as a space. Write `%2B` for a plus sign.
