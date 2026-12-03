'use strict';

// Two writers compete for a tagged vehicle: a Sale hold and either an Admin
// proposal or an Admin allocation approval. Pre-existing TEST fixtures only.
const fs=require('node:fs');
const {Session,validateBase,expectStatus,etag}=require('./api/client');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG=/^TEST-[A-Za-z0-9_-]{4,40}$/;
const uid=(v,k)=>{if(!UUID.test(v||''))throw new Error(`BLOCKED: ${k} UUID required`);return v;};
const money=v=>{if(typeof v!=='string'||!/^\d+(?:\.\d{1,2})?$/.test(v))throw new Error('BLOCKED: invalid payment amount');const [w,p='']=v.split('.');return BigInt(w)*100n+BigInt(p.padEnd(2,'0'));};
function evidence(path){let e=JSON.parse(fs.readFileSync(path,'utf8'));if(Array.isArray(e)){if(e.length!==1)throw new Error('BLOCKED: expected one MCP row');e=e[0];}return e.evidence||e;}
function flag(k){if(process.env[k]!=='1')throw new Error(`BLOCKED: ${k}=1 required`);}
function ok(r,s,k){expectStatus(r,s,k);return r;}

async function main(){
  const mode=process.argv[2];if(!['proposal','allocation'].includes(mode))throw new Error('Usage: node concurrency-vehicle-claim.js proposal|allocation');
  for(const k of ['PMF_RUN_API','PMF_ALLOW_WRITES','PMF_RACE_ALLOW_WRITES'])flag(k);
  const tag=process.env.PMF_RUN_ID;if(!TAG.test(tag||''))throw new Error('BLOCKED: a TEST runId is required');
  if(!process.env.PMF_FIXTURES_PATH||!process.env.PMF_RACE_BEFORE_SNAPSHOT||!process.env.PMF_RACE_ARTIFACT_PATH)throw new Error('BLOCKED: fixture, MCP before snapshot and unique artifact path are required');
  const f=JSON.parse(fs.readFileSync(process.env.PMF_FIXTURES_PATH,'utf8'));if(f.runId!==tag)throw new Error('BLOCKED: fixture runId mismatch');
  const prefix=mode==='proposal'?'proposalHoldRace':'allocationHoldRace';
  const vehicleId=uid(f[`${prefix}VehicleId`],`${prefix}VehicleId`),orderId=uid(f[`${prefix}OrderId`],`${prefix}OrderId`);
  const variantId=uid(f[`${prefix}VariantId`],`${prefix}VariantId`),colorId=uid(f[`${prefix}ColorId`],`${prefix}ColorId`);
  if(f[`${prefix}QueueDedicated`]!==true)throw new Error('BLOCKED: variant/color must be reserved for this race');
  const previous=evidence(process.env.PMF_RACE_BEFORE_SNAPSHOT);
  if(Number(previous.matches)!==1||previous.runId!==tag||previous.vehicleId!==vehicleId||[previous.activeHolds,previous.activeProposals,previous.activeAllocations].some(x=>Number(x)!==0))throw new Error('BLOCKED: MCP pre-snapshot must show the tagged vehicle has no claims');
  const observed=Date.parse(previous.observedAt),age=Date.now()-observed;
  if(!Number.isFinite(observed)||age < -15000||age>60000)throw new Error('BLOCKED: MCP pre-snapshot must be fresh and local clock synchronized');
  const fd=fs.openSync(process.env.PMF_RACE_ARTIFACT_PATH,'wx',0o600);
  const record=(type,x={})=>{const line=JSON.stringify({runId:tag,mode,type,vehicleId,orderId,at:new Date().toISOString(),...x});fs.writeSync(fd,line+'\n');console.log(line);};
  const base=validateBase(process.env.PMF_BASE_URL),sale=new Session(base),admin=new Session(base);
  const get=async(s,path)=>ok(await s.call('GET',`/api/v1${path}`),200,`preflight ${path}`);
  try{
    for(const [s,role] of [[sale,'SALE'],[admin,'ADMIN']]){await s.login(process.env[`PMF_${role}_USERNAME`],process.env[`PMF_${role}_PASSWORD`]);if(s.roles.length!==1||String(s.roles[0]).toLowerCase()!==role.toLowerCase())throw new Error(`BLOCKED: ${role} must be a dedicated single-role account`);}
    if(sale.userId===admin.userId)throw new Error('BLOCKED: distinct Sale and Admin accounts required');
    const vehicle=(await get(admin,`/vehicles/${vehicleId}`)).data;
    if(vehicle.variantId!==variantId||vehicle.colorId!==colorId||vehicle.availabilityStatus!=='available'||vehicle.sourceStatus!=='Sẵn'||!vehicle.internalCode||typeof vehicle.note!=='string'||!vehicle.note.includes(tag))throw new Error('BLOCKED: test vehicle must be available, ready and tagged with matching variant/color');
    const order=(await get(sale,`/orders/${orderId}`)).data;
    if(order.saleId!==sale.userId||order.variantId!==variantId||order.colorId!==colorId||typeof order.note!=='string'||!order.note.includes(tag)||['cancelled','closed','completed','delivered'].includes(order.status))throw new Error('BLOCKED: test order must belong to Sale and match the vehicle');
    const allocations=(await get(sale,`/orders/${orderId}/allocations`)).data;
    if(!Array.isArray(allocations)||allocations.some(a=>!a.releasedAt))throw new Error('BLOCKED: order already has an active allocation');
    let targetPath,targetBody,targetEtag,targetStatus;
    if(mode==='proposal'){
      const queue=(await get(admin,`/vehicle-proposal-queue?variantId=${variantId}&colorId=${colorId}&pageSize=100`)).data;
      if(!Array.isArray(queue)||queue.length!==1||queue[0].id!==orderId)throw new Error('BLOCKED: the dedicated queue must contain exactly the tagged test order');
      targetPath=`/api/v1/vehicles/${vehicleId}/proposals`;targetBody={};targetStatus=201;
    }else{
      if(!vehicle.vin)throw new Error('BLOCKED: legacy allocation requires an operator-authorized unique VIN fixture');
      const requestId=uid(f.allocationHoldRaceRequestId,'allocationHoldRaceRequestId');
      const request=await get(admin,`/allocation-requests/${requestId}`);
      if(request.data.orderId!==orderId||request.data.status!=='pending')throw new Error('BLOCKED: pending allocation request must belong to tagged order');
      const payments=(await get(sale,`/payment-requests?orderId=${orderId}&pageSize=100`)).data;
      if(!Array.isArray(payments)||payments.length>=100)throw new Error('BLOCKED: payment preflight cannot establish isolated deposits');
      let cents=0n;
      for(const payment of payments.filter(p=>p.paymentType==='deposit'&&p.status==='confirmed')){
        if(typeof payment.note!=='string'||!payment.note.includes(tag))throw new Error('BLOCKED: every deposit must be tagged');
        const confirmations=(await get(sale,`/payment-requests/${payment.id}/confirmations?pageSize=100`)).data;
        const confirmed=confirmations.filter(c=>c.decision==='confirmed');
        if(confirmed.length!==1||money(confirmed[0].confirmedAmount)!==money(payment.amount))throw new Error('BLOCKED: deposit needs exactly one matching confirmation');
        cents+=money(payment.amount);
      }
      const adjustments=(await get(sale,`/payment-adjustments?orderId=${orderId}&pageSize=100`)).data;
      if(!Array.isArray(adjustments)||adjustments.length>=100||adjustments.some(x=>x.status!=='rejected')||cents<5000000000n)throw new Error('BLOCKED: legacy allocation needs at least 50 million confirmed deposit and no unresolved adjustments');
      targetPath=`/api/v1/allocation-requests/${requestId}/approve`;targetBody={vehicleId};targetEtag=etag(request,'allocation request');targetStatus=200;
    }
    if(Date.now()-observed>90000)throw new Error('BLOCKED: pre-snapshot became stale during preflight');
    record('preflight');
    const settled=await Promise.allSettled([sale.call('POST',`/api/v1/vehicles/${vehicleId}/holds`,{body:{}}),admin.call('POST',targetPath,{body:targetBody,ifMatch:targetEtag})]);
    const h=settled[0].status==='fulfilled'?settled[0].value:null;
    const other=settled[1].status==='fulfilled'?settled[1].value:null;
    record('responses',{holdStatus:h?.status??null,otherStatus:other?.status??null,holdId:h?.status===201?h.data?.id??null:null,otherId:other?.status===targetStatus?other.data?.id??other.data?.allocation?.id??null:null});
    if(!h||!other)throw new Error('BLOCKED: request transport failed; inspect MCP before any retry');
    if(!((h.status===201&&other.status===409)||(h.status===409&&other.status===targetStatus)))throw new Error('FAIL: expected exactly one winner and one 409 conflict');
    if(other.status===201 && (other.data.order_id??other.data.orderId)!==orderId)throw new Error('FAIL: proposal was assigned to a different order');
    if(other.status===200 && other.data?.allocation?.orderId!==orderId)throw new Error('FAIL: allocation belongs to a different order');
    record('api-result',{apiResult:'PASS',dbResult:'NOT_RUN'});
  }finally{await Promise.all([sale.logout(),admin.logout()]);fs.closeSync(fd);}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
