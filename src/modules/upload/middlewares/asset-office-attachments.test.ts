import assert from 'node:assert/strict';
import test from 'node:test';
import { isAssetOfficeContent } from './asset-office-attachments';
import { uploadFilesService } from './upload.multer';

const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function samplePackage(names: string[]): Buffer {
  const directory = names.map(name => {
    const prefix = Buffer.alloc(46);
    prefix.writeUInt32LE(0x02014b50);
    prefix.writeUInt16LE(name.length, 28);
    return Buffer.concat([prefix, Buffer.from(name)]);
  });
  const header = Buffer.from('504b0304', 'hex');
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(names.length, 8);
  footer.writeUInt16LE(names.length, 10);
  footer.writeUInt32LE(Buffer.concat(directory).length, 12);
  footer.writeUInt32LE(header.length, 16);
  return Buffer.concat([header, ...directory, footer]);
}

test('Office attachment metadata is accepted only for asset uploads', () => {
  assert.equal(uploadFilesService.validateFileMetadata('sheet.xlsx', xlsx, 'assets'), xlsx);
  assert.equal(uploadFilesService.validateFileMetadata('sheet.xlsx', 'application/octet-stream', 'assets'), xlsx);
  assert.throws(() => uploadFilesService.validateFileMetadata('sheet.xlsx', xlsx, 'work_order'), { status: 415 });
  assert.throws(() => uploadFilesService.validateFileMetadata('sheet.xlsx', 'text/html', 'assets'), { status: 415 });
  assert.throws(() => uploadFilesService.validateFileMetadata('sheet.xlsm', 'application/octet-stream', 'assets'), { status: 415 });
});

test('Word and Excel packages must have the expected entry and no embedded VBA project', () => {
  const word = samplePackage(['[Content_Types].xml', 'word/document.xml']);
  assert.equal(isAssetOfficeContent(word, '.docx'), true);
  assert.equal(isAssetOfficeContent(word, '.xlsx'), false);
  assert.equal(isAssetOfficeContent(samplePackage(['[Content_Types].xml', 'xl/workbook.xml']), '.xlsx'), true);
  assert.equal(isAssetOfficeContent(samplePackage(['not-office.txt']), '.docx'), false);
  assert.equal(isAssetOfficeContent(samplePackage(['[Content_Types].xml', 'xl/workbook.xml', 'xl/vbaProject.bin']), '.xlsx'), false);
  assert.equal(isAssetOfficeContent(word.subarray(0, -1), '.docx'), false);
});
