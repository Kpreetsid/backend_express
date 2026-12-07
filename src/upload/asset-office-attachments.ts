import { open, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { RequestHandler } from 'express';

const compoundFile = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const zipFile = Buffer.from('504b0304', 'hex');
const officeFormats = new Map([
  ['.xls', { mime: 'application/vnd.ms-excel', signature: compoundFile }],
  ['.xlsx', { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signature: zipFile }],
  ['.doc', { mime: 'application/msword', signature: compoundFile }],
  ['.docx', { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', signature: zipFile }]
]);

export function acceptsAssetOfficeFile(extension: string, mime: string): boolean {
  const format = officeFormats.get(extension);
  return !!format && (mime === format.mime || mime === 'application/octet-stream');
}

// Multer receives encrypted bytes on sessions using payload crypto. Inspect the plaintext here.
export const validateAssetOfficeFiles: RequestHandler = async (req, _res, next) => {
  if (req.params.folderName !== 'assets' || !Array.isArray(req.files)) return next();
  const files = req.files;
  try {
    for (const file of files) {
      const format = officeFormats.get(path.extname(file.originalname).toLowerCase());
      if (!format) continue;
      const handle = await open(file.path, 'r');
      try {
        const header = Buffer.alloc(format.signature.length);
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        if (bytesRead !== header.length || !header.equals(format.signature)) {
          throw Object.assign(new Error('File content does not match the Office attachment format.'), { status: 400 });
        }
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    // Multer has finished writing the entire batch, but no attachment metadata has been returned.
    await Promise.all(files.map(file => unlink(file.path)));
    throw error;
  }
  next();
};
