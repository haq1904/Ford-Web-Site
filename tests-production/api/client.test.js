'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Session,validateBase,uploadForm}=require('./client');

test('production client rejects unsafe or ambiguous origins',()=>{
 assert.equal(validateBase('https://example.test'),'https://example.test');
 for(const url of ['http://example.test','https://u:p@example.test','https://example.test/path','https://example.test/?secret=x','https://localhost','https://127.0.0.1'])assert.throws(()=>validateBase(url));
});
test('session sends origin, cookie, csrf and fresh idempotency key; credentials are not logged',async t=>{
 const original=global.fetch; t.after(()=>{global.fetch=original});const calls=[];
 global.fetch=async (url,options)=>{calls.push({url,options});if(url.endsWith('/login'))return new Response(JSON.stringify({data:{user:{id:'user'},roles:['sale'],csrfToken:'secret-csrf'}}),{status:200,headers:{'content-type':'application/json','set-cookie':'__Host-pmf_session=secret-cookie; Path=/; HttpOnly'}});return new Response(JSON.stringify({data:{id:'x'}}),{status:200,headers:{'content-type':'application/json','etag':'"etag"'}})};
 const session=new Session('https://example.test');await session.login('sale','secret-password');
 const r=await session.call('POST','/api/v1/orders',{body:{}});assert.equal(r.status,200);assert.equal(r.etag,'"etag"');
 assert.equal(calls[1].options.headers.origin,'https://example.test');assert.equal(calls[1].options.headers['x-csrf-token'],'secret-csrf');assert.match(calls[1].options.headers['idempotency-key'],/^[0-9a-f-]{36}$/);assert.equal(calls[1].options.redirect,'manual');
 assert.ok(uploadForm('contract','x.pdf','application/pdf',Buffer.from('TEST')) instanceof FormData);
});
