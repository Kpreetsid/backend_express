const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { validatedStorage } = require('./upload.routes');
const { validateUpload, decodeImage, maxUploadBytes } = require('./content-validation');
const { storageProvider } = require('../_config/storage');
const { uploadService } = require('./upload.service');
const { logRoute, logOrigin } = require('../middlewares/log-url');
const { errorMiddleware } = require('../middlewares/error-handler');
const { orderController } = require('../work/order/order.controller');
const { orderService } = require('../work/order/order.service');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+dU3sAAAAASUVORK5CYII=', 'base64');
function response() {
  return {
    locals: { correlationId: 'mock-ref' },
    once() { return this; },
    status(n) { this.code = n; return this; },
    send(x) { this.body = JSON.parse(JSON.stringify(x)); return this; },
    json(x) { return this.send(x); },
    end() { return this; }
  };
}

test('multipart validates before mock storage and preserves the content', async () => {
  const saved = [];
  const engine = validatedStorage({
    async _handleFile(req, file, done) {
      const chunks = [];
      for await (const chunk of file.stream) chunks.push(chunk);
      saved.push(Buffer.concat(chunks));
      done(null, { filename: 'mock.png' });
    }
  });
  const send = (bytes, mime) => new Promise((resolve, reject) => {
    engine._handleFile({}, { originalname: 'mock.png', mimetype: mime, stream: Readable.from([bytes]) },
      (err, result) => err ? reject(err) : resolve(result));
  });
  await send(png, 'application/octet-stream');
  await assert.rejects(send(Buffer.from('plain fixture'), 'image/png'), { status: 415 });
  await assert.rejects(send(png, 'application/pdf'), { status: 415 });
  assert.deepEqual(saved, [png]);
});

test('file types, decoded size and base64 declarations', () => {
  assert.equal(validateUpload(Buffer.from('%PDF-1.7'), '.pdf'), 'application/pdf');
  assert.equal(validateUpload(Buffer.from([255, 216, 255, 224]), '.jpg'), 'image/jpeg');
  assert.equal(decodeImage(png.toString('base64')).mime, 'image/png');
  assert.throws(() => decodeImage('data:image/jpeg;base64,' + png.toString('base64')), { status: 415 });
  assert.throws(() => decodeImage('invalid!'), { status: 415 });
  assert.throws(() => decodeImage(Buffer.alloc(maxUploadBytes + 1).toString('base64')), { status: 413 });
  assert.throws(() => validateUpload(Buffer.alloc(maxUploadBytes + 1), '.png'), { status: 413 });
});

test('both public upload responses omit storage paths and preserve public fields', async t => {
  let writes = 0;
  t.mock.method(storageProvider, 'getURL', () => '/public/mock.png');
  t.mock.method(storageProvider, 'upload', async () => {
    writes++;
    return { path: 'private-fixture', size: png.length, url: '/public/mock.png' };
  });
  const file = { filename: 'mock.png', originalname: 'mock.png', mimetype: 'image/png',
    size: png.length, path: 'private-fixture', destination: 'private-fixture' };
  for (const method of ['uploadService', 'uploadBaseImageService']) {
    const res = response();
    await uploadService[method]({ params: { folderName: 'assets' }, files: [file],
      body: { baseImage: 'data:image/png;base64,' + png.toString('base64') } }, res, err => { throw err; });
    const f = [].concat(res.body.data)[0];
    assert.equal(res.code, 200);
    assert.deepEqual(Object.keys(f).sort(), ['fileName','fileURL','folderName','originalName','size','type']);
    assert.equal(f.fileURL, '/public/mock.png');
    assert.equal(f.size, png.length);
  }
  assert.equal(writes, 1);
});

test('work-order upload response omits private paths on existing and new files', async t => {
  t.mock.method(orderService, 'getAllOrders', async () => [{ files: [{ fileName: 'old.png', fileURL: '/old.png', filePath: 'private-fixture' }] }]);
  t.mock.method(orderService, 'updateDataById', async () => ({}));
  t.mock.method(storageProvider, 'getURL', () => '/new.png');
  const res = response();
  await orderController.uploadAttachments({ params: { id: '123456789012345678901234', folderName: 'work_order' },
    user: {}, files: [{ filename: 'new.png', path: 'private-fixture', destination: 'private-fixture' }] }, res, err => { throw err; });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.data.map(f => f.fileUrl), ['/old.png','/new.png']);
  assert.ok(!JSON.stringify(res.body).includes('private-fixture'));
});

test('URL logging keeps only registered route and origin', () => {
  assert.equal(logRoute({ route: { path: '/files/:id' }, originalUrl: '/files/sample?key=private' }), '/files/:id');
  assert.equal(logRoute({ url: '/private' }), '[unmatched]');
  assert.equal(logOrigin('https://example.invalid/sample?key=private#private'), 'https://example.invalid');
  assert.equal(logOrigin('/private'), '');
});

test('5xx and DB errors omit internal details, expected domain errors keep their contract', t => {
  t.mock.method(console, 'error', () => {});
  for (const [extra, status] of [[{},500],[{name:'BadGatewayError'},502],[{name:'MongoServerError'},500],
    [{name:'MongoServerError',code:11000},409],[{name:'ValidationError'},422],[{name:'CastError'},400]]) {
    const res = response();
    errorMiddleware(Object.assign(new Error('private-fixture'), { data:'private-fixture' },extra), {},res,assert.fail);
    assert.equal(res.code,status);
    assert.ok(!JSON.stringify(res.body).includes('private-fixture'));
    if (status >= 500) assert.equal(res.body.correlationId,'mock-ref');
  }
  const res = response();
  errorMiddleware(Object.assign(new Error('Access denied'), { status:403, code:'ACCESS_DENIED' }),{},res,assert.fail);
  assert.equal(res.body.code,'ACCESS_DENIED');
  assert.equal(res.code,403);
});
