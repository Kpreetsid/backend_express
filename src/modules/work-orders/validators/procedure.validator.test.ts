import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { procedureValidator, updateProcedureValidator } from './procedure.validator';
import { validate } from '@common/middlewares/validator.middleware';

test('procedure create and update preserve required names and shared field errors', async t => {
  const app = express();
  app.use(express.json());
  app.post('/create', procedureValidator, validate, (req: express.Request, res: express.Response) => res.json(req.body));
  app.post('/update', updateProcedureValidator, validate, (req: express.Request, res: express.Response) => res.json(req.body));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const send = (route: string, body: unknown) => fetch(`http://127.0.0.1:${address.port}/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const required = await send('create', {});
  assert.equal(required.status, 422);
  assert.equal((await required.json() as { error: string }).error, 'Procedure name is required');
  assert.equal((await send('update', {})).status, 200);
  const valid = await send('create', { name: '  Inspection  ', category: '  Daily  ' });
  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { name: 'Inspection', category: 'Daily' });
  const invalid = { name: 'Inspection', required_parts: [{ part_name: 'Bearing', quantity: 0 }] };
  const create = await send('create', invalid), update = await send('update', invalid);
  assert.equal(create.status, 422);
  assert.equal(update.status, 422);
  const errors = await create.json() as { errors: string[] };
  assert.deepEqual(await update.json(), errors);
  assert.ok(errors.errors.includes('Each required part quantity must be greater than zero'));
});
