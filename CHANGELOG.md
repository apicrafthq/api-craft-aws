# Changelog

## 0.1.0-beta.0

- Export presets write REST and HTTP API definitions ready for API Gateway import
- OpenAPI 3.1 definitions are converted to 3.0, with a warning for each loss
- Lambda, HTTP proxy and mock integrations are written from settings on your API
- IAM, Lambda, Cognito and JWT authorizers; a protected operation without one stops the export
- Definitions that break API Gateway rules or quotas are refused before import
- Settings per API, resource, operation and environment, such as stage and region
- The operation sidebar shows which integration and authorizer apply, and lets you edit
- The SigV4 middleware signs requests with credentials held in API Craft variables
- A config preset adds SigV4 signing to every request of an API
- The SigV4 signature and session token are masked in results, traces and response history
- The SigV4 middleware reads the region from the environment's settings, after the host name
- Export validation and runs list the warnings and errors of each step of the plugin
- This version needs craftr 0.4.0-beta.1 or desktop app 0.5.0-beta.1, or a later one
