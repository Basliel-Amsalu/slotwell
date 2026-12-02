export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export async function readJSON(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'Send a JSON object.');
  const chunks = []; let length = 0;
  while (true) {
    const {value,done} = await reader.read(); if (done) break;
    length += value.byteLength;
    if (length > 4096) { await reader.cancel(); throw new HttpError(413, 'This request is too large.'); }
    chunks.push(value);
  }
  try {
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
    const body = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new HttpError(400, 'Send a valid JSON object.'); }
}
export function fields(body, allowed) {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new HttpError(400, 'Unexpected request field.');
}
export const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
export function bookingInput(body, now, enforceWindow=true) {
  fields(body, ['resourceId','title','start','end','requestKey']);
  if (!uuid(body.resourceId) || !uuid(body.requestKey)) throw new HttpError(400, 'Valid room and request identifiers are required.');
  const title = body.title;
  if (typeof title !== 'string' || !title.trim() || title.length > 70 || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(title)) throw new HttpError(400, 'Use a booking title with 1–70 valid characters.');
  const {start,end} = body;
  if (![start,end].every(Number.isSafeInteger) || start % 30 || end % 30 || end <= start || end - start > 180) throw new HttpError(400, 'Reserve 30-minute slots, up to three hours at a time.');
  const today = Math.floor((now / 60000 + 180) / 1440), day = Math.floor((start + 180) / 1440);
  const localStart = (start + 180) % 1440, localEnd = (end + 180) % 1440;
  if (enforceWindow && (start < Math.ceil(now / 1800000) * 30 || day < today || day > today + 6 || Math.floor((end + 179) / 1440) !== day || localStart < 480 || localEnd > 1080 || localEnd < localStart)) throw new HttpError(400, 'Choose a future slot within seven calendar days, 08:00–18:00 EAT.');
  return {resourceId: body.resourceId, title: title.trim(), start, end, requestKey: body.requestKey};
}
export function versionInput(body) {
  fields(body,['version']);
  if (!Number.isSafeInteger(body.version) || body.version < 1) throw new HttpError(400,'A current booking version is required.');
  return body.version;
}
