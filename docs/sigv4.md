# Signing requests

The `aws:sigv4` middleware signs a request with AWS Signature Version 4, for routes protected by IAM. It works on the Free plan, with craftr 0.4.0-beta.5 or later, or the desktop app 0.5.0-beta.5 or later.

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

   From craftr 0.4.0-beta.3 and desktop app 0.5.0-beta.3, a project created without inheritance ignores these defaults and **sends its requests unsigned**. Turn inheritance on with `craftr project migrate`, after a preview with `--dry-run`.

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

   Declare the variables first: `craftr env write` refuses an undeclared one.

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

You can also paste `AWS_ACCESS_KEY_ID=value` lines into `apis/<api>/environments/<environment>.secrets.env`, which Git ignores. API Craft reads them under these names once the variables are declared.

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
3. the `region` of the environment's `plugins.aws` settings, unless it holds `${...}` such as `${AWS::Region}`;
4. the `AWS_REGION` variable.

A custom domain needs 1, 3 or 4. For one run:

```sh
craftr req run <resource>/<request> --api petstore --env <environment> --set middleware.aws:sigv4.region=us-east-2
```

To send one run unsigned, add `--disable-middleware aws:sigv4`.

## What is signed

The method, path, query, body, `host` and every `x-amz-*` header. An existing `Authorization` header, such as a bearer token inherited from the API, is replaced with a warning.

The request is sent with the signature, but API Craft shows `Authorization` and `X-Amz-Security-Token` as `<MASKED>` in the result, the trace, the console and the response history.

The code snippets of the desktop app, its HAR format included, also show `<MASKED>`, with a notice: only the craftr tab can be replayed.

### Older versions

- Before craftr 0.4.0-beta.5 and desktop app 0.5.0-beta.5, the versions that sign send the signature and the session token of an inherited `sigv4` to any host the request URL names.
- craftr 0.4.0-beta.1 and the desktop app 0.5.0-beta.1 still sign, but send `X-Amz-Security-Token` to the server a redirect points to, even on another host. That desktop app also puts the real signed headers in its code snippets.
- craftr 0.4.0-beta.0 and the desktop app 0.5.0-beta.0 load the plugin, but the middleware refuses to sign there: they cannot mask these headers.

## Retries and redirects

- A retry resends the same signature, which AWS accepts for a few minutes only.
- A redirect is not signed again. On the same origin, it carries the signature of the first URL, which API Gateway refuses.
- On another origin, API Craft drops `Authorization` and `X-Amz-Security-Token`.

## Limits

- `sigv4` must run last. A middleware that changes the request after it breaks the signature, and middlewares added on a resource, operation or request run after those of the API.
- Multipart bodies cannot be signed.
- An inherited `sigv4` sends neither the signature nor the session token to another host than the base URL, port and scheme included. The request is sent unsigned, with its own `Authorization` header if it has one. The middleware still runs: it needs the credentials, and may still warn that `Authorization` was replaced.
- The base URL compared is that of the level the middleware is set on. Set on the API, it also leaves unsigned the requests of a resource whose own base URL is on another host, and every request when the API has no base URL. To sign them, add the middleware to that resource or to the request.
- `Authorization` and `X-Amz-Security-Token` are shown as `<MASKED>`, but a server that echoes them in its response shows them again.
- A `+` written in the URL's query is read as a space. Write `%2B` for a plus sign.
