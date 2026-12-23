const API_GATEWAY_HOST = /\.execute-api\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/;

export interface RegionSources {
  option: string | undefined;
  hostname: string;
  /** The `region` of the environment's plugin settings. */
  setting: string;
  variable: string;
}

export const resolveRegion = ({ option, hostname, setting, variable }: RegionSources): string => {
  const region = option || API_GATEWAY_HOST.exec(hostname)?.[1] || setting || variable;
  if (!region) {
    throw new Error(
      'No signing region: set the region option, call a <id>.execute-api.<region>.amazonaws.com host, '
        + 'set the region in the aws settings of this environment, or set AWS_REGION in this environment',
    );
  }
  return region;
};
