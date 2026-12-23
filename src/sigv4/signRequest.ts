import { Sha256 } from '@aws-crypto/sha256-js';
import { HttpRequest } from '@smithy/protocol-http';
import { SignatureV4 } from '@smithy/signature-v4';
import type { PluginBeforeRequestContext } from '@apicrafthq/plugin-sdk';
import { serializeBody, type RequestBody } from './serializeBody';

export interface SigningScope {
  region: string;
  service: string;
  credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string };
}

type MutableRequest = PluginBeforeRequestContext['request'];

const encode = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const collectQuery = (url: URL, extra: Record<string, string>): Record<string, string[]> => {
  const query: Record<string, string[]> = Object.create(null);
  for (const [name, value] of [...url.searchParams, ...Object.entries(extra)]) (query[name] ??= []).push(value);
  return query;
};

export const signRequest = async (
  request: MutableRequest,
  scope: SigningScope,
): Promise<{ replacedAuthorization: boolean }> => {
  const url = new URL(request.url);
  const body = serializeBody(request.body as RequestBody | undefined);
  const query = collectQuery(url, request.query);

  const headers: Record<string, string> = { host: url.host };
  let replacedAuthorization = false;
  for (const [name, value] of Object.entries(request.headers)) {
    const lowerName = name.toLowerCase();
    if (lowerName === 'host') headers.host = value;
    if (lowerName === 'authorization') {
      replacedAuthorization = true;
      delete request.headers[name];
    }
    if (lowerName.startsWith('x-amz-')) {
      headers[lowerName] = value;
      delete request.headers[name];
    }
  }

  const signer = new SignatureV4({
    service: scope.service,
    region: scope.region,
    credentials: scope.credentials,
    sha256: Sha256,
    applyChecksum: false,
  });
  const signed = await signer.sign(
    new HttpRequest({
      method: request.method.toUpperCase(),
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      query,
      headers,
      ...(body === undefined ? {} : { body }),
    }),
  );
  const signedHeaders = { ...signed.headers };
  delete signedHeaders.host;
  Object.assign(request.headers, signedHeaders);

  // API Craft would send spaces as "+", which is not what was signed.
  const search = Object.entries(query)
    .flatMap(([name, values]) => values.map((value) => `${encode(name)}=${encode(value)}`))
    .join('&');
  request.url = `${url.origin}${url.pathname}${search ? `?${search}` : ''}`;
  request.query = {};

  return { replacedAuthorization };
};
