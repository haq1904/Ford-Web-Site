'use strict';

const {test, expect}=require('@playwright/test');
const {baseUrl, credentials, fixtureId, login, taggedFixture}=require('./helpers');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64');

test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('D03/D04: Đăng ký kiểm tra biển và file rồi hoàn tất trên UI',async({browser},testInfo)=>{
  const caseKey='PMF_UI_REGISTRATION_WRITE_CASE_ID';
  const orderKey='PMF_UI_REGISTRATION_WRITE_ORDER_ID';
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
    !credentials('SALE')||!credentials('REGISTRATION')||!process.env[caseKey]||!process.env[orderKey],
    'BLOCKED: write flag, run ID, SALE/REGISTRATION and dedicated test case/order required');
  const caseId=fixtureId(caseKey),orderId=fixtureId(orderKey),sessions={};
  try{
    sessions.sale=await login(browser,'SALE',testInfo);
    sessions.registration=await login(browser,'REGISTRATION',testInfo);
    const sale=sessions.sale.page, page=sessions.registration.page;
    const order=await taggedFixture(sale,'orders',orderId);
    const meResponse=await page.request.get(`${baseUrl()}/api/v1/auth/me`);
    expect(meResponse.status()).toBe(200);
    const me=(await meResponse.json()).data;
    expect(me.roles).toHaveLength(1);
    expect(['registration','dangky']).toContain(String(me.roles[0]).toLowerCase());
    expect(me.user.id).not.toBe(order.saleId);
    const beforeResponse=await page.request.get(`${baseUrl()}/api/v1/registration-cases/${caseId}`);
    expect(beforeResponse.status()).toBe(200);
    const before=(await beforeResponse.json()).data;
    expect(before.orderId).toBe(orderId);
    expect(before.assignedTo).toBe(me.user.id);
    test.skip(before.status!=='accepted'||before.actionCapabilities?.updateResult!==true||before.licensePlate||before.resultFileId,
      'BLOCKED: fixture must be accepted, assigned, and have neither plate nor result file');
    await page.goto(`${baseUrl()}/registration/checklist?caseId=${caseId}`,{waitUntil:'domcontentloaded'});
    const selector=page.locator('#select-order-target');
    await expect(selector.locator(`option[value="${caseId}"]`)).toHaveCount(1,{timeout:30000});
    await selector.selectOption(caseId);
    const plate=page.locator('#api-case-plate'),complete=page.locator('#btn-complete-case');
    await expect(plate).toBeEnabled({timeout:30000});
    await expect(complete).toBeVisible();
    const writes=[];
    page.on('request',req=>{if(req.method()==='PATCH'&&new URL(req.url()).pathname===`/api/v1/registration-cases/${caseId}`)writes.push(req);});
    await plate.fill('');await complete.click();
    await expect(page.getByText('Thiếu biển số xe',{exact:true})).toBeVisible();
    expect(writes).toHaveLength(0);
    const value=`TEST-${process.env.PMF_RUN_ID.slice(-10)}`;
    await plate.fill(value);await complete.click();
    await expect(page.getByText('Thiếu file kết quả đăng ký',{exact:true})).toBeVisible();
    expect(writes).toHaveLength(0);
    await page.locator('#api-case-result-file').setInputFiles({name:`${process.env.PMF_RUN_ID}-registration.png`,mimeType:'image/png',buffer:png});
    const upload=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/files'&&r.request().method()==='POST');
    await page.locator('#btn-upload-result-file').click();
    const up=await upload;expect(up.status()).toBe(201);const fileId=(await up.json()).data.id;expect(fileId).toBeTruthy();
    await expect(page.locator('#api-case-result-file-status')).toContainText('Đã tải file giấy hẹn/kết quả',{timeout:30000});
    const update=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/registration-cases/${caseId}`&&r.request().method()==='PATCH');
    await complete.click();const result=await update;expect(result.status()).toBe(200);
    const after=await page.request.get(`${baseUrl()}/api/v1/registration-cases/${caseId}`);expect(after.status()).toBe(200);
    const current=(await after.json()).data;
    expect(current.status).toBe('completed');expect(current.licensePlate).toBe(value.toUpperCase());expect(current.resultFileId).toBe(fileId);
    await expect(page.locator('#api-case-readonly-banner')).toBeVisible({timeout:30000});
    await expect(plate).toBeDisabled();
  }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
