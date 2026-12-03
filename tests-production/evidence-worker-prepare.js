'use strict';

// Prepare A11 on the deployed service. This process never connects to a DB and
// intentionally returns before expiry. Observation must use Supabase MCP SQL.
const fs = require('node:fs');
const {Session, validateBase, expectStatus, id, etag, uploadForm} = require('./api/client');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG = /^TEST-[A-Za-z0-9_-]{4,40}$/;
const PDF = Buffer.from('%PDF-1.4\n% TEST ONLY - NOT A REAL SIGNED DOCUMENT\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

function requiredFlag(name) { if (process.env[name] !== '1') throw new Error(`BLOCKED: ${name}=1 is required`); }
function asUuid(value, name) { if (!UUID.test(value || '')) throw new Error(`BLOCKED: ${name} must be a UUID`); return value; }
function ok(res, status, step) { expectStatus(res,status,step); return res; }

async function main() {
  requiredFlag('PMF_RUN_API'); requiredFlag('PMF_ALLOW_WRITES'); requiredFlag('PMF_WORKER_ALLOW_WRITES');
  const confirmPayment=process.env.PMF_WORKER_CONFIRM_PAYMENT==='1';
  if(confirmPayment){requiredFlag('PMF_WORKER_INCLUDE_PENDING_PAYMENT');requiredFlag('PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS');}
  const runId = process.env.PMF_RUN_ID;
  if (!TAG.test(runId || '')) throw new Error('BLOCKED: PMF_RUN_ID must be a unique TEST tag');
  if (!process.env.PMF_FIXTURES_PATH) throw new Error('BLOCKED: PMF_FIXTURES_PATH is required');
  const f = JSON.parse(fs.readFileSync(process.env.PMF_FIXTURES_PATH,'utf8'));
  if (f.runId !== runId) throw new Error('BLOCKED: fixture runId differs from PMF_RUN_ID');
  const vehicleId = asUuid(f.workerVehicleId, 'workerVehicleId');
  const variantId = asUuid(f.variantId, 'variantId');
  const colorId = asUuid(f.colorId, 'colorId');
  const distinct = Object.entries(f).filter(([key,value]) => /VehicleId$/.test(key) && typeof value==='string').map(([,value])=>value.toLowerCase());
  if (new Set(distinct).size !== distinct.length) throw new Error('BLOCKED: worker vehicle must differ from all other fixture vehicles');
  const artifactPath = process.env.PMF_WORKER_ARTIFACT_PATH;
  if (!artifactPath) throw new Error('BLOCKED: PMF_WORKER_ARTIFACT_PATH is required (a new, private JSONL file)');
  // Exclusive creation avoids destroying a prior run. Each committed step is
  // appended immediately, so a failure does not hide surviving test objects.
  const fd = fs.openSync(artifactPath,'wx',0o600);
  function record(type, extra={}) { const item={runId,type,at:new Date().toISOString(),...extra}; const line=JSON.stringify(item); fs.writeSync(fd,line+'\n'); console.log(line); }
  const base=validateBase(process.env.PMF_BASE_URL),session=new Session(base),accountant=confirmPayment?new Session(base):null;
  const call=(method,path,body,opts={})=>session.call(method,`/api/v1${path}`,{body,...opts});
  try {
    await session.login(process.env.PMF_SALE_USERNAME,process.env.PMF_SALE_PASSWORD);
    if (session.roles.length!==1 || String(session.roles[0]).toLowerCase()!=='sale') throw new Error('BLOCKED: SALE must be a dedicated single-role account');
    if(accountant){await accountant.login(process.env.PMF_ACCOUNTANT_USERNAME,process.env.PMF_ACCOUNTANT_PASSWORD);if(accountant.roles.length!==1||!['accountant','ketoan'].includes(String(accountant.roles[0]).toLowerCase())||accountant.userId===session.userId)throw new Error('BLOCKED: a distinct single-role Accountant is required');}
    const vehicle=ok(await call('GET',`/vehicles/${vehicleId}`),200,'read worker test vehicle').data;
    if (vehicle.variantId!==variantId || vehicle.colorId!==colorId || vehicle.availabilityStatus!=='available' ||
        typeof vehicle.note!=='string' || !vehicle.note.includes(runId)) throw new Error('BLOCKED: worker vehicle does not match the tagged available fixture');
    const customer=ok(await call('POST','/customers',{customerType:'individual',legalName:`${runId} TIMEOUT TEST`}),201,'create test customer');
    const customerId=id(customer,'customer');record('customer',{customerId});
    const hold=ok(await call('POST',`/vehicles/${vehicleId}/holds`,{}),201,'create worker hold');
    const holdId=id(hold,'hold');
    if (hold.data.vehicleId!==vehicleId || !Number.isFinite(Date.parse(hold.data.startedAt)) ||
        !Number.isFinite(Date.parse(hold.data.expiresAt))) throw new Error('Invalid hold response');
    const duration=Date.parse(hold.data.expiresAt)-Date.parse(hold.data.startedAt);
    if(duration<=0 || duration>1800000)throw new Error('Hold deadline exceeds 30 minutes');
    record('hold',{vehicleId,holdId,startedAt:hold.data.startedAt,expiresAt:hold.data.expiresAt,saleId:session.userId});
    const order=ok(await call('POST','/orders',{customerId,purchaseType:'cash',variantId,colorId,salePrice:'100000000.00',note:`${runId} worker expiry`,holdId}),201,'create order attached to hold');
    const orderId=id(order,'order');record('order',{vehicleId,holdId,orderId,saleId:session.userId,expiresAt:hold.data.expiresAt});
    const doc=ok(await call('POST',`/orders/${orderId}/documents`,{documentType:'contract'},{ifMatch:etag(order,'order')}),201,'create test contract');
    const version=ok(await call('POST',`/documents/${doc.data.id}/versions`,{},{ifMatch:etag(doc,'document')}),201,'generate contract');
    const file=ok(await call('POST','/files',uploadForm('contract',`${runId}-worker-contract.pdf`,'application/pdf',PDF)),201,'upload test contract');
    ok(await call('POST',`/documents/${doc.data.id}/signed-versions`,{fileId:id(file,'file'),sourceVersionId:id(version,'version')},{ifMatch:etag(doc,'document')}),201,'attach signed test contract');
    if(process.env.PMF_WORKER_INCLUDE_PENDING_PAYMENT==='1') {
      const payment=ok(await call('POST',`/orders/${orderId}/payment-requests`,{paymentType:'deposit',amount:'10000000.00',method:'test',note:`${runId} pending only`}),201,'create unconfirmed test deposit');
      record('pending-payment',{paymentId:id(payment,'payment')});
      if(accountant){
        ok(await accountant.call('POST',`/api/v1/payment-requests/${payment.data.id}/confirm`,{body:{confirmedAmount:'10000000.00'},ifMatch:etag(payment,'payment')}),200,'confirm simulated deposit for approval race');
        record('confirmed-payment',{paymentId:payment.data.id});
      }
    }
    ok(await call('POST',`/orders/${orderId}/submit`,{},{ifMatch:etag(order,'order')}),200,'submit order before expiry');
    record('ready',{vehicleId,holdId,orderId,saleId:session.userId,expiresAt:hold.data.expiresAt,
      paymentState:confirmPayment?'confirmed':process.env.PMF_WORKER_INCLUDE_PENDING_PAYMENT==='1'?'pending':'none'});
    // Do not call a hold read endpoint here or later: those endpoints can expire
    // overdue records and would invalidate independent-worker evidence.
  } finally { await Promise.all([session.logout(),...(accountant?[accountant.logout()]:[])]); fs.closeSync(fd); }
}

main().catch(error=>{ console.error(`Preparation failed: ${error.message}`); process.exitCode=1; });
