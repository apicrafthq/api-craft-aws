const API_GATEWAY_HOST = /\.execute-api\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/;

export const resolveRegion = (option: string | undefined, hostname: string, variable: string): string => {
  const region = option || API_GATEWAY_HOST.exec(hostname)?.[1] || variable;
  if (!region) {
    throw new Error(
      'No signing region: set the region option, call a <id>.execute-api.<region>.amazonaws.com host, '
        + 'or set AWS_REGION in this environment',
    );
  }
  return region;
};
