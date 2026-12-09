const officeFormats: Readonly<Record<string, { mime: string; documentPart?: string }>> = {
  '.xls': { mime: 'application/vnd.ms-excel' },
  '.doc': { mime: 'application/msword' },
  '.xlsx': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    documentPart: 'xl/workbook.xml'
  },
  '.docx': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    documentPart: 'word/document.xml'
  }
};
const COMPOUND_FILE = Buffer.from('d0cf11e0a1b11ae1', 'hex');

export function assetOfficeMime(extension: string): string | undefined {
  return officeFormats[extension]?.mime;
}

export function isAssetOfficeContent(buffer: Buffer, extension: string): boolean {
  const format = officeFormats[extension];
  if (!format) return false;
  if (!format.documentPart) {
    // Both legacy formats use an OLE compound container.
    return buffer.length >= 512 && buffer.subarray(0, COMPOUND_FILE.length).equals(COMPOUND_FILE)
      && buffer.readUInt16LE(28) === 0xfffe;
  }
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) return false;
  // Identify the package from the central directory without extracting untrusted XML.
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65557); offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50
      && offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0 || buffer.readUInt16LE(eocd + 4) !== 0 || buffer.readUInt16LE(eocd + 6) !== 0) return false;
  const count = buffer.readUInt16LE(eocd + 10);
  const end = buffer.readUInt32LE(eocd + 12) + buffer.readUInt32LE(eocd + 16);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (end !== eocd || count !== buffer.readUInt16LE(eocd + 8)) return false;
  const names = new Set<string>();
  for (let entry = 0; entry < count; entry++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) return false;
    const nameEnd = offset + 46 + buffer.readUInt16LE(offset + 28);
    const next = nameEnd + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    if (next > end) return false;
    const name = buffer.toString('utf8', offset + 46, nameEnd);
    if (names.has(name) || name === 'word/vbaProject.bin' || name === 'xl/vbaProject.bin') return false;
    names.add(name);
    offset = next;
  }
  return offset === end && names.has('[Content_Types].xml') && names.has(format.documentPart);
}
