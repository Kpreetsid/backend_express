export const maxUploadBytes = 5 * 1024 * 1024;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

const invalid = () => Object.assign(new Error('Unsupported or mismatched file content'), { status: 415 });

export function validateUpload(buffer: Buffer, extension: string, declaredType?: string): string {
  if (buffer.length > maxUploadBytes) throw Object.assign(new Error('File too large'), { status: 413 });
  const mime = detectUploadType(buffer);
  const allowed: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };
  if (!mime || allowed[extension.toLowerCase()] !== mime ||
      (declaredType && declaredType !== 'application/octet-stream' && declaredType !== mime)) throw invalid();
  return mime;
}

function detectUploadType(buffer: Buffer): string | undefined {
  if (buffer.subarray(0, 8).equals(pngSignature)) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return undefined;
}

export function decodeImage(input: string) {
  const comma = input.indexOf(',');
  const prefix = comma < 0 ? '' : input.slice(0, comma);
  const encoded = input.slice(comma + 1);
  if (comma >= 0 && !/^data:image\/(?:png|jpeg);base64$/i.test(prefix)) throw invalid();
  if (encoded.length > Math.ceil(maxUploadBytes / 3) * 4) throw Object.assign(new Error('File too large'), { status: 413 });
  if (!encoded || /[^A-Za-z0-9+/=]/.test(encoded)) throw invalid();
  const buffer = Buffer.from(encoded, 'base64');
  if (buffer.length > maxUploadBytes) throw Object.assign(new Error('File too large'), { status: 413 });
  const canonical = buffer.toString('base64');
  if (encoded !== canonical && encoded !== canonical.replace(/=+$/, '')) throw invalid();
  const mime = detectUploadType(buffer);
  if (mime !== 'image/png' && mime !== 'image/jpeg') throw invalid();
  const extension = mime === 'image/png' ? '.png' : '.jpeg';
  validateUpload(buffer, extension, prefix ? prefix.slice(5, -7).toLowerCase() : undefined);
  return { buffer, mime, extension };
}
