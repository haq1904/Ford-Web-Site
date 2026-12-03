'use strict';
// Live tests: all business writes are disabled unless explicitly enabled.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {randomUUID}=require('node:crypto');
const {Session,validateBase,expectStatus,id,etag,uploadForm}=require('./client');
const {parseVehicleXlsx,buildXlsxFromRows,TEMPLATE_HEADERS}=require('../../src/modules/vehicles/import-xlsx');

const enabled=process.env.PMF_RUN_API==='1';
const writing=process.env.PMF_ALLOW_WRITES==='1';
const evidenceAllowed=process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS==='1';
const day=()=>new Date().toISOString().slice(0,10);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PDF=Buffer.from('%PDF-1.4\n% TEST ONLY - NOT A REAL SIGNED DOCUMENT\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64');

function loadFixtures(){
  if(!process.env.PMF_FIXTURES_PATH)throw new Error('PMF_FIXTURES_PATH must name a JSON file with isolated TEST fixtures');
  const value=JSON.parse(readFileSync(process.env.PMF_FIXTURES_PATH,'utf8'));
  if(!/^TEST-[A-Za-z0-9_-]{4,40}$/.test(value.runId||''))throw new Error('Fixture runId must start TEST- and identify this run');
  for(const name of ['variantId','colorId'])if(!UUID.test(value[name]||''))throw new Error(`Fixture ${name} must be a UUID`);
  const vehicles=['availableVehicleId','refundVehicleId','queueVehicleId','loanVehicleId','approvedLoanVehicleId','timeoutVehicleId','rejectAccountantVehicleId','rejectAdminVehicleId','rejectManagerVehicleId','raceVehicleId'].map(k=>value[k]).filter(Boolean).map(x=>String(x).toLowerCase());
  if(new Set(vehicles).size!==vehicles.length)throw new Error('Each production test scenario requires its own test vehicle');
  return value;
}
function role(name){const key=name==='SALE2'?'SALE_B':name;return {username:process.env[`PMF_${key}_USERNAME`],password:process.env[`PMF_${key}_PASSWORD`]};}
const cases=enabled?test:test.skip;
cases('production API: sessions, roles and core order scenarios',async t=>{
 const base=validateBase(process.env.PMF_BASE_URL); const f=loadFixtures();
 const s={}; t.after(async()=>Promise.all(Object.values(s).map(session=>session.logout())));
 for(const name of ['SALE','ACCOUNTANT','ADMIN','MANAGER']){
   const credentials=role(name);s[name]=new Session(base);await s[name].login(credentials.username,credentials.password);
 }
 if(role('SALE2').username&&role('SALE2').password){s.SALE2=new Session(base);await s.SALE2.login(role('SALE2').username,role('SALE2').password);}
 if(role('REGISTRATION').username&&role('REGISTRATION').password){s.REGISTRATION=new Session(base);await s.REGISTRATION.login(role('REGISTRATION').username,role('REGISTRATION').password);}
 if(role('REGISTRATION_B').username&&role('REGISTRATION_B').password){s.REGISTRATION_B=new Session(base);await s.REGISTRATION_B.login(role('REGISTRATION_B').username,role('REGISTRATION_B').password);}
 for(const [name,codes] of Object.entries({SALE:['sale'],SALE2:['sale'],ACCOUNTANT:['accountant','ketoan'],ADMIN:['admin'],MANAGER:['manager','quanly'],REGISTRATION:['registration','dangky'],REGISTRATION_B:['registration','dangky']})){
   if(s[name]&&!s[name].roles.some(role=>codes.includes(String(role).toLowerCase())))throw new Error(`${name} test account lacks expected role`);
 }
 if(new Set(Object.values(s).map(session=>session.userId)).size!==Object.values(s).length)throw new Error('Each configured role must use a distinct test account');
 const c=async(roleName,method,path,body,opts={})=>s[roleName].call(method,`/api/v1${path}`,{body,...opts});
 const ok=(response,status,step)=>{expectStatus(response,status,step);return response;};
 const uid=(value,field)=>{if(typeof value!=='string'||!UUID.test(value))throw new Error(`Fixture ${field} must be a UUID`);return value;};
 const artifact=(label,value)=>t.diagnostic(`${f.runId} ${label}=${value}`);
 async function notification(roleName,eventType,orderId){
   const result=ok(await c(roleName,'GET','/notifications?pageSize=100&sort=-createdAt'),200,`${roleName} notifications`);
   assert.ok(Array.isArray(result.data),`${roleName} notification list must be an array`);
   const found=result.data.find(n=>n.eventType===eventType&&n.targetType==='order'&&n.targetId===orderId);
   assert.ok(found,`${roleName} must receive ${eventType} for the test order`);return found;
 }
 async function checkVehicle(vehicleId){
   const vehicle=ok(await c('ADMIN','GET',`/vehicles/${vehicleId}`),200,'verify test vehicle').data;
   assert.equal(vehicle.variantId,f.variantId,'vehicle variant must match test fixture');
   assert.equal(vehicle.colorId,f.colorId,'vehicle color must match test fixture');
   assert.equal(vehicle.availabilityStatus,'available','test vehicle must be available');
   assert.ok(typeof vehicle.note==='string'&&vehicle.note.includes(f.runId),'vehicle note must contain the exact RUN_ID before it can be used');
 }
 async function upload(roleName,scope,name,mime,bytes){return id(ok(await c(roleName,'POST','/files',uploadForm(scope,`${f.runId}-${name}`,mime,bytes)),201,'upload test evidence'),'upload');}
 async function customer(kind='individual',roleName='SALE'){
   const data=kind==='company'?{customerType:'company',legalName:`${f.runId} DOANH NGHIEP TEST`}:{customerType:'individual',legalName:`${f.runId} KHACH TEST`};
   const result=ok(await c(roleName,'POST','/customers',data),201,'create test customer');const customerId=id(result,'customer');artifact('customer',customerId);return customerId;
 }
 async function makeOrder({customerId,holdId,purchaseType='cash',price='100000000.00',variantId=f.variantId,colorId=f.colorId,items}){
   const input={customerId,purchaseType,variantId,colorId,salePrice:price,note:`${f.runId} synthetic test`,...(holdId?{holdId}:{}),...(items?{items}:{})};
   const response=ok(await c('SALE','POST','/orders',input),201,'create draft');artifact('order',id(response,'order'));return response;
 }
 async function attachContract(order,expectedTemplate){
   const doc=ok(await c('SALE','POST',`/orders/${id(order,'order')}/documents`,{documentType:'contract'},{ifMatch:etag(order,'order')}),201,'create contract');
   const otherTemplate=['individual_cash','individual_bank_loan','company_cash','company_bank_loan'].find(code=>code!==expectedTemplate);
   const wrongTemplate=await c('SALE','POST',`/documents/${id(doc,'document')}/versions`,{templateCode:otherTemplate},{ifMatch:etag(doc,'document')});
   assert.equal(wrongTemplate.status,422,'sale cannot replace the fixed template with one for another purchase/customer type');
   const version=ok(await c('SALE','POST',`/documents/${id(doc,'document')}/versions`,{},{ifMatch:etag(doc,'document')}),201,'generate contract');
   assert.equal(version.data.templateCode,expectedTemplate,'incorrect selected contract template');
   const preview=ok(await c('SALE','GET',`/document-versions/${id(version,'version')}/preview`),200,'contract preview');
   assert.equal(preview.data.templateCode,expectedTemplate,'preview template differs');
   const snapshot=preview.data.snapshot;
   assert.ok(snapshot&&snapshot.order,'contract preview must expose a server-built order snapshot');
   const actualCustomer=ok(await c('SALE','GET',`/customers/${order.data.customerId}`),200,'read customer to compare with contract snapshot').data;
   for(const [snapshotField,expected] of Object.entries({id:order.data.id,order_code:order.data.orderCode,customer_id:order.data.customerId,sale_id:order.data.saleId,purchase_type:order.data.purchaseType,variant_id:order.data.variantId,color_id:order.data.colorId,sale_price:order.data.salePrice,customer_type:actualCustomer.customerType,legal_name:actualCustomer.legalName})){
     assert.equal(snapshot.order[snapshotField],expected,`contract snapshot field ${snapshotField} differs from its order/customer`);
   }
   assert.equal(snapshot.documentType,'contract');
   assert.equal(snapshot.templateMeta?.code,expectedTemplate,'snapshot must identify the selected fixed template');
   assert.ok(Array.isArray(snapshot.templateMeta?.clauses)&&snapshot.templateMeta.clauses.length>0,'fixed contract clauses must be present in the preview');
   const altered=await c('SALE','POST',`/documents/${doc.data.id}/versions`,{clauses:[{key:'TEST-UNAUTHORIZED',summary:'TEST changed terms'}]},{ifMatch:doc.etag});
   assert.equal(altered.status,422,'server must reject client-supplied contract terms');
   const replacement=await c('SALE','POST',`/documents/${doc.data.id}/versions`,{dataSnapshot:{order:{sale_price:'1.00'}}},{ifMatch:doc.etag});
   assert.equal(replacement.status,422,'server must reject client-supplied contract snapshot');
   const after=ok(await c('SALE','GET',`/document-versions/${version.data.id}/preview`),200,'read contract preview after rejected edits');
   assert.ok(JSON.stringify(after.data.snapshot)===JSON.stringify(snapshot),'rejected edits must not change the existing contract snapshot');
   const fileId=await upload('SALE','contract','TEST-contract.pdf','application/pdf',PDF);
   ok(await c('SALE','POST',`/documents/${doc.data.id}/signed-versions`,{fileId,sourceVersionId:version.data.id},{ifMatch:doc.etag}),201,'attach test-only signed contract');
 }
 async function deposit(order,amount='10000000.00'){
   const toCents=value=>{assert.match(String(value),/^\d+(?:\.\d{1,2})?$/);const [whole,fraction='']=String(value).split('.');return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));};
   const before=ok(await c('SALE','GET',`/orders/${order.data.id}/payment-summary`),200,'payment summary before request').data;
   const request=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'deposit',amount,method:'test',note:`${f.runId} SIMULATED ONLY`}),201,'request deposit');
   const pending=ok(await c('SALE','GET',`/orders/${order.data.id}/payment-summary`),200,'payment summary with pending request').data;
   assert.equal(toCents(pending.confirmedPaid),toCents(before.confirmedPaid),'pending request must not count as received money');
   const blocked=await c('SALE','POST',`/payment-requests/${request.data.id}/confirm`,{confirmedAmount:amount},{ifMatch:request.etag});
   assert.equal(blocked.status,403,'sale must not confirm payment');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${request.data.id}/confirm`,{confirmedAmount:amount},{ifMatch:etag(request,'payment')}),200,'confirm simulated deposit');
   const confirmed=ok(await c('SALE','GET',`/orders/${order.data.id}/payment-summary`),200,'payment summary after confirmation').data;
   assert.equal(toCents(confirmed.confirmedPaid)-toCents(before.confirmedPaid),toCents(amount),'confirmed deposit must be counted exactly once');
   return request;
 }
 async function submitAndApprove(order){
   const submitted=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:etag(order,'order')}),200,'submit order');
   await notification('ACCOUNTANT','order.submitted',order.data.id);
   const before=await c('MANAGER','POST',`/orders/${order.data.id}/approval-steps/3/approve`,{},{ifMatch:submitted.etag});
   assert.ok([409,422].includes(before.status),'director cannot approve before previous steps');
   const a=ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:etag(submitted,'submitted order')}),200,'accountant approval');
   await notification('ADMIN','order.approval.approve',order.data.id);
   const edit=await c('SALE','PATCH',`/orders/${order.data.id}`,{note:`${f.runId} must fail`},{ifMatch:a.etag});
   assert.equal(edit.status,409,'ordinary edits must stop after approval');
   const b=ok(await c('ADMIN','POST',`/orders/${order.data.id}/approval-steps/2/approve`,{},{ifMatch:etag(a,'step 1')}),200,'admin approval');
   await notification('MANAGER','order.approval.approve',order.data.id);
   return ok(await c('MANAGER','POST',`/orders/${order.data.id}/approval-steps/3/approve`,{},{ifMatch:etag(b,'step 2')}),200,'director approval');
 }
 await t.test('read-only sessions and unauthorized action',async()=>{
   const me=ok(await c('SALE','GET','/auth/me'),200,'sale session');assert.ok(me.data?.user?.id);
   const anonymous=await fetch(`${base}/api/v1/orders`,{redirect:'manual'});assert.equal(anonymous.status,401,'orders must require authentication');
 });
 await t.test('two Sale sessions concurrently claim the same test vehicle',async t=>{
   if(!writing)return t.skip('Requires PMF_ALLOW_WRITES=1');
   if(!s.SALE2||!f.raceVehicleId)return t.skip('Requires separate SALE_B and raceVehicleId');
   const vehicleId=uid(f.raceVehicleId,'raceVehicleId');await checkVehicle(vehicleId);
   const results=await Promise.all([
     c('SALE','POST',`/vehicles/${vehicleId}/holds`,{}),
     c('SALE2','POST',`/vehicles/${vehicleId}/holds`,{}),
   ]);
   assert.deepEqual(results.map(r=>r.status).sort((a,b)=>a-b),[201,409], 'exactly one concurrent hold succeeds');
   artifact('concurrentHold',id(results.find(r=>r.status===201),'concurrent hold'));
   t.diagnostic('Concurrent API responses do not by themselves prove the database has exactly one active claim; verify with MCP DB.');
 });
 await t.test('available vehicle: hold, contract, approval, invoice and handover',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Set PMF_ALLOW_WRITES=1 and PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1 for simulated finance writes');
   if(!f.availableVehicleId)return t.skip('Fixture availableVehicleId is required');
   if(!s.REGISTRATION)return t.skip('PMF_REGISTRATION credentials are required for the complete lifecycle');
   const vehicleId=uid(f.availableVehicleId,'availableVehicleId');await checkVehicle(vehicleId);const cust=await customer();
   const hold=ok(await c('SALE','POST',`/vehicles/${vehicleId}/holds`,{}),201,'hold vehicle');artifact('hold',id(hold,'hold'));
   const minutes=(Date.parse(hold.data.expiresAt)-Date.parse(hold.data.startedAt))/60000;
   assert.ok(minutes>0&&minutes<=30,'hold deadline must be 30 minutes or less');
   if(s.SALE2)assert.equal((await c('SALE2','POST',`/vehicles/${vehicleId}/holds`,{})).status,409,'second sale cannot hold the same vehicle');
   else t.diagnostic('SKIP H-01 second sale: PMF_SALE_B credentials not configured');
   let order=await makeOrder({customerId:cust,holdId:hold.data.id,items:[{itemType:'accessory',description:`${f.runId} simulated surcharge`,quantity:'1',unitPrice:'2000000.00'}]});
   await t.test('A03/E08: persisted order belongs to the customer and hold; stale versions and CSRF are rejected',async()=>{
     const stored=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read new draft');
     assert.equal(stored.data.customerId,cust,'draft must retain selected customer');
     assert.equal(stored.data.saleId,s.SALE.userId,'draft must belong to creating sale');
     assert.equal(stored.data.variantId,f.variantId);assert.equal(stored.data.colorId,f.colorId);
     const attached=ok(await c('SALE','GET',`/vehicle-holds/${hold.data.id}`),200,'read order hold');
     assert.equal(attached.data.orderId,order.data.id,'hold must point to the saved order');
     assert.equal(attached.data.vehicleId,vehicleId,'hold must remain on the selected vehicle');
     const reused=await c('SALE','POST','/orders',{customerId:cust,purchaseType:'cash',variantId:f.variantId,colorId:f.colorId,salePrice:'100000000.00',note:`${f.runId} duplicate hold`,holdId:hold.data.id});
     assert.equal(reused.status,409,'same hold cannot be attached to another order');
     if(s.SALE2){
       const otherCustomer=await customer('individual','SALE2');
       const other=await c('SALE2','POST','/orders',{customerId:otherCustomer,purchaseType:'cash',variantId:f.variantId,colorId:f.colorId,salePrice:'100000000.00',note:`${f.runId} wrong owner`,holdId:hold.data.id});
       assert.ok([403,404].includes(other.status),'different sale cannot use another sale hold');
     }
     const noCsrf=await c('SALE','PATCH',`/orders/${order.data.id}`,{note:`${f.runId} CSRF must fail`},{ifMatch:stored.etag,omitCsrf:true});
     assert.equal(noCsrf.status,403,'missing CSRF token must reject a write');
     const unchanged=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read order after blocked CSRF');
     assert.equal(unchanged.data.note,stored.data.note,'blocked request must not change the order');
     const changed=ok(await c('SALE','PATCH',`/orders/${order.data.id}`,{note:`${f.runId} draft saved`},{ifMatch:stored.etag}),200,'update draft');
     assert.equal((await c('SALE','PATCH',`/orders/${order.data.id}`,{note:`${f.runId} stale write`},{ifMatch:stored.etag})).status,412,'old ETag must not overwrite a newer draft');
     const after=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read updated draft');
     assert.equal(after.data.note,`${f.runId} draft saved`);
     order=changed;
     const body={customerId:cust,purchaseType:'cash',variantId:f.variantId,colorId:f.colorId,salePrice:'100000000.00',note:`${f.runId} idempotent draft`};
     const key=randomUUID();
     const created=ok(await c('SALE','POST','/orders',body,{key}),201,'create idempotent draft');
     const replay=ok(await c('SALE','POST','/orders',body,{key}),201,'replay same draft');
     assert.equal(replay.data.id,created.data.id,'same request key must replay original order');
     assert.equal((await c('SALE','POST','/orders',{...body,note:`${f.runId} altered body`},{key})).status,409,'same key with different body must conflict');
     artifact('idempotentDraft',created.data.id);
   });
   await attachContract(order,'individual_cash');await deposit(order);
   let approved=await submitAndApprove(order);
   const duplicate=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'deposit',amount:'10000000.00',note:`${f.runId} DUPLICATE`}),201,'second deposit request');
   const duplicateDecision=await c('ACCOUNTANT','POST',`/payment-requests/${duplicate.data.id}/confirm`,{confirmedAmount:'10000000.00'},{ifMatch:duplicate.etag});
   assert.equal(duplicateDecision.status,409,'second confirmed deposit must be rejected');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${duplicate.data.id}/reject`,{reason:'TEST duplicate deposit'},{ifMatch:duplicate.etag}),200,'reject duplicate request');
   const due=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'installment',amount:'90000000.00',note:`${f.runId} SIMULATED`}),201,'request remaining');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${due.data.id}/confirm`,{confirmedAmount:'90000000.00'},{ifMatch:due.etag}),200,'confirm remaining');
   assert.equal((await c('SALE','POST',`/orders/${order.data.id}/registration-case`,{note:f.runId})).status,422,'registration cannot start before invoice and inspection');
   const invoice=ok(await c('SALE','POST',`/orders/${order.data.id}/invoice-requests`,{note:f.runId}),201,'request invoice');
   assert.equal((await c('SALE','POST',`/invoice-requests/${invoice.data.id}/complete`,{invoiceNumber:`${f.runId}-DENIED`,issuedDate:day()},{ifMatch:invoice.etag})).status,403,'sale must not confirm invoice');
   const unpaidSurcharge=ok(await c('SALE','GET',`/orders/${order.data.id}/payment-summary`),200,'read unpaid surcharge');
   assert.equal(unpaidSurcharge.data.totalDue,'102000000.00');
   assert.equal(unpaidSurcharge.data.confirmedPaid,'100000000.00');
   assert.equal(unpaidSurcharge.data.balance,'2000000.00');
   const earlyInvoice=await c('ACCOUNTANT','POST',`/invoice-requests/${invoice.data.id}/complete`,{invoiceNumber:`${f.runId}-INVOICE`,issuedDate:day()},{ifMatch:invoice.etag});
   assert.equal(earlyInvoice.status,422,'invoice must be blocked when the accessory surcharge is not paid');
   assert.equal((await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'installment',amount:'2000000.01',note:`${f.runId} over limit`})).status,422,'payment request exceeding remaining balance must fail 422');
   const surcharge=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'installment',amount:'2000000.00',note:`${f.runId} accessory surcharge SIMULATED`}),201,'request accessory payment');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${surcharge.data.id}/confirm`,{confirmedAmount:'2000000.00'},{ifMatch:surcharge.etag}),200,'confirm accessory payment');
   ok(await c('ACCOUNTANT','POST',`/invoice-requests/${invoice.data.id}/complete`,{invoiceNumber:`${f.runId}-INVOICE`,issuedDate:day()},{ifMatch:invoice.etag}),200,'confirm simulated invoice');
   const ho=ok(await c('SALE','POST',`/orders/${order.data.id}/handover`,{note:f.runId},{ifMatch:approved.etag}),201,'create handover');
   assert.equal((await c('SALE','POST',`/orders/${order.data.id}/registration-case`,{note:f.runId})).status,422,'registration cannot start before inspection is confirmed');
   const photo=await upload('SALE','handover','inspection.png','image/png',PNG);
   const inspection=ok(await c('SALE','POST',`/handovers/${ho.data.id}/inspection`,{fileId:photo},{ifMatch:ho.etag}),200,'inspect vehicle');
   const reg=ok(await c('SALE','POST',`/orders/${order.data.id}/registration-case`,{note:f.runId}),201,'create registration');
   const adminReadReg=await c('ADMIN','GET',`/registration-cases/${reg.data.id}`);
   assert.ok([403,404].includes(adminReadReg.status),'admin must not read registration cases');
   const sharedCase=ok(await c('REGISTRATION','GET',`/registration-cases/${reg.data.id}`),200,'registration reads case on shared queue');
   const accept=ok(await c('REGISTRATION','POST',`/registration-cases/${reg.data.id}/accept`,{},{ifMatch:sharedCase.etag}),200,'accept registration');
   assert.equal(accept.data.actionCapabilities?.updateResult,true,'registration must be offered result update');
   const saleCase=ok(await c('SALE','GET',`/registration-cases/${reg.data.id}`),200,'sale reads registration');
   assert.equal(saleCase.data.actionCapabilities?.updateResult,false,'sale must not be offered registration result update');
   assert.equal((await c('SALE','PATCH',`/registration-cases/${reg.data.id}`,{licensePlate:'TEST-DENIED'},{ifMatch:saleCase.etag})).status,403,'sale must not enter the registration result');
   if(s.REGISTRATION_B){
     const other=await c('REGISTRATION_B','GET',`/registration-cases/${reg.data.id}`);
     assert.equal(other.status,200,'registration peers share queue access');
   } else t.diagnostic('SKIP registration scope: PMF_REGISTRATION_B credentials not configured');
   const proof=await upload('REGISTRATION','registration-result','registration.png','image/png',PNG);
   assert.equal((await c('REGISTRATION','PATCH',`/registration-cases/${reg.data.id}`,{status:'completed',licensePlate:'TEST-PLATE'},{ifMatch:accept.etag})).status,422,'registration cannot complete without a result file');
   assert.equal((await c('REGISTRATION','PATCH',`/registration-cases/${reg.data.id}`,{status:'completed',resultFileId:proof},{ifMatch:accept.etag})).status,422,'registration cannot complete without a license plate');
   ok(await c('REGISTRATION','PATCH',`/registration-cases/${reg.data.id}`,{status:'completed',licensePlate:`TEST-${f.runId.slice(-12)}`,resultFileId:proof},{ifMatch:accept.etag}),200,'complete registration');
   const fresh=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read order');
   const doc=ok(await c('SALE','POST',`/orders/${order.data.id}/documents`,{documentType:'handover'},{ifMatch:fresh.etag}),201,'create handover document');
   const signed=await upload('SALE','handover','handover.pdf','application/pdf',PDF);
   ok(await c('SALE','POST',`/documents/${doc.data.id}/signed-versions`,{fileId:signed},{ifMatch:doc.etag}),201,'attach handover document');
   const completed=ok(await c('SALE','POST',`/handovers/${ho.data.id}/complete`,{handoverAt:new Date().toISOString(),signedDocumentId:doc.data.id},{ifMatch:inspection.etag}),200,'complete simulated handover');
   assert.equal(completed.data.status,'delivered');
   const final=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read completed order');
   assert.equal((await c('SALE','PATCH',`/orders/${order.data.id}`,{note:`${f.runId} blocked`},{ifMatch:final.etag})).status,409,'delivered order must be locked');
 });
 await t.test('deletion approval and refund are distinct decisions',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Requires PMF_ALLOW_WRITES=1 and PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1');
   if(!f.refundVehicleId)return t.skip('Fixture refundVehicleId is required');
   const vehicleId=uid(f.refundVehicleId,'refundVehicleId');await checkVehicle(vehicleId);const cust=await customer();
   const hold=ok(await c('SALE','POST',`/vehicles/${vehicleId}/holds`,{}),201,'hold refund vehicle');
   const order=await makeOrder({customerId:cust,holdId:hold.data.id});await attachContract(order,'individual_cash');await deposit(order);
   const extra=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'installment',amount:'2000000.00',note:`${f.runId} simulated additional customer payment`}),201,'request additional payment');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${extra.data.id}/confirm`,{confirmedAmount:'2000000.00'},{ifMatch:extra.etag}),200,'confirm additional payment');
   const sub=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit refund case');
   const a=ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:sub.etag}),200,'approve deposit');
   const deletion=ok(await c('SALE','POST',`/orders/${order.data.id}/deletion-requests`,{reason:`${f.runId} synthetic cancellation`},{ifMatch:a.etag}),201,'request deletion');
   ok(await c('MANAGER','POST',`/order-deletion-requests/${deletion.data.id}/approve`,{},{ifMatch:deletion.etag}),200,'approve deletion');
   let refund=ok(await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} synthetic refund`}),201,'request refund');
   assert.equal(refund.data.status,'pending');
   assert.equal(refund.data.amount,'12000000.00','refund must include entire deposit and additional customer payment, without fees');
   await notification('MANAGER','refund.requested',order.data.id);
   const attemptedEdit=await c('SALE','PATCH',`/refunds/${refund.data.id}`,{reason:`${f.runId} attempt to edit pending refund`},{ifMatch:refund.etag});
   assert.ok([403,404,405,409,422].includes(attemptedEdit.status),'sale cannot edit a pending refund request');
   const attemptedCancel=await c('SALE','DELETE',`/refunds/${refund.data.id}`,{},{ifMatch:refund.etag});
   assert.ok([403,404,405,409,422].includes(attemptedCancel.status),'sale cannot cancel a pending refund request');
   const pending=ok(await c('SALE','GET',`/refunds/${refund.data.id}`),200,'read pending refund after unauthorized changes');
   assert.equal(pending.data.status,'pending');assert.equal(pending.data.reason,`${f.runId} synthetic refund`);
   assert.equal((await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} duplicate pending`})).status,409,'cannot create a second pending refund');
   assert.ok([403,404].includes((await c('SALE','POST',`/refunds/${refund.data.id}/approve`,{},{ifMatch:refund.etag})).status),'sale cannot approve refund');
   assert.equal((await c('MANAGER','POST',`/refunds/${refund.data.id}/reject`,{reason:' '},{ifMatch:refund.etag})).status,422,'refund rejection requires a reason');
   const why=`${f.runId} refund requires more detail`;
   const declined=ok(await c('MANAGER','POST',`/refunds/${refund.data.id}/reject`,{reason:why},{ifMatch:refund.etag}),200,'reject refund');
   assert.equal(declined.data.status,'rejected');
   const rejectionNotice=await notification('SALE','refund.rejected',order.data.id);
   assert.ok(rejectionNotice.body?.includes(why),'sale must see the refund rejection reason');
   refund=ok(await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} corrected refund`}),201,'resubmit refund');
   assert.equal(refund.data.status,'pending');
   const decision=ok(await c('MANAGER','POST',`/refunds/${refund.data.id}/approve`,{},{ifMatch:refund.etag}),200,'approve refund');
   assert.equal(decision.data.status,'approved','approval must not record refund as completed');
   await notification('ACCOUNTANT','refund.approved',order.data.id);
   assert.equal((await c('ACCOUNTANT','POST',`/refunds/${refund.data.id}/complete`,{},{ifMatch:decision.etag})).status,422,'evidence is required');
   const evidence=await upload('ACCOUNTANT','refund','refund-proof.pdf','application/pdf',PDF);
   const settled=ok(await c('ACCOUNTANT','POST',`/refunds/${refund.data.id}/complete`,{evidenceFileId:evidence},{ifMatch:decision.etag}),200,'record simulated refund');
   assert.equal(settled.data.status,'completed');
   await notification('SALE','refund.completed',order.data.id);
   assert.notEqual((await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} duplicate`})).status,201,'cannot refund same funds twice');
 });
 await t.test('four contract combinations select distinct templates',async t=>{
   if(!writing)return t.skip('Requires PMF_ALLOW_WRITES=1');
   const individual=await customer(),company=await customer('company');
   for(const [customerId,purchaseType,template] of [[individual,'cash','individual_cash'],[individual,'bank_loan','individual_bank_loan'],[company,'cash','company_cash'],[company,'bank_loan','company_bank_loan']]){
     const order=await makeOrder({customerId,purchaseType});await attachContract(order,template);
   }
 });
 await t.test('B04/B05: Excel preview, validation, import and automatic FIFO proposal',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Requires write and simulated financial event flags');
   if(!f.importXlsxPath||!f.importVariantId||!f.importColorId||f.importQueueDedicated!==true){
     return t.skip('Requires importXlsxPath, importVariantId, importColorId and importQueueDedicated=true');
   }
   const variantId=uid(f.importVariantId,'importVariantId'),colorId=uid(f.importColorId,'importColorId');
   assert.ok(variantId!==f.variantId||colorId!==f.colorId,'import queue must be separate from the general test queue');
   const bytes=readFileSync(f.importXlsxPath);
   const parsed=parseVehicleXlsx(bytes);
   assert.equal(parsed.rows.length,1,'test XLSX must contain exactly one isolated vehicle row');
   const row=parsed.rows[0];
   assert.ok(typeof row.note==='string'&&row.note.includes(f.runId),'imported vehicle note must contain this exact test run ID');
   assert.ok(typeof row.internalCode==='string'&&row.internalCode.includes(f.runId),'internal code must contain this exact test run ID');
   assert.ok(typeof row.vin==='string'&&row.vin.trim(),'operator must provide an authorized unique test VIN in the workbook');
   const byCode=`/vehicles?internalCode=${encodeURIComponent(row.internalCode)}&pageSize=100`;
   const byVin=`/vehicles?vin=${encodeURIComponent(row.vin)}&pageSize=100`;
   async function absent(){
     const code=ok(await c('ADMIN','GET',byCode),200,'check test internal code');
     const vin=ok(await c('ADMIN','GET',byVin),200,'check test VIN');
     assert.ok(Array.isArray(code.data)&&!code.data.some(v=>v.internalCode===row.internalCode),'test internal code already exists');
     assert.ok(Array.isArray(vin.data)&&!vin.data.some(v=>v.vin===row.vin),'test VIN already exists');
   }
   const queuePath=`/vehicle-proposal-queue?variantId=${encodeURIComponent(variantId)}&colorId=${encodeURIComponent(colorId)}&pageSize=100`;
   const queueBefore=ok(await c('ADMIN','GET',queuePath),200,'preflight isolated import queue');
   assert.ok(Array.isArray(queueBefore.data)&&queueBefore.data.length===0,'isolated import queue must be empty');
   await absent();
   const form=buffer=>{const value=new FormData();value.set('file',new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'test-vehicles.xlsx');return value;};
   assert.equal((await c('SALE','POST','/vehicle-imports/preview',form(bytes))).status,403,'sale cannot import vehicles');
   const invalidBytes=buildXlsxFromRows([TEMPLATE_HEADERS,[row.internalCode,row.vin,row.engineNumber||'',row.variantCode||'',row.variantName||'',row.colorCode||'',row.colorName||'','OK',row.modelYear||'',row.actualArrivalDate||'',row.location||'',row.note]]);
   const invalid=ok(await c('ADMIN','POST','/vehicle-imports/preview',form(invalidBytes)),200,'preview invalid test workbook');
   assert.equal(invalid.data.canCommit,false,'invalid source status must be rejected');
   assert.equal((await c('ADMIN','POST',`/vehicle-imports/${invalid.data.importId}/commit`,{})).status,422,'invalid preview cannot be committed');
   await absent();
   const preview=ok(await c('ADMIN','POST','/vehicle-imports/preview',form(bytes)),200,'preview isolated workbook');
   artifact('importPreview',preview.data.importId);
   assert.equal(preview.data.canCommit,true,'operator workbook must pass preview validation');
   assert.equal(preview.data.totalRows,1);
   const imported=preview.data.rows[0];
   assert.equal(imported.parsedData.variantId,variantId);
   assert.equal(imported.parsedData.colorId,colorId);
   assert.equal(imported.parsedData.availabilityStatus,'available','automatic proposal needs an available vehicle');
   assert.equal(imported.vehicleId,null,'preview does not yet create a vehicle');
   await absent();
   const order=await makeOrder({customerId:await customer(),variantId,colorId});
   await attachContract(order,'individual_cash');await deposit(order);
   const sent=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit import waiting order');
   ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:sent.etag}),200,'confirm import waiting order');
   const secondOrder=await makeOrder({customerId:await customer(),variantId,colorId});
   await attachContract(secondOrder,'individual_cash');await deposit(secondOrder);
   const sentSecond=ok(await c('SALE','POST',`/orders/${secondOrder.data.id}/submit`,{},{ifMatch:secondOrder.etag}),200,'submit second waiting order');
   ok(await c('ACCOUNTANT','POST',`/orders/${secondOrder.data.id}/approval-steps/1/approve`,{},{ifMatch:sentSecond.etag}),200,'confirm second waiting order');
   const queue=ok(await c('ADMIN','GET',queuePath),200,'verify isolated queue immediately before import');
   assert.deepEqual(queue.data.map(item=>item.id),[order.data.id,secondOrder.data.id],'only the two tagged orders may wait on the isolated queue in FIFO order');
   const commitKey=randomUUID();
   const commit=ok(await c('ADMIN','POST',`/vehicle-imports/${preview.data.importId}/commit`,{},{key:commitKey}),200,'commit imported test vehicle');
   assert.equal(commit.data.createdCount,1);
   assert.equal(commit.data.vehicles.length,1);
   const vehicle=commit.data.vehicles[0];artifact('importedVehicle',vehicle.id);
   assert.equal(vehicle.internalCode,row.internalCode);
   assert.equal(vehicle.variantId,variantId);assert.equal(vehicle.colorId,colorId);
   const stored=ok(await c('ADMIN','GET',`/vehicles/${vehicle.id}`),200,'read imported vehicle');
   assert.ok(stored.data.note.includes(f.runId));
   const replay=ok(await c('ADMIN','POST',`/vehicle-imports/${preview.data.importId}/commit`,{},{key:commitKey}),200,'replay same import commit');
   assert.equal(replay.data.vehicles[0].id,vehicle.id,'idempotent replay must not create a second vehicle');
   assert.equal((await c('ADMIN','POST',`/vehicle-imports/${preview.data.importId}/commit`,{})).status,409,'new key must not commit an already confirmed import');
   const duplicate=ok(await c('ADMIN','POST','/vehicle-imports/preview',form(bytes)),200,'preview duplicate vehicle workbook');
   assert.equal(duplicate.data.canCommit,false,'existing VIN and internal code must not be imported twice');
   const auto=commit.data.autoProposals;
   assert.ok(Array.isArray(auto)&&auto.length===1,'import must automatically propose the available vehicle');
   const proposalId=auto[0]?.data?.id??auto[0]?.id;uid(proposalId,'automatic proposal');artifact('autoProposal',proposalId);
   const proposal=ok(await c('ADMIN','GET',`/vehicle-proposals/${proposalId}`),200,'read automatic proposal');
   assert.equal(proposal.data.order_id??proposal.data.orderId,order.data.id);
   assert.equal(proposal.data.vehicle_id??proposal.data.vehicleId,vehicle.id);
   assert.equal((await c('SALE','POST',`/vehicles/${vehicle.id}/holds`,{})).status,409,'vehicle in automatic proposal must remain locked against a new hold');
   const remains=ok(await c('ADMIN','GET',queuePath),200,'read queue after automatic proposal');
   assert.ok(remains.data.some(item=>item.id===secondOrder.data.id),'second waiting order must retain its position after the first is proposed');
   const allocated=ok(await c('ADMIN','POST',`/vehicle-proposals/${proposalId}/approve`,{},{ifMatch:proposal.etag}),200,'accept automatic proposal');
   assert.equal(allocated.data.allocation.order_id??allocated.data.allocation.orderId,order.data.id);
   const steps=ok(await c('SALE','GET',`/orders/${order.data.id}/approval-steps`),200,'read order steps after automatic allocation');
   assert.equal(steps.data.steps.find(step=>step.stepNo===2)?.status,'approved','accepting proposal is also admin order approval');
   assert.equal(steps.data.steps.find(step=>step.stepNo===3)?.status,'pending','manager order approval must remain separate');
   const finalOrder=ok(await c('MANAGER','GET',`/orders/${order.data.id}`),200,'manager reads waiting order');
   ok(await c('MANAGER','POST',`/orders/${order.data.id}/approval-steps/3/approve`,{},{ifMatch:finalOrder.etag}),200,'manager approves allocated order');
 });
 await t.test('B09 complete: cancel a fully approved order still waiting for a vehicle',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('BLOCKED: requires write and simulated financial event flags');
   if(!f.threeStepVariantId||!f.threeStepColorId||f.threeStepQueueDedicated!==true){
     return t.skip('BLOCKED: requires threeStepVariantId, threeStepColorId and threeStepQueueDedicated=true');
   }
   const variantId=uid(f.threeStepVariantId,'threeStepVariantId'),colorId=uid(f.threeStepColorId,'threeStepColorId');
   for(const [a,b] of [[f.variantId,f.colorId],[f.importVariantId,f.importColorId],[f.changeVariantId,f.changeColorId]]){
     if(a&&b)assert.ok(variantId!==a||colorId!==b,'fully approved waiting order needs its own isolated queue');
   }
   const queuePath=`/vehicle-proposal-queue?variantId=${encodeURIComponent(variantId)}&colorId=${encodeURIComponent(colorId)}&pageSize=100`;
   const beforeQueue=ok(await c('ADMIN','GET',queuePath),200,'preflight three-step waiting queue');
   assert.ok(Array.isArray(beforeQueue.data)&&beforeQueue.data.length===0,'fully approved waiting order needs an empty exclusive queue');
   const order=await makeOrder({customerId:await customer(),variantId,colorId});
   await attachContract(order,'individual_cash');await deposit(order);
   const submitted=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit fully approved waiting order');
   const first=ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:submitted.etag}),200,'accountant approves waiting order');
   const admin=await c('ADMIN','POST',`/orders/${order.data.id}/approval-steps/2/approve`,{},{ifMatch:first.etag});
   if(admin.status===422){
     t.diagnostic(`BLOCKED: step 2 returned HTTP 422 (${admin.errorCode||'business rule'}); cannot establish an unallocated order with all three approvals. Order ${order.data.id} remains a TEST fixture.`);
     return t.skip('BLOCKED: production prevented Admin approval of an order still waiting for a vehicle');
   }
   ok(admin,200,'admin approves unallocated waiting order');
   const managerOrder=ok(await c('MANAGER','GET',`/orders/${order.data.id}`),200,'manager reads waiting order');
   const manager=await c('MANAGER','POST',`/orders/${order.data.id}/approval-steps/3/approve`,{},{ifMatch:managerOrder.etag});
   if(manager.status===422){
     t.diagnostic(`BLOCKED: step 3 returned HTTP 422 (${manager.errorCode||'business rule'}); order ${order.data.id} has not achieved the three-step premise.`);
     return t.skip('BLOCKED: production prevented Manager approval of an order still waiting for a vehicle');
   }
   ok(manager,200,'manager approves unallocated waiting order');
   const allocations=ok(await c('SALE','GET',`/orders/${order.data.id}/allocations`),200,'check waiting order has no vehicle');
   assert.equal(allocations.data.length,0,'fully approved waiting order must not have an allocation');
   const steps=ok(await c('SALE','GET',`/orders/${order.data.id}/approval-steps`),200,'verify all three approvals');
   assert.deepEqual(steps.data.steps.map(step=>step.status),['approved','approved','approved']);
   const waitingQueue=ok(await c('ADMIN','GET',queuePath),200,'read fully approved waiting queue');
   assert.ok(waitingQueue.data.some(item=>item.id===order.data.id),'fully approved order without a vehicle must remain on the waiting queue');
   const saleOrder=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'sale reads fully approved waiting order');
   const deletion=ok(await c('SALE','POST',`/orders/${order.data.id}/deletion-requests`,{reason:`${f.runId} customer cancels while awaiting vehicle`},{ifMatch:saleOrder.etag}),201,'request deletion of fully approved waiting order');
   ok(await c('MANAGER','POST',`/order-deletion-requests/${deletion.data.id}/approve`,{},{ifMatch:deletion.etag}),200,'approve waiting order deletion');
   const afterQueue=ok(await c('ADMIN','GET',queuePath),200,'check cancelled order leaves waiting queue');
   assert.ok(!afterQueue.data.some(item=>item.id===order.data.id));
   const refund=ok(await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} refund fully approved waiting order`}),201,'request waiting order refund');
   assert.equal(refund.data.amount,'10000000.00');assert.equal(refund.data.status,'pending');
   const decision=ok(await c('MANAGER','POST',`/refunds/${refund.data.id}/approve`,{},{ifMatch:refund.etag}),200,'approve waiting order refund');
   const evidence=await upload('ACCOUNTANT','refund','three-step-wait-refund.pdf','application/pdf',PDF);
   const settled=ok(await c('ACCOUNTANT','POST',`/refunds/${refund.data.id}/complete`,{evidenceFileId:evidence},{ifMatch:decision.etag}),200,'confirm waiting order refund');
   assert.equal(settled.data.status,'completed');
 });
 await t.test('waiting queue and director exception require separate allocation and approval',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Requires write and simulated financial event flags');
   if(!f.queueVehicleId)return t.skip('Fixture queueVehicleId is required');
   if(f.queueDedicated!==true)throw new Error('queueDedicated=true is required for a variant/color reserved exclusively for test orders');
   const vehicleId=uid(f.queueVehicleId,'queueVehicleId');await checkVehicle(vehicleId);
   const path=`/vehicle-proposal-queue?variantId=${encodeURIComponent(f.variantId)}&colorId=${encodeURIComponent(f.colorId)}&pageSize=100`;
   const empty=ok(await c('ADMIN','GET',path),200,'preflight empty dedicated queue');
   assert.ok(Array.isArray(empty.data)&&empty.data.length===0,'dedicated queue must initially be empty; do not allocate a vehicle if other orders are waiting');
   async function waiting(paymentType){
     const order=await makeOrder({customerId:await customer()});await attachContract(order,'individual_cash');
     if(paymentType==='full'){
       const payment=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'full',amount:'100000000.00',note:`${f.runId} full payment simulation`}),201,'request full payment');
       ok(await c('ACCOUNTANT','POST',`/payment-requests/${payment.data.id}/confirm`,{confirmedAmount:'100000000.00'},{ifMatch:payment.etag}),200,'confirm full payment');
     }else await deposit(order);
     const sent=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit waiting order');
     if(paymentType==='deposit')await t.test('B01: waiting queue includes a paid order before separate step-1 approval',async()=>{
       const immediately=ok(await c('ADMIN','GET',path),200,'read waiting queue after confirmed deposit');
       assert.ok(immediately.data.some(item=>item.id===order.data.id),'Word requires the order to enter the queue as soon as the accountant confirms payment');
     });
     ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:sent.etag}),200,'approve waiting payment');return order.data.id;
   }
   const first=await waiting('deposit'),second=await waiting('full');
   const queue=ok(await c('ADMIN','GET',path),200,'verify test-only waiting queue');
   assert.ok(Array.isArray(queue.data)&&queue.data.length===2&&queue.data[0].id===first&&queue.data[1].id===second,'earlier confirmed deposit must stay ahead of later confirmed full payment');
   await t.test('B02: separate color must have its own FIFO queue',async t=>{
     if(!f.otherColorId||f.otherColorQueueDedicated!==true)return t.skip('BLOCKED: requires otherColorId and otherColorQueueDedicated=true for the same test variant');
     const otherColor=uid(f.otherColorId,'otherColorId');
     assert.notEqual(otherColor.toLowerCase(),String(f.colorId).toLowerCase(),'other color must differ from the base fixture color');
     const otherPath=`/vehicle-proposal-queue?variantId=${encodeURIComponent(f.variantId)}&colorId=${encodeURIComponent(otherColor)}&pageSize=100`;
     const before=ok(await c('ADMIN','GET',otherPath),200,'preflight isolated other-color queue');
     assert.ok(Array.isArray(before.data)&&before.data.length===0,'other-color queue must be exclusively reserved and empty');
     const different=await makeOrder({customerId:await customer(),colorId:otherColor});
     await attachContract(different,'individual_cash');await deposit(different);
     const sent=ok(await c('SALE','POST',`/orders/${different.data.id}/submit`,{},{ifMatch:different.etag}),200,'submit other-color order');
     ok(await c('ACCOUNTANT','POST',`/orders/${different.data.id}/approval-steps/1/approve`,{},{ifMatch:sent.etag}),200,'approve other-color order');
     const colorQueue=ok(await c('ADMIN','GET',otherPath),200,'read other-color queue');
     assert.deepEqual(colorQueue.data.map(item=>item.id),[different.data.id],'different color must wait in its own queue');
     const originalQueue=ok(await c('ADMIN','GET',path),200,'read original-color queue');
     assert.deepEqual(originalQueue.data.map(item=>item.id),[first,second],'other color must not appear in the original queue');
   });
   await t.test('B03: procurement is approved separately from the customer order',async()=>{
     const before=ok(await c('SALE','GET',`/orders/${first}/approval-steps`),200,'read order steps before procurement').data.steps;
     assert.equal(before.find(step=>step.stepNo===1)?.status,'approved');
     assert.equal(before.find(step=>step.stepNo===2)?.status,'pending');
     const input={requestDate:day(),note:`${f.runId} test customer demand and spare stock`,items:[
       {variantId:f.variantId,colorId:f.colorId,quantity:2,wsPrice:'100000000.00'},
       {variantId:f.variantId,colorId:f.colorId,quantity:1,wsPrice:'100000000.00'},
     ]};
     assert.equal((await c('SALE','POST','/ford-order-requests',input)).status,403,'sale cannot create procurement request');
     const draft=ok(await c('ADMIN','POST','/ford-order-requests',input),201,'create test procurement');
     const requestId=id(draft,'procurement');artifact('fordOrder',requestId);
     assert.equal(draft.data.status,'draft');
     assert.equal(draft.data.items.reduce((sum,item)=>sum+item.quantity,0),3,'request records two waiting units and one spare');
     const submitted=ok(await c('ADMIN','POST',`/ford-order-requests/${requestId}/submit`,{},{ifMatch:etag(draft,'procurement draft')}),200,'submit procurement');
     assert.equal(submitted.data.status,'submitted');
     assert.equal((await c('ADMIN','POST',`/ford-order-requests/${requestId}/approve`,{},{ifMatch:submitted.etag})).status,403,'admin cannot approve procurement');
     const managerView=ok(await c('MANAGER','GET',`/ford-order-requests/${requestId}`),200,'manager reads procurement');
     const managerApproved=ok(await c('MANAGER','POST',`/ford-order-requests/${requestId}/approve`,{},{ifMatch:etag(managerView,'manager procurement view')}),200,'manager approves procurement to accounting');
     assert.equal(managerApproved.data.status,'submitted_accounting');
     const accountantView=ok(await c('ACCOUNTANT','GET',`/ford-order-requests/${requestId}`),200,'accountant reads procurement');
     const finalApproved=ok(await c('ACCOUNTANT','POST',`/ford-order-requests/${requestId}/approve`,{},{ifMatch:etag(accountantView,'accountant procurement view')}),200,'accountant approves procurement');
     assert.equal(finalApproved.data.status,'approved');
     const after=ok(await c('SALE','GET',`/orders/${first}/approval-steps`),200,'read order steps after procurement').data.steps;
     assert.deepEqual(after.map(step=>step.status),before.map(step=>step.status),'procurement approval must not approve the customer order');
   });
   let proposal=ok(await c('ADMIN','POST',`/vehicles/${vehicleId}/proposals`,{}),201,'create proposal');
   assert.equal(proposal.data.order_id??proposal.data.orderId,first,'queue must favor earlier confirmation');
   await t.test('B06: rejecting a normal proposal releases the vehicle and preserves FIFO',async()=>{
     assert.equal((await c('ADMIN','POST',`/vehicle-proposals/${proposal.data.id}/reject`,{reason:' '},{ifMatch:proposal.etag})).status,422,'proposal rejection requires a reason');
     const denied=ok(await c('ADMIN','POST',`/vehicle-proposals/${proposal.data.id}/reject`,{reason:`${f.runId} test rejection`},{ifMatch:proposal.etag}),200,'reject proposal');
     assert.equal(denied.data.status,'rejected');
     const vehicle=ok(await c('ADMIN','GET',`/vehicles/${vehicleId}`),200,'read released proposal vehicle').data;
     assert.equal(vehicle.availabilityStatus,'available');
     const after=ok(await c('ADMIN','GET',path),200,'read queue after proposal rejection').data;
     assert.deepEqual(after.map(order=>order.id),[first,second],'rejection must preserve original queue order');
     proposal=ok(await c('ADMIN','POST',`/vehicles/${vehicleId}/proposals`,{}),201,'re-propose released test vehicle');
     assert.equal(proposal.data.order_id??proposal.data.orderId,first);
   });
   const exception=ok(await c('ADMIN','POST',`/vehicle-proposals/${proposal.data.id}/exceptions`,{targetOrderId:second,reason:`${f.runId} simulated exception`},{ifMatch:proposal.etag}),201,'request exception');
   const p=exception.data.proposal,e=exception.data.exception;
   const rejected=ok(await c('MANAGER','POST',`/vehicle-proposals/${proposal.data.id}/exceptions/${e.id}/rejected`,{reason:'TEST reject'},{ifMatch:exception.etag}),200,'reject exception');
   assert.equal(rejected.data.proposal.order_id??rejected.data.proposal.orderId,first,'rejection restores original proposal');
   const again=ok(await c('ADMIN','POST',`/vehicle-proposals/${proposal.data.id}/exceptions`,{targetOrderId:second,reason:`${f.runId} second exception`},{ifMatch:rejected.etag}),201,'request second exception');
   const approved=ok(await c('MANAGER','POST',`/vehicle-proposals/${proposal.data.id}/exceptions/${again.data.exception.id}/approved`,{},{ifMatch:again.etag}),200,'approve exception');
   const before=ok(await c('SALE','GET',`/orders/${second}/allocations`),200,'check no automatic allocation');assert.equal(before.data.length,0);
   const allocated=ok(await c('ADMIN','POST',`/vehicle-proposals/${proposal.data.id}/approve`,{},{ifMatch:approved.etag}),200,'admin allocates approved exception');
   assert.equal(allocated.data.allocation.order_id??allocated.data.allocation.orderId,second);
   const remaining=ok(await c('ADMIN','GET',path),200,'read queue after exception allocation');
   assert.equal(remaining.data[0]?.id,first,'skipped FIFO order must keep its priority');
   const otherOrderSteps=ok(await c('SALE','GET',`/orders/${first}/approval-steps`),200,'read skipped order approval steps');
   assert.equal(otherOrderSteps.data.steps.find(step=>step.stepNo===2)?.status,'pending','exception allocation must not approve the skipped order');
   const order=ok(await c('MANAGER','GET',`/orders/${second}`),200,'read target order');
   ok(await c('MANAGER','POST',`/orders/${second}/approval-steps/3/approve`,{},{ifMatch:order.etag}),200,'director approves order separately');
   await t.test('B09 partial: cancel a step-1-approved waiting order, refund and requeue a new configuration',async t=>{
     if(!f.changeVariantId||!f.changeColorId||f.changeQueueDedicated!==true)return t.skip('Requires changeVariantId, changeColorId and changeQueueDedicated=true');
     const variantId=uid(f.changeVariantId,'changeVariantId'),colorId=uid(f.changeColorId,'changeColorId');
     assert.ok(variantId!==f.variantId||colorId!==f.colorId,'changed configuration must differ from the original');
     const changedPath=`/vehicle-proposal-queue?variantId=${encodeURIComponent(variantId)}&colorId=${encodeURIComponent(colorId)}&pageSize=100`;
     const changedQueue=ok(await c('ADMIN','GET',changedPath),200,'preflight changed configuration queue');
     assert.ok(Array.isArray(changedQueue.data)&&changedQueue.data.length===0,'changed configuration queue must be isolated and empty');
     const old=ok(await c('SALE','GET',`/orders/${first}`),200,'read old waiting order');
     const deletion=ok(await c('SALE','POST',`/orders/${first}/deletion-requests`,{reason:`${f.runId} customer changes configuration`},{ifMatch:old.etag}),201,'request old waiting order deletion');
     ok(await c('MANAGER','POST',`/order-deletion-requests/${deletion.data.id}/approve`,{},{ifMatch:deletion.etag}),200,'approve old order deletion');
     const oldQueue=ok(await c('ADMIN','GET',path),200,'read old queue after deletion');
     assert.ok(!oldQueue.data.some(item=>item.id===first),'cancelled order must leave the old waiting queue');
     const refund=ok(await c('SALE','POST',`/orders/${first}/refunds`,{reason:`${f.runId} refund original configuration`}),201,'request refund for old waiting order');
     assert.equal(refund.data.amount,'10000000.00');assert.equal(refund.data.status,'pending');
     const decision=ok(await c('MANAGER','POST',`/refunds/${refund.data.id}/approve`,{},{ifMatch:refund.etag}),200,'approve refund for old waiting order');
     const proof=await upload('ACCOUNTANT','refund','waiting-change-refund.pdf','application/pdf',PDF);
     ok(await c('ACCOUNTANT','POST',`/refunds/${refund.data.id}/complete`,{evidenceFileId:proof},{ifMatch:decision.etag}),200,'confirm simulated refund');
     const replacement=await makeOrder({customerId:old.data.customerId,variantId,colorId});
     assert.notEqual(replacement.data.id,first,'new configuration must create a new order');
     await attachContract(replacement,'individual_cash');await deposit(replacement);
     const sent=ok(await c('SALE','POST',`/orders/${replacement.data.id}/submit`,{},{ifMatch:replacement.etag}),200,'submit replacement order');
     ok(await c('ACCOUNTANT','POST',`/orders/${replacement.data.id}/approval-steps/1/approve`,{},{ifMatch:sent.etag}),200,'approve replacement order payment');
     const replacementQueue=ok(await c('ADMIN','GET',changedPath),200,'read changed configuration queue');
     assert.deepEqual(replacementQueue.data.map(item=>item.id),[replacement.data.id],'replacement must join the queue as a new order');
     t.diagnostic('The old order only had step 1 approved. This does not verify cancellation of a waiting order with all three steps approved.');
   });
 });
 await t.test('bank refusal cancels and releases the vehicle without claiming refund completion',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Requires write and simulated financial event flags');
   if(!f.loanVehicleId)return t.skip('Fixture loanVehicleId is required');
   const vehicle=uid(f.loanVehicleId,'loanVehicleId');await checkVehicle(vehicle);const cust=await customer();
   const hold=ok(await c('SALE','POST',`/vehicles/${vehicle}/holds`,{}),201,'hold loan vehicle');
   const order=await makeOrder({customerId:cust,holdId:hold.data.id,purchaseType:'bank_loan'});await attachContract(order,'individual_bank_loan');await deposit(order);
   const sub=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit loan order');
   const first=ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:sub.etag}),200,'accountant approves loan order');
   ok(await c('ADMIN','POST',`/orders/${order.data.id}/approval-steps/2/approve`,{},{ifMatch:first.etag}),200,'admin approves loan order');
   const empty=ok(await c('SALE','GET',`/orders/${order.data.id}/bank-loan`),200,'read loan');
   const reviewing=ok(await c('SALE','PUT',`/orders/${order.data.id}/bank-loan`,{bankName:'TEST BANK',status:'reviewing'},{ifMatch:empty.etag}),200,'create loan dossier');
   const refusal={status:'rejected',note:`${f.runId} simulated rejection`};
   assert.equal((await c('SALE','PUT',`/orders/${order.data.id}/bank-loan`,refusal,{ifMatch:reviewing.etag})).status,403,'sale must not confirm bank refusal');
   const accountantLoan=ok(await c('ACCOUNTANT','GET',`/orders/${order.data.id}/bank-loan`),200,'accountant reads loan');
   ok(await c('ACCOUNTANT','PUT',`/orders/${order.data.id}/bank-loan`,refusal,{ifMatch:accountantLoan.etag}),200,'accountant confirms bank refusal');
   const cancelled=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read cancelled order');assert.equal(cancelled.data.status,'cancelled');
   const released=ok(await c('ADMIN','GET',`/vehicles/${vehicle}`),200,'read released loan vehicle');assert.equal(released.data.availabilityStatus,'available','bank refusal must release the vehicle');
   const refund=ok(await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} loan rejection`}),201,'request refund');assert.equal(refund.data.status,'pending');
 });
 for(const [step,roleName,fixtureName] of [[1,'ACCOUNTANT','rejectAccountantVehicleId'],[2,'ADMIN','rejectAdminVehicleId'],[3,'MANAGER','rejectManagerVehicleId']]){
  await t.test(`approval step ${step} rejection cancels the order and releases its vehicle`,async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Requires write and simulated financial event flags');
   if(!f[fixtureName])return t.skip(`Fixture ${fixtureName} is required`);
   const vehicle=uid(f[fixtureName],fixtureName);await checkVehicle(vehicle);const cust=await customer();
   const hold=ok(await c('SALE','POST',`/vehicles/${vehicle}/holds`,{}),201,'hold rejection test vehicle');
   const order=await makeOrder({customerId:cust,holdId:hold.data.id});await attachContract(order,'individual_cash');await deposit(order);
   let state=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit rejection test order');
   if(step>1)state=ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:state.etag}),200,'approve accountant step');
   if(step>2)state=ok(await c('ADMIN','POST',`/orders/${order.data.id}/approval-steps/2/approve`,{},{ifMatch:state.etag}),200,'approve admin step');
   const path=`/orders/${order.data.id}/approval-steps/${step}/reject`;
   assert.equal((await c(roleName,'POST',path,{reason:'   '},{ifMatch:state.etag})).status,422,'rejection without a reason must be denied');
   const why=`${f.runId} reject step ${step}`, key=randomUUID();
   const rejected=ok(await c(roleName,'POST',path,{reason:why},{ifMatch:state.etag,key}),200,'reject order');
   const replay=ok(await c(roleName,'POST',path,{reason:why},{ifMatch:state.etag,key}),200,'replay same rejection idempotency key');
   assert.equal(replay.data.orderId,rejected.data.orderId,'replay must refer to same order');
   const mismatch=await c(roleName,'POST',path,{reason:`${why} changed`},{ifMatch:state.etag,key});
   assert.equal(mismatch.status,409,'reusing key with a different request must conflict');
   const after=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read rejected order');assert.equal(after.data.status,'cancelled');
   const steps=ok(await c('SALE','GET',`/orders/${order.data.id}/approval-steps`),200,'read rejection reason');
   const rejectedStep=steps.data.steps.find(entry=>entry.stepNo===step);assert.equal(rejectedStep?.status,'rejected');assert.equal(rejectedStep.reason,why);
   const notice=await notification('SALE','order.approval.reject',order.data.id);assert.ok(notice.body?.includes(why),'sale must see the approval rejection reason');
   const released=ok(await c('ADMIN','GET',`/vehicles/${vehicle}`),200,'read released test vehicle');assert.equal(released.data.availabilityStatus,'available','rejection must release the vehicle');
   t.diagnostic(`TEST: order ${order.data.id} contains simulated confirmed funds after rejection; no real refund has been made.`);
  });
 }
 await t.test('approved bank loan is not cash until disbursement is confirmed',async t=>{
   if(!writing||!evidenceAllowed)return t.skip('Requires write and simulated financial event flags');
   if(!f.approvedLoanVehicleId)return t.skip('Fixture approvedLoanVehicleId is required');
   const vehicle=uid(f.approvedLoanVehicleId,'approvedLoanVehicleId');await checkVehicle(vehicle);const cust=await customer();
   const hold=ok(await c('SALE','POST',`/vehicles/${vehicle}/holds`,{}),201,'hold financed vehicle');
   const order=await makeOrder({customerId:cust,holdId:hold.data.id,purchaseType:'bank_loan'});await attachContract(order,'individual_bank_loan');await deposit(order);
   const sub=ok(await c('SALE','POST',`/orders/${order.data.id}/submit`,{},{ifMatch:order.etag}),200,'submit financed order');
   const first=ok(await c('ACCOUNTANT','POST',`/orders/${order.data.id}/approval-steps/1/approve`,{},{ifMatch:sub.etag}),200,'accountant approval');
   const second=ok(await c('ADMIN','POST',`/orders/${order.data.id}/approval-steps/2/approve`,{},{ifMatch:first.etag}),200,'admin approval');
   const empty=ok(await c('SALE','GET',`/orders/${order.data.id}/bank-loan`),200,'read loan');
   const review=ok(await c('SALE','PUT',`/orders/${order.data.id}/bank-loan`,{bankName:'TEST BANK',status:'reviewing'},{ifMatch:empty.etag}),200,'start loan dossier');
   ok(await c('MANAGER','POST',`/orders/${order.data.id}/approval-steps/3/approve`,{},{ifMatch:second.etag}),200,'director approval');
   const notice=await upload('SALE','loan','loan-notice.pdf','application/pdf',PDF);
   ok(await c('SALE','PUT',`/orders/${order.data.id}/bank-loan`,{status:'approved',approvalNoticeFileId:notice,approvalNoticeDate:day(),expectedFinancedAmount:'60000000.00'},{ifMatch:review.etag}),200,'record simulated loan notice');
   const equity=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'customer_equity',amount:'30000000.00',note:`${f.runId} SIMULATED`}),201,'request equity');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${equity.data.id}/confirm`,{confirmedAmount:'30000000.00'},{ifMatch:equity.etag}),200,'confirm simulated equity');
   const invoice=ok(await c('SALE','POST',`/orders/${order.data.id}/invoice-requests`,{note:f.runId}),201,'request invoice');
   const blocked=await c('ACCOUNTANT','POST',`/invoice-requests/${invoice.data.id}/complete`,{invoiceNumber:`${f.runId}-LOAN`,issuedDate:day()},{ifMatch:invoice.etag});
   assert.equal(blocked.status,422,'bank notice without disbursement must not permit invoice');
   const disb=ok(await c('SALE','POST',`/orders/${order.data.id}/payment-requests`,{paymentType:'bank_disbursement',amount:'60000000.00',note:`${f.runId} SIMULATED`}),201,'request disbursement');
   ok(await c('ACCOUNTANT','POST',`/payment-requests/${disb.data.id}/confirm`,{confirmedAmount:'60000000.00'},{ifMatch:disb.etag}),200,'confirm simulated disbursement');
   ok(await c('ACCOUNTANT','POST',`/invoice-requests/${invoice.data.id}/complete`,{invoiceNumber:`${f.runId}-LOAN`,issuedDate:day()},{ifMatch:invoice.etag}),200,'complete invoice after sufficient receipt');
   await t.test('C08: cancel after simulated disbursement and refund all confirmed amounts',async()=>{
     const before=ok(await c('SALE','GET',`/orders/${order.data.id}`),200,'read financed order before cancellation');
     const deletion=ok(await c('SALE','POST',`/orders/${order.data.id}/deletion-requests`,{reason:`${f.runId} cancel after simulated disbursement`},{ifMatch:before.etag}),201,'request deletion after disbursement');
     ok(await c('MANAGER','POST',`/order-deletion-requests/${deletion.data.id}/approve`,{},{ifMatch:deletion.etag}),200,'approve deletion after disbursement');
     const refund=ok(await c('SALE','POST',`/orders/${order.data.id}/refunds`,{reason:`${f.runId} refund customer and simulated disbursement`}),201,'request combined refund');
     assert.equal(refund.data.amount,'100000000.00','refund must include the deposit, customer equity and disbursement');
     assert.equal(refund.data.status,'pending');
     const decision=ok(await c('MANAGER','POST',`/refunds/${refund.data.id}/approve`,{},{ifMatch:refund.etag}),200,'manager approves combined refund');
     assert.equal(decision.data.status,'approved','approval alone does not establish that money was returned');
     const proof=await upload('ACCOUNTANT','refund','disbursement-refund-proof.pdf','application/pdf',PDF);
     const done=ok(await c('ACCOUNTANT','POST',`/refunds/${refund.data.id}/complete`,{evidenceFileId:proof},{ifMatch:decision.etag}),200,'confirm test refund after disbursement');
     assert.equal(done.data.status,'completed');
     t.diagnostic('All finance and evidence in this scenario are test records; no real bank transfer is performed.');
   });
 });
 await t.test('unlinked hold expires on read after 30 minutes',{timeout:1950000},async t=>{
   if(!writing||process.env.PMF_RUN_30_MINUTE_TEST!=='1')return t.skip('Requires write flag and PMF_RUN_30_MINUTE_TEST=1; waits at least 30 minutes');
   if(!f.timeoutVehicleId)return t.skip('Fixture timeoutVehicleId is required');
   const vehicleId=uid(f.timeoutVehicleId,'timeoutVehicleId');await checkVehicle(vehicleId);
   const hold=ok(await c('SALE','POST',`/vehicles/${vehicleId}/holds`,{}),201,'start expiring hold');
   artifact('timeoutHold',hold.data.id);
   const current=ok(await c('SALE','GET',`/vehicle-holds/${hold.data.id}`),200,'read hold deadline');
   const remaining=Date.parse(current.data.expiresAt)-Date.parse(current.data.serverTime);
   assert.ok(Number.isFinite(remaining)&&remaining>0&&remaining<=1800000,'hold must expose a valid server deadline');
   await new Promise(resolve=>setTimeout(resolve,remaining+3000));
   const ended=ok(await c('SALE','GET',`/vehicle-holds/${hold.data.id}`),200,'read expired hold');assert.ok(ended.data.endedAt,'expired hold should be closed');
   t.diagnostic('Reading this endpoint can itself trigger expiry; this result does not prove an unattended worker ran.');
 });
});
