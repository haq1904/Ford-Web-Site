'use strict';

const {test, expect} = require('@playwright/test');
const {baseUrl, credentials, fixtureId, testTag, login, taggedFixture} = require('./helpers');

test.use({trace:process.env.PMF_SAVE_TRACE === '1' ? 'retain-on-failure' : 'off', screenshot:'off', video:'off'});
test.setTimeout(120000);
test.skip(!process.env.PMF_BASE_URL, 'BLOCKED: configure the production HTTPS URL');

async function checkedProposal(page, prefix, expectedStatus) {
  const proposalId=fixtureId(`${prefix}_PROPOSAL_ID`);
  const orderId=fixtureId(`${prefix}_ORDER_ID`);
  const vehicleId=fixtureId(`${prefix}_VEHICLE_ID`);
  const rawResponse=await page.request.get(`${baseUrl()}/api/v1/vehicle-proposals/${proposalId}`);
  expect(rawResponse.status()).toBe(200);
  const raw=(await rawResponse.json()).data;
  expect(raw.order_id).toBe(orderId);
  expect(raw.vehicle_id).toBe(vehicleId);
  expect(raw.status).toBe(expectedStatus);
  const etag=rawResponse.headers().etag;
  expect(etag,'Proposal must have an ETag for a guarded mutation').toBeTruthy();
  await taggedFixture(page,'orders',orderId);
  await taggedFixture(page,'vehicles',vehicleId);
  // Match the exact first page used by the vehicle inventory UI. It includes
  // the latest exception and its target, unlike the proposal detail endpoint.
  const list=await page.request.get(`${baseUrl()}/api/v1/vehicle-proposals?pageSize=50`);
  expect(list.status()).toBe(200);
  const row=(await list.json()).data.find(item=>item.id===proposalId);
  expect(row,'BLOCKED: proposal must appear on the first UI page').toBeTruthy();
  expect(row.orderId).toBe(orderId);
  expect(row.vehicleId).toBe(vehicleId);
  expect(row.status).toBe(expectedStatus);
  expect(row.etag).toBe(etag);
  if(row.targetOrderId) await taggedFixture(page,'orders',row.targetOrderId);
  return {proposalId,orderId,vehicleId,etag,row};
}

async function guardVersion(page, path, etag) {
  // Inventory refreshes ETag automatically. Abort rather than act on a
  // proposal that changed since all linked test records were checked.
  await page.route(`**${path}`, async route => {
    if(route.request().method()!=='POST') return route.continue();
    const headers=route.request().headers();
    if(headers['if-match']!==etag) return route.abort('blockedbyclient');
    return route.continue();
  });
}

function ready(prefix,roles) {
  return process.env.PMF_UI_ALLOW_WRITES==='1' && process.env.PMF_RUN_ID &&
    roles.every(role=>credentials(role)) &&
    ['PROPOSAL_ID','ORDER_ID','VEHICLE_ID'].every(s=>process.env[`${prefix}_${s}`]);
}

test('Q-01: Admin từ chối đề xuất xe test đã đối chiếu', async ({browser},testInfo)=>{
  const prefix='PMF_UI_REJECT';
  test.skip(!ready(prefix,['ADMIN']),'BLOCKED: enable writes, set RUN_ID, ADMIN and isolated reject proposal/order/vehicle fixtures');
  const {context,page}=await login(browser,'ADMIN',testInfo);
  try {
    const p=await checkedProposal(page,prefix,'pending');
    test.skip(['pending','approved'].includes(p.row.exceptionStatus),'BLOCKED: proposal has an active or approved exception');
    const path=`/api/v1/vehicle-proposals/${p.proposalId}/reject`;
    await guardVersion(page,path,p.etag);
    await page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
    await page.locator('#tab-btn-proposals').click();
    await page.locator(`.btn-proposal-reject[data-id="${p.proposalId}"]`).click({timeout:30000});
    await expect(page.locator('#modal-proposal-action')).toHaveAttribute('aria-hidden','false');
    await page.locator('#proposal-action-reason').fill(`${testTag()} từ chối đề xuất thử nghiệm`);
    const wait=page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='POST');
    await page.locator('#btn-confirm-proposal-action').click();
    const response=await wait;
    expect(response.status()).toBe(200);
    expect((await response.json()).data.status).toBe('rejected');
  } finally { await context.close(); }
});

test('Q-02: Giám đốc từ chối ngoại lệ giữa hai đơn test', async ({browser},testInfo)=>{
  const prefix='PMF_UI_EXCEPTION';
  test.skip(!ready(prefix,['MANAGER']) || !process.env.PMF_UI_EXCEPTION_TARGET_ORDER_ID,
    'BLOCKED: enable writes and supply MANAGER and isolated proposal, vehicle, source and target order fixtures');
  const {context,page}=await login(browser,'MANAGER',testInfo);
  try {
    const p=await checkedProposal(page,prefix,'exception_pending');
    const targetId=fixtureId('PMF_UI_EXCEPTION_TARGET_ORDER_ID');
    expect(targetId).not.toBe(p.orderId);
    expect(p.row.targetOrderId).toBe(targetId);
    expect(p.row.exceptionStatus).toBe('pending');
    expect(p.row.exceptionId).toBeTruthy();
    const path=`/api/v1/vehicle-proposals/${p.proposalId}/exceptions/${p.row.exceptionId}/rejected`;
    await guardVersion(page,path,p.etag);
    await page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
    await page.locator('#tab-btn-proposals').click();
    await page.locator(`.btn-exception-reject[data-id="${p.proposalId}"]`).click({timeout:30000});
    await expect(page.locator('#modal-proposal-action')).toHaveAttribute('aria-hidden','false');
    await page.locator('#proposal-action-reason').fill(`${testTag()} từ chối ngoại lệ thử nghiệm`);
    const wait=page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='POST');
    await page.locator('#btn-confirm-proposal-action').click();
    const response=await wait;
    expect(response.status()).toBe(200);
    const data=(await response.json()).data;
    expect(data.exception.status).toBe('rejected');
    expect(data.proposal.status).toBe('pending');
    expect(data.proposal.order_id).toBe(p.orderId);
  } finally { await context.close(); }
});

test('B08: Giám đốc duyệt ngoại lệ, Admin chủ động phân bổ lại',async({browser},testInfo)=>{
  const prefix='PMF_UI_EXCEPTION_APPROVE';
  test.skip(!ready(prefix,['MANAGER','ADMIN','SALE'])||!process.env.PMF_UI_EXCEPTION_APPROVE_TARGET_ORDER_ID,
    'BLOCKED: dedicated pending exception with tagged order/vehicle/target and MANAGER/ADMIN/SALE required');
  const sessions={};
  try{
    for(const role of ['MANAGER','ADMIN','SALE'])sessions[role]=await login(browser,role,testInfo);
    const manager=sessions.MANAGER.page,admin=sessions.ADMIN.page,sale=sessions.SALE.page;
    const p=await checkedProposal(manager,prefix,'exception_pending');
    const targetId=fixtureId('PMF_UI_EXCEPTION_APPROVE_TARGET_ORDER_ID');
    expect(targetId).not.toBe(p.orderId);expect(p.row.targetOrderId).toBe(targetId);
    expect(p.row.exceptionStatus).toBe('pending');expect(p.row.exceptionId).toBeTruthy();
    await taggedFixture(sale,'orders',targetId);
    const readAllocations=async()=>{const r=await sale.request.get(`${baseUrl()}/api/v1/orders/${targetId}/allocations`);expect(r.status()).toBe(200);return (await r.json()).data;};
    expect((await readAllocations()).filter(a=>!a.releasedAt)).toHaveLength(0);
    const decision=`/api/v1/vehicle-proposals/${p.proposalId}/exceptions/${p.row.exceptionId}/approved`;
    await guardVersion(manager,decision,p.etag);
    await manager.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});await manager.locator('#tab-btn-proposals').click();
    const decisionResponse=manager.waitForResponse(r=>new URL(r.url()).pathname===decision&&r.request().method()==='POST');
    await manager.locator(`.btn-exception-approve[data-id="${p.proposalId}"]`).click({timeout:30000});
    expect((await decisionResponse).status()).toBe(200);
    expect((await readAllocations()).filter(a=>!a.releasedAt)).toHaveLength(0);
    const refreshed=await admin.request.get(`${baseUrl()}/api/v1/vehicle-proposals/${p.proposalId}`);
    expect(refreshed.status()).toBe(200);const currentEtag=refreshed.headers().etag;expect(currentEtag).toBeTruthy();
    const allocate=`/api/v1/vehicle-proposals/${p.proposalId}/approve`;
    await guardVersion(admin,allocate,currentEtag);
    await admin.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});await admin.locator('#tab-btn-proposals').click();
    const allocated=admin.waitForResponse(r=>new URL(r.url()).pathname===allocate&&r.request().method()==='POST');
    await admin.locator(`.btn-proposal-approve[data-id="${p.proposalId}"]`).click({timeout:30000});
    expect((await allocated).status()).toBe(200);
    const after=await readAllocations();expect(after.filter(a=>!a.releasedAt)).toHaveLength(1);
    expect(after.find(a=>!a.releasedAt).vehicleId).toBe(p.vehicleId);
    const steps=await sale.request.get(`${baseUrl()}/api/v1/orders/${targetId}/approval-steps`);expect(steps.status()).toBe(200);
    const data=(await steps.json()).data.steps;
    expect(data.find(x=>x.stepNo===2).status).toBe('approved');expect(data.find(x=>x.stepNo===3).status).toBe('pending');
  }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});

test('B05: Admin chấp nhận đề xuất FIFO từ giao diện',async({browser},testInfo)=>{
  const prefix='PMF_UI_ACCEPT';
  test.skip(!ready(prefix,['ADMIN','SALE']),'BLOCKED: dedicated pending tagged proposal/order/vehicle and ADMIN/SALE required');
  const sessions={};
  try{
    sessions.admin=await login(browser,'ADMIN',testInfo);sessions.sale=await login(browser,'SALE',testInfo);
    const admin=sessions.admin.page,sale=sessions.sale.page;
    const p=await checkedProposal(admin,prefix,'pending');
    test.skip(['pending','approved'].includes(p.row.exceptionStatus),'BLOCKED: FIFO proposal must not have an active exception');
    await taggedFixture(sale,'orders',p.orderId);
    const alloc=async()=>{const r=await sale.request.get(`${baseUrl()}/api/v1/orders/${p.orderId}/allocations`);expect(r.status()).toBe(200);return (await r.json()).data;};
    expect((await alloc()).filter(a=>!a.releasedAt)).toHaveLength(0);
    const path=`/api/v1/vehicle-proposals/${p.proposalId}/approve`;await guardVersion(admin,path,p.etag);
    await admin.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});await admin.locator('#tab-btn-proposals').click();
    const response=admin.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST');
    await admin.locator(`.btn-proposal-approve[data-id="${p.proposalId}"]`).click({timeout:30000});expect((await response).status()).toBe(200);
    const active=(await alloc()).filter(a=>!a.releasedAt);expect(active).toHaveLength(1);expect(active[0].vehicleId).toBe(p.vehicleId);
    const steps=await sale.request.get(`${baseUrl()}/api/v1/orders/${p.orderId}/approval-steps`);expect(steps.status()).toBe(200);
    const data=(await steps.json()).data.steps;expect(data.find(x=>x.stepNo===2).status).toBe('approved');expect(data.find(x=>x.stepNo===3).status).toBe('pending');
  }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
