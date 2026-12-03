'use strict';

const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, fixtureId, testTag, login, taggedFixture, openOrder } = require('./helpers');

// Trace is opt-in: it may contain private data or authentication material.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(180000);
test.skip(!process.env.PMF_BASE_URL, 'BLOCKED: configure the production HTTPS URL before running');

const mayWrite = () => process.env.PMF_UI_ALLOW_WRITES === '1';
const have = roles => roles.every(role => credentials(role));
const needWrite = (roles, fixture) => !process.env.PMF_BASE_URL || !process.env.PMF_RUN_ID || !mayWrite() || !process.env[fixture] || !have(roles);

async function summary(page,id) {
  const res=await page.request.get(`${baseUrl()}/api/v1/orders/${id}/summary`);
  expect(res.status(),'Order summary must be available to this role').toBe(200);
  return (await res.json()).data;
}

async function confirmModal(page, responsePath) {
  await expect(page.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false');
  const response = page.waitForResponse(r => new URL(r.url()).pathname === responsePath && r.request().method() === 'POST', {timeout:30000});
  await page.locator('#pmf-modal-confirm-btn').click();
  const result = await response;
  expect(result.status(), `POST ${responsePath} must succeed`).toBe(200);
  return result;
}

test('H-01: Sale giữ xe 30 phút, Sale khác không giữ cùng xe', async ({browser},testInfo) => {
  test.skip(needWrite(['SALE','SALE_B'],'PMF_UI_HOLD_VEHICLE_ID'),
    'BLOCKED: explicitly enable writes and provide production URL, RUN_ID, two Sale accounts and a uniquely tagged available vehicle');
  const id=fixtureId('PMF_UI_HOLD_VEHICLE_ID');
  const a=await login(browser,'SALE',testInfo); let b;
  try {
    b=await login(browser,'SALE_B',testInfo);
    const meA=(await (await a.page.request.get(`${baseUrl()}/api/v1/auth/me`)).json()).data.user.id;
    const meB=(await (await b.page.request.get(`${baseUrl()}/api/v1/auth/me`)).json()).data.user.id;
    expect(meA).not.toBe(meB);
    const vehicle=await taggedFixture(a.page,'vehicles',id);
    expect(vehicle.internalCode).toBeTruthy();
    expect(vehicle.availabilityStatus).toBe('available');
    await a.page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
    await a.page.locator('#vin-filter-internal-code').fill(vehicle.internalCode);
    await a.page.locator('#vin-filter-internal-code').press('Enter');
    const button=a.page.locator(`.btn-create-hold-row[data-id="${id}"]`);
    await expect(button).toBeVisible({timeout:30000});
    const wait=a.page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/vehicles/${id}/holds`&&r.request().method()==='POST',{timeout:30000});
    const nav=a.page.waitForURL(url=>url.pathname==='/orders/create'&&Boolean(url.searchParams.get('holdId')),{timeout:30000});
    await button.click();
    const [response]=await Promise.all([wait,nav]);
    expect(response.status(),'Creating hold should succeed').toBe(201);
    const holdId=new URL(a.page.url()).searchParams.get('holdId');
    expect(holdId).toBeTruthy();
    const holdResponse=await a.page.request.get(`${baseUrl()}/api/v1/vehicle-holds/${holdId}`);
    expect(holdResponse.status(),'Fetching created hold should succeed').toBe(200);
    const hold=(await holdResponse.json()).data;
    expect(hold.vehicleId).toBe(id);
    expect(new Date(hold.expiresAt).getTime()-new Date(hold.startedAt).getTime()).toBe(30*60*1000);
    // Another Sale's UI may hide the action or expose it but receive a conflict.
    await b.page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
    await b.page.locator('#vin-filter-internal-code').fill(vehicle.internalCode);
    await b.page.locator('#vin-filter-internal-code').press('Enter');
    await expect(b.page.getByText(vehicle.internalCode,{exact:true}).first()).toBeVisible({timeout:30000});
    const other=b.page.locator(`.btn-create-hold-row[data-id="${id}"]`);
    if (await other.count()) {
      const second=b.page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/vehicles/${id}/holds`&&r.request().method()==='POST',{timeout:30000});
      await other.click();
      expect((await second).status()).toBe(409);
    } else {
      await expect(other).toHaveCount(0);
    }
  } finally { await Promise.all([a.context.close(),...(b?[b.context.close()]:[])]); }
});

test('A-01/A-02: gửi duyệt và chuỗi Kế toán → Admin → Giám đốc', async ({browser},testInfo) => {
  const roles=['SALE','ACCOUNTANT','ADMIN','MANAGER'];
  test.skip(needWrite(roles,'PMF_UI_APPROVAL_ORDER_ID'),
    'BLOCKED: enable writes and provide an isolated tagged cash order with signed TEST contract, confirmed deposit and allocated/held test vehicle');
  const id=fixtureId('PMF_UI_APPROVAL_ORDER_ID');
  const sessions={};
  try {
    for(const role of roles) sessions[role]=await login(browser,role,testInfo);
    const identities=[];
    for(const role of roles) identities.push((await (await sessions[role].page.request.get(`${baseUrl()}/api/v1/auth/me`)).json()).data.user.id);
    expect(new Set(identities).size,'Each role requires a distinct account').toBe(roles.length);
    const sale=sessions.SALE.page;
    const order=await taggedFixture(sale,'orders',id);
    expect(order.purchaseType,'Use a cash fixture to avoid making claims about bank disbursement').toBe('cash');
    const before=await summary(sale,id);
    test.skip(!Array.isArray(before.approvalSteps)||before.approvalSteps.length!==0,
      'BLOCKED: approval fixture must be an unsubmitted test draft');
    const payments=await sessions.ACCOUNTANT.page.request.get(`${baseUrl()}/api/v1/payment-requests?orderId=${id}&pageSize=100`);
    expect(payments.status()).toBe(200);
    const paymentRows=(await payments.json()).data;
    test.skip(!paymentRows.some(p=>p.status==='confirmed'&&['deposit','full'].includes(p.paymentType)),
      'BLOCKED: test order needs accountant-confirmed deposit/full before this scenario');
    await openOrder(sale,id);
    await expect(sale.locator('#contract-status-badge')).toContainText('đã ký',{ignoreCase:true,timeout:30000});
    await sale.getByRole('button',{name:'Gửi duyệt đơn'}).click();
    await confirmModal(sale,`/api/v1/orders/${id}/submit`);
    await expect.poll(async()=> (await summary(sale,id)).approvalSteps?.map(s=>s.status).join(','),{timeout:30000}).toBe('pending,pending,pending');
    for(const [step,role] of [[1,'ACCOUNTANT'],[2,'ADMIN'],[3,'MANAGER']]) {
      const page=sessions[role].page;
      await openOrder(page,id);
      const card=page.locator('#approvals-section-body .pmf-step-card').nth(step-1);
      await expect(card.getByRole('button',{name:'Duyệt',exact:true})).toBeVisible();
      await card.getByRole('button',{name:'Duyệt',exact:true}).click();
      await confirmModal(page,`/api/v1/orders/${id}/approval-steps/${step}/approve`);
      await expect.poll(async()=> (await summary(sale,id)).approvalSteps?.[step-1]?.status,{timeout:30000}).toBe('approved');
    }
    await openOrder(sale,id);
    await expect(sale.getByRole('button',{name:'Chỉnh sửa đơn'})).toHaveCount(0);
  } finally { await Promise.all(Object.values(sessions).map(s=>s.context.close())); }
});

test('DEL-01: Sale yêu cầu, Giám đốc duyệt xóa mềm', async ({browser},testInfo) => {
  test.skip(needWrite(['SALE','MANAGER'],'PMF_UI_DELETION_ORDER_ID'),
    'BLOCKED: enable writes and provide a separate uniquely tagged order with an approved step');
  const id=fixtureId('PMF_UI_DELETION_ORDER_ID');
  expect(id,'Do not reuse the approval fixture').not.toBe(process.env.PMF_UI_APPROVAL_ORDER_ID);
  const sale=await login(browser,'SALE',testInfo); let manager;
  try {
    manager=await login(browser,'MANAGER',testInfo);
    await taggedFixture(sale.page,'orders',id);
    const before=await summary(sale.page,id);
    test.skip(!before.approvalSteps?.some(s=>s.status==='approved') || before.deletionRequests?.some(r=>r.status==='pending'),
      'BLOCKED: fixture needs an approved step and no pending deletion request');
    await openOrder(sale.page,id);
    await sale.page.getByRole('button',{name:'Yêu cầu xóa đơn'}).click();
    await sale.page.locator('#deletion-req-reason').fill(`${testTag()} yêu cầu xóa đơn thử nghiệm`);
    const request= sale.page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${id}/deletion-requests`&&r.request().method()==='POST');
    await sale.page.locator('#pmf-modal-confirm-btn').click();
    const created=await request;
    expect(created.status()).toBe(201);
    const deletion=(await created.json()).data;
    await openOrder(manager.page,id);
    await expect(manager.page.getByRole('button',{name:'Duyệt xóa mềm'})).toBeVisible();
    await manager.page.getByRole('button',{name:'Duyệt xóa mềm'}).click();
    await confirmModal(manager.page,`/api/v1/order-deletion-requests/${deletion.id}/approve`);
    const after=await manager.page.request.get(`${baseUrl()}/api/v1/order-deletion-requests/${deletion.id}`);
    expect(after.status()).toBe(200);
    expect((await after.json()).data.status).toBe('approved');
  } finally { await Promise.all([sale.context.close(),...(manager?[manager.context.close()]:[])]); }
});

test('G-02: giao diện không cho xác nhận bàn giao khi thiếu thực thu', async ({browser},testInfo) => {
  test.skip(!process.env.PMF_BASE_URL||!credentials('SALE')||!process.env.PMF_RUN_ID||!process.env.PMF_UI_UNPAID_ORDER_ID,
    'BLOCKED: tagged unpaid test order and SALE credentials are required');
  const id=fixtureId('PMF_UI_UNPAID_ORDER_ID');
  const {context,page}=await login(browser,'SALE',testInfo);
  try {
    await taggedFixture(page,'orders',id);
    const data=await summary(page,id);
    const balance=data.paymentSummary?.balance;
    test.skip(typeof balance!=='string'||!/^\d+(?:\.\d+)?$/.test(balance)||BigInt(balance.replace('.',''))<=0n,
      'BLOCKED: fixture must expose a positive outstanding balance');
    await openOrder(page,id);
    const btn=page.getByRole('button',{name:/xác nhận đã bàn giao/i});
    if(await btn.count()) await expect(btn).toBeDisabled();
    else await expect(btn).toHaveCount(0);
    // UI-only negative check: does not substitute for a server-side bypass test.
  } finally { await context.close(); }
});

test('R-01/R-03: Sale tạo yêu cầu hoàn và Giám đốc duyệt riêng', async ({browser},testInfo) => {
  test.skip(needWrite(['SALE','MANAGER'],'PMF_UI_REFUND_ORDER_ID'),
    'BLOCKED: enable writes and provide a separate tagged cancelled order with verified TEST receipts and no pending payment/refund');
  const id=fixtureId('PMF_UI_REFUND_ORDER_ID');
  expect(id).not.toBe(process.env.PMF_UI_DELETION_ORDER_ID);
  const sale=await login(browser,'SALE',testInfo); let manager;
  try {
    manager=await login(browser,'MANAGER',testInfo);
    const order=await taggedFixture(sale.page,'orders',id);
    test.skip(order.status!=='cancelled','BLOCKED: refund fixture must already be cancelled');
    const all=await sale.page.request.get(`${baseUrl()}/api/v1/payment-requests?orderId=${id}&pageSize=100`);
    expect(all.status()).toBe(200);
    const payments=(await all.json()).data;
    test.skip(!payments.some(p=>p.status==='confirmed')||payments.some(p=>p.status==='pending'),
      'BLOCKED: fixture needs verified TEST receipts with no unverified request');
    const existing=await sale.page.request.get(`${baseUrl()}/api/v1/orders/${id}/refunds`);
    expect(existing.status()).toBe(200);
    test.skip((await existing.json()).data.some(r=>['pending','approved'].includes(r.status)),
      'BLOCKED: refund fixture already has an active request');
    await openOrder(sale.page,id);
    await sale.page.getByRole('button',{name:'Yêu cầu hoàn tiền',exact:true}).click();
    await sale.page.locator('#refund-create-reason').fill(`${testTag()} hoàn tiền mô phỏng, không chuyển tiền`);
    const create=sale.page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${id}/refunds`&&r.request().method()==='POST');
    await sale.page.locator('#pmf-modal-confirm-btn').click();
    const response=await create;
    expect(response.status()).toBe(201);
    const refund=(await response.json()).data;
    expect(refund.status).toBe('pending');
    await openOrder(manager.page,id);
    await manager.page.getByRole('button',{name:'Duyệt hoàn tiền',exact:true}).click();
    await confirmModal(manager.page,`/api/v1/refunds/${refund.id}/approve`);
    const after=await manager.page.request.get(`${baseUrl()}/api/v1/refunds/${refund.id}`);
    expect(after.status()).toBe(200);
    expect((await after.json()).data.status).toBe('approved');
    // No settlement is performed: the test does not claim funds were returned.
  } finally { await Promise.all([sale.context.close(),...(manager?[manager.context.close()]:[])]); }
});

test('G-03: Sale xác nhận bàn giao đủ điều kiện và đơn bị khóa', async ({browser},testInfo) => {
  test.skip(needWrite(['SALE'],'PMF_UI_HANDOVER_ORDER_ID')||process.env.PMF_UI_ALLOW_FINALIZE!=='1',
    'BLOCKED: finalization needs explicit PMF_UI_ALLOW_FINALIZE=1 and a separately tagged, fully ready TEST order');
  const id=fixtureId('PMF_UI_HANDOVER_ORDER_ID');
  const {context,page}=await login(browser,'SALE',testInfo);
  try {
    await taggedFixture(page,'orders',id);
    const data=await summary(page,id);
    const handoverId=data.handover?.id;
    test.skip(!handoverId,'BLOCKED: test order needs its own prepared handover');
    const ready=await page.request.get(`${baseUrl()}/api/v1/handovers/${handoverId}/readiness`);
    expect(ready.status()).toBe(200);
    test.skip((await ready.json()).data?.ready!==true,'BLOCKED: production says handover conditions are not met');
    await openOrder(page,id);
    const button=page.getByRole('button',{name:'Xác nhận đã bàn giao xe',exact:true});
    await expect(button).toBeEnabled({timeout:30000});
    await button.click();
    await confirmModal(page,`/api/v1/handovers/${handoverId}/complete`);
    const order=await page.request.get(`${baseUrl()}/api/v1/orders/${id}`);
    expect(order.status()).toBe(200);
    expect((await order.json()).data.status).toMatch(/^(delivered|completed)$/);
    await openOrder(page,id);
    await expect(page.getByRole('button',{name:'Chỉnh sửa đơn'})).toHaveCount(0);
  } finally { await context.close(); }
});
