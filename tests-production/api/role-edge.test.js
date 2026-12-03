'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Session,validateBase}=require('./client');

const enabled=process.env.PMF_RUN_API==='1';
async function login(t,identity){
 const username=process.env[`PMF_${identity}_USERNAME`],password=process.env[`PMF_${identity}_PASSWORD`];
 if(!username||!password){t.skip(`BLOCKED: PMF_${identity}_USERNAME/PASSWORD required`);return null;}
 const session=new Session(validateBase(process.env.PMF_BASE_URL));await session.login(username,password);t.after(()=>session.logout());
 const result=await session.call('GET','/api/v1/auth/me');assert.equal(result.status,200);return {session,auth:result.data};
}
async function page(session,path){return fetch(session.base+path,{headers:{cookie:session.cookie,origin:session.base},redirect:'manual',signal:AbortSignal.timeout(30000)});}

test('E06: no role or permissions must not fall back to Sale', {skip:!enabled},async t=>{
 const setup=await login(t,'NO_ROLE');if(!setup)return;
 const {session,auth}=setup;assert.deepEqual(auth.roles,[]);assert.deepEqual(auth.permissions,[]);
 assert.equal(auth.capabilities?.canCreateOrder,false);assert.equal(auth.capabilities?.canConfirmPayments,false);
 assert.equal(auth.capabilities?.canManageUsers,false);
 assert.equal((await page(session,'/orders/create')).status,403);
 assert.equal((await page(session,'/admin/users')).status,403);
 const list=await session.call('GET','/api/v1/orders');assert.ok([403,404].includes(list.status),'no-role account cannot read order list');
});

test('E06: account with user.manage can access user page without Admin role', {skip:!enabled},async t=>{
 const setup=await login(t,'USER_MANAGE');if(!setup)return;
 const {session,auth}=setup;
 assert.ok(!auth.roles.some(r=>String(r).toLowerCase()==='admin'),'fixture must not have Admin role');
 assert.ok(auth.permissions.includes('user.manage'),'fixture must have the separate user.manage permission');
 assert.equal(auth.capabilities?.canManageUsers,true);
 assert.equal((await page(session,'/admin/users')).status,200,'permission must give the UI entry point');
});

test('E06: Admin without user.manage cannot open user management', {skip:!enabled},async t=>{
 const setup=await login(t,'ADMIN_NO_MANAGE');if(!setup)return;
 const {session,auth}=setup;
 assert.ok(auth.roles.some(r=>String(r).toLowerCase()==='admin'));
 assert.ok(!auth.permissions.includes('user.manage'));
 assert.equal(auth.capabilities?.canManageUsers,false);
 assert.equal((await page(session,'/admin/users')).status,403);
});

test('E06: two Sale+Accountant users get equivalent action capabilities', {skip:!enabled},async t=>{
 const a=await login(t,'MIX_A');if(!a)return;
 const b=await login(t,'MIX_B');if(!b)return;
 assert.notEqual(a.auth.user.id,b.auth.user.id);
 const normalize=roles=>roles.map(r=>({ketoan:'accountant'}[String(r).toLowerCase()]||String(r).toLowerCase())).sort();
 assert.deepEqual(normalize(a.auth.roles),['accountant','sale']);assert.deepEqual(normalize(b.auth.roles),['accountant','sale']);
 for(const cap of ['canCreateOrder','canHoldVehicle','canReadPayments','canConfirmPayments','canWriteAnyLoan','canDecideInvoices']){
   assert.equal(a.auth.capabilities?.[cap],true,`MIX_A ${cap}`);assert.equal(b.auth.capabilities?.[cap],true,`MIX_B ${cap}`);
 }
 await t.test('role-order reversal is reflected in session and does not alter capabilities',async t=>{
   const canon=roles=>roles.map(r=>({ketoan:'accountant'}[String(r).toLowerCase()]||String(r).toLowerCase()));
   const first=canon(a.auth.roles),second=canon(b.auth.roles);
   if(first.join(',')===second.join(','))return t.skip('BLOCKED: two test accounts must return their role arrays in opposite order; assignment insertion order alone is not proof');
   assert.deepEqual(first,[...second].reverse());
   for(const cap of ['canCreateOrder','canHoldVehicle','canReadPayments','canConfirmPayments','canWriteAnyLoan','canDecideInvoices'])assert.equal(a.auth.capabilities?.[cap],b.auth.capabilities?.[cap],cap);
 });
 t.diagnostic('No implicit claim is made about Sale+Registration data scope; that business decision remains open.');
});

test('E06: revoked session cannot access authenticated API', {skip:!enabled},async t=>{
 const setup=await login(t,'SALE');if(!setup)return;
 const response=await setup.session.call('POST','/api/v1/auth/logout',{body:{}});
 assert.equal(response.status,204,'logout must revoke the session');
 const me=await setup.session.call('GET','/api/v1/auth/me');
 assert.equal(me.status,401,'revoked session must not retain authenticated access');
});
