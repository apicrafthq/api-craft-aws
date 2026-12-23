export interface RequestBody {
  contentType: string;
  data: unknown;
}

// Must produce the bytes API Craft sends, or the payload hash does not match.
export const serializeBody = (body: RequestBody | undefined): string | undefined => {
  if (!body) return undefined;
  if (body.contentType === 'multipart/form-data') throw new Error('A multipart body cannot be signed');
  if (body.contentType === 'application/json') return JSON.stringify(body.data);
  if (body.contentType === 'application/x-www-form-urlencoded') {
    return new URLSearchParams((body.data ?? {}) as Record<string, string>).toString();
  }
  return String(body.data);
};
