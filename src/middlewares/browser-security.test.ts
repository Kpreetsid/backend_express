import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import { auth, cookieAuth, refreshToken } from '../configDB';
import { corsOptions, isOriginAllowed } from '../_config/cors';
import { generateAccessToken } from '../_config/auth';
import { csrfProtection } from './csrf.middleware';
import { setAccessCookies } from '../user/authentication/authCookie.service';
import { TokenModel } from '../models/userToken.model';

test('configured origins are authoritative in production and development', t => {
  const previous = process.env;
  process.env = { ...previous, NODE_ENV: 'production', ALLOWED_ORIGINS: ' https://ui.example.test ' };
  t.after(() => { process.env = previous; });
  for (const mode of ['production', 'development']) {
    process.env.NODE_ENV = mode;
    assert.ok(isOriginAllowed('https://ui.example.test'));
    assert.equal(isOriginAllowed('http://localhost:4200'), false);
    assert.equal(isOriginAllowed('https://app.presageinsights.ai'), false);
  }
  assert.equal(corsOptions.credentials, true);
});

test('unconfigured localhost fallback is limited to named local environments', t => {
  const previous = process.env;
  process.env = { ...previous, NODE_ENV: 'development' };
  t.after(() => { process.env = previous; });
  delete process.env.ALLOWED_ORIGINS;
  delete process.env.SOCKET_CORS_ORIGIN;
  assert.ok(isOriginAllowed('http://localhost:4311'));
  process.env.NODE_ENV = 'staging';
  assert.equal(isOriginAllowed('http://localhost:4200'), false);
  assert.ok(isOriginAllowed('https://new.presageinsights.ai'));
  process.env.NODE_ENV = 'production';
  assert.ok(isOriginAllowed('https://app.presageinsights.ai'));
  assert.equal(isOriginAllowed('https://new.presageinsights.ai'), false);
  process.env.ALLOWED_ORIGINS = '';
  assert.equal(isOriginAllowed('https://app.presageinsights.ai'), false);
});

function issue(access: string, refresh: string) {
  const cookies: Record<string,string> = {};
  setAccessCookies({cookie(name: string,value: string){cookies[name]=value;}} as any,
    { token: access, tokenId: 'test-session', userId: 'actor', accountId: 'tenant', ttlSeconds: 120, refreshCredential: refresh });
  cookies[refreshToken.cookieName] = refresh;
  return cookies;
}
async function check(cookies: Record<string,string>, route = '/api/work/orders', header = cookies[cookieAuth.csrfCookieName], method = 'POST') {
  let status = 0;
  await csrfProtection({method, originalUrl:route, cookies, headers:{}, get:()=>header} as any, {} as any,
    (e?: any)=>{status=e?.status ?? 200;});
  return status;
}

test('double submit accepts the issuing access credential and rejects a different session, tampering or missing header',async()=>{
  const cookies = issue('access-A','refresh-A');
  assert.equal(await check(cookies),200);
  assert.equal(await check({...cookies,[cookieAuth.accessCookieName]:'access-B'}),403);
  assert.equal(await check(cookies,undefined,''),403);
  const tampered=cookies[cookieAuth.csrfCookieName]+'.extra';
  assert.equal(await check({...cookies,[cookieAuth.csrfCookieName]:tampered}),403);
  assert.equal(await check({},undefined,'','GET'),200);
});

test('refresh aliases validate the refresh credential after access expiry, including rotation and reuse', async()=>{
  const cookies = issue('access-A','refresh-A');
  delete cookies[cookieAuth.accessCookieName];
  for(const url of ['/api/users/refresh','/cmms_express/api/v1/auth/refresh/']){
    assert.equal(await check(cookies,url),200);
    assert.equal(await check({...cookies,[refreshToken.cookieName]:'refresh-B'},url),403);
  }
  assert.equal(await check(cookies),401);
  for(const nextRefresh of ['refresh-A','refresh-B']){
    const next=issue('access-B',nextRefresh);
    assert.equal(await check(next),200);
    assert.equal(await check(next,'/api/auth/refresh'),200);
    assert.equal(await check({...next,[cookieAuth.csrfCookieName]:cookies[cookieAuth.csrfCookieName]}),403);
  }
});

test('expired CSRF tokens fail even with matching cookie and header',async t=>{
  const now=Date.now();
  const cookies=issue('access-A','refresh-A');
  t.mock.method(Date,'now',()=>now+1000*86400*365*10);
  assert.equal(await check(cookies),403);
});

test('legacy signed tokens require a verified JWT session or matching live refresh record',async t=>{
  const sid='64a000000000000000000001';
  const access=generateAccessToken({id:'actor', companyID:'tenant', username:'test', jti:sid});
  const payload=Buffer.from(JSON.stringify({sid,exp:Math.floor(Date.now()/1000)+60})).toString('base64url');
  const legacy=payload+'.'+crypto.createHmac('sha256',auth.external_secret||auth.secret).update(payload).digest('base64url');
  const cookies={...issue(access,'refresh-A'),[cookieAuth.csrfCookieName]:legacy};
  assert.equal(await check(cookies),200);
  assert.equal(await check({...cookies,[cookieAuth.accessCookieName]:'unrelated'}),403);
  const expectedHash=crypto.createHmac('sha256',refreshToken.secret).update('refresh-A').digest('hex');
  t.mock.method(TokenModel,'exists',((query:any)=>({read:async()=>query._id===expectedHash && query.token_id===sid && query.revokedAt.$exists===false && query.expiresAt.$gt instanceof Date ? {_id:expectedHash}:null})) as any);
  assert.equal(await check(cookies,'/api/auth/refresh'),200);
  assert.equal(await check({...cookies,[refreshToken.cookieName]:'refresh-B'},'/api/auth/refresh'),403);
});
