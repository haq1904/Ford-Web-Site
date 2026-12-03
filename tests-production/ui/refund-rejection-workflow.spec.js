'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture,openOrder}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('C05/C06: yêu cầu đang chờ không thể sửa, từ chối có lý do và Sale gửi lại',async({browser},testInfo)=>{
 const o='PMF_UI_REFUND_REJECT_ORDER_ID',r='PMF_UI_REFUND_REJECT_ID';
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
  process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS!=='1'||!credentials('SALE')||!credentials('MANAGER')||!process.env[o]||!process.env[r],
 'BLOCKED: dedicated tagged order/pending refund, SALE/MANAGER and write/financial flags required');
 const orderId=fixtureId(o),refundId=fixtureId(r),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.manager=await login(browser,'MANAGER',testInfo);
  const sale=sessions.sale.page,manager=sessions.manager.page;
  const order=await taggedFixture(sale,'orders',orderId);test.skip(order.status!=='cancelled','BLOCKED: test order must be cancelled');
  const prior=await manager.request.get(`${baseUrl()}/api/v1/refunds/${refundId}`);expect(prior.status()).toBe(200);
  const refund=(await prior.json()).data;expect(refund.orderId).toBe(orderId);
  test.skip(refund.status!=='pending','BLOCKED: test refund must be pending');
  await openOrder(sale,orderId);
  await expect(sale.getByRole('button',{name:'Yêu cầu hoàn tiền',exact:true})).toHaveCount(0);
  const block=sale.locator('#refunds-subblock');
  await expect(block.getByRole('button',{name:/sửa|hủy yêu cầu/i})).toHaveCount(0);
  await openOrder(manager,orderId);
  const reject=manager.locator(`#refunds-subblock button[onclick*="${refundId}"]`).filter({hasText:'Từ chối hoàn tiền'});
  await expect(reject).toBeVisible();await reject.click();
  await manager.locator('#refund-reject-reason').fill('');await manager.locator('#pmf-modal-confirm-btn').click();
  await expect(manager.getByText('Vui lòng nhập lý do từ chối hoàn tiền.',{exact:true})).toBeVisible();
  const reason=`${process.env.PMF_RUN_ID} cần bổ sung lý do`;
  await manager.locator('#refund-reject-reason').fill(reason);
  const rejected=manager.waitForResponse(x=>new URL(x.url()).pathname===`/api/v1/refunds/${refundId}/reject`&&x.request().method()==='POST');
  await manager.locator('#pmf-modal-confirm-btn').click();expect((await rejected).status()).toBe(200);
  await openOrder(sale,orderId);await expect(sale.locator('#refunds-subblock')).toContainText(reason,{timeout:30000});
  await sale.getByRole('button',{name:'Yêu cầu hoàn tiền',exact:true}).click();
  await sale.locator('#refund-create-reason').fill(`${process.env.PMF_RUN_ID} đã bổ sung lý do`);
  const create=sale.waitForResponse(x=>new URL(x.url()).pathname===`/api/v1/orders/${orderId}/refunds`&&x.request().method()==='POST');
  await sale.locator('#pmf-modal-confirm-btn').click();const result=await create;expect(result.status()).toBe(201);
  const next=(await result.json()).data;expect(next.status).toBe('pending');expect(next.id).not.toBe(refundId);
  await openOrder(manager,orderId);
  const approve=manager.locator(`#refunds-subblock button[onclick*="${next.id}"]`).filter({hasText:'Duyệt hoàn tiền'});
  await expect(approve).toBeVisible();await approve.click();
  const decision=manager.waitForResponse(x=>new URL(x.url()).pathname===`/api/v1/refunds/${next.id}/approve`&&x.request().method()==='POST');
  await manager.locator('#pmf-modal-confirm-btn').click();expect((await decision).status()).toBe(200);
  const after=await manager.request.get(`${baseUrl()}/api/v1/refunds/${next.id}`);expect(after.status()).toBe(200);
  expect((await after.json()).data.status).toBe('approved');
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
