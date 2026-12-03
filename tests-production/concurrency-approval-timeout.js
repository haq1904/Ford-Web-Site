'use strict';

// Best-effort timed approval near an existing TEST hold deadline. The worker is
// an independent process; MCP snapshots and worker logs are still required.
const fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const {setTimeout:delay}=require('node:timers/promises');
const {Session,validateBase,expectStatus,etag}=require('./api/client');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG=/^TEST-[A-Za-z0-9_-]{4,40}$/;
function flag(k){if(process.env[k]!=='1')throw new Error(`BLOCKED: ${k}=1 required`);}
function uid(v,k){if(!UUID.test(v||''))throw new Error(`BLOCKED: ${k} UUID required`);return v;}
function evidence(path){let e=JSON.parse(fs.readFileSync(path,'utf8'));if(Array.isArray(e)){if(e.length!==1)throw new Error('BLOCKED: expected one MCP row');e=e[0];}return e.evidence||e;}
function ok(r,status,step){expectStatus(r,status,step);return r;}
async function main(){
  for(const k of ['PMF_RUN_API','PMF_ALLOW_WRITES','PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS','PMF_RACE_ALLOW_WRITES','PMF_APPROVAL_TIMEOUT_RACE'])flag(k);
  const tag=process.env.PMF_RUN_ID;if(!TAG.test(tag||''))throw new Error('BLOCKED: TEST runId required');
  if(!process.env.PMF_FIXTURES_PATH||!process.env.PMF_RACE_BEFORE_SNAPSHOT||!process.env.PMF_RACE_ARTIFACT_PATH)throw new Error('BLOCKED: fixtures, MCP pre-snapshot and new artifact path required');
  const f=JSON.parse(fs.readFileSync(process.env.PMF_FIXTURES_PATH,'utf8'));if(f.runId!==tag)throw new Error('BLOCKED: fixture runId mismatch');
  const vehicleId=uid(f.approvalTimeoutRaceVehicleId,'approvalTimeoutRaceVehicleId');
  const orderId=uid(f.approvalTimeoutRaceOrderId,'approvalTimeoutRaceOrderId');
  const holdId=uid(f.approvalTimeoutRaceHoldId,'approvalTimeoutRaceHoldId');
  const snap=evidence(process.env.PMF_RACE_BEFORE_SNAPSHOT);
  const exp=Date.parse(snap.expiresAt),observed=Date.parse(snap.observedAt),age=Date.now()-observed;
  if(Number(snap.matches)!==1||snap.runId!==tag||snap.vehicleId!==vehicleId||snap.orderId!==orderId||snap.holdId!==holdId||!snap.submittedAt||snap.endedAt!==null||Number(snap.approvedSteps)!==0||Number(snap.activeHolds)!==1||Number(snap.activeAllocations)!==0||Number(snap.activeProposals)!==0)throw new Error('BLOCKED: MCP pre-snapshot must show the matching submitted, unapproved order and open hold');
  if(!Number.isFinite(exp)||!Number.isFinite(observed)||age < -15000||age>60000||exp-observed<150000)throw new Error('BLOCKED: use fresh MCP evidence with at least 150 seconds before expiry and a synchronized host clock');
  const offset=Number(process.env.PMF_RACE_OFFSET_MS||0);if(!Number.isInteger(offset)||offset < -1000||offset>1000)throw new Error('BLOCKED: PMF_RACE_OFFSET_MS must be an integer in [-1000,1000]');
  const fd=fs.openSync(process.env.PMF_RACE_ARTIFACT_PATH,'wx',0o600);
  const record=(type,x={})=>{const line=JSON.stringify({runId:tag,type,vehicleId,orderId,holdId,at:new Date().toISOString(),...x});fs.writeSync(fd,line+'\n');console.log(line);};
  const base=validateBase(process.env.PMF_BASE_URL),sale=new Session(base),accountant=new Session(base);
  const get=async(s,path)=>ok(await s.call('GET',`/api/v1${path}`),200,`read ${path}`);
  try{
    for(const [s,role,aliases] of [[sale,'SALE',['sale']],[accountant,'ACCOUNTANT',['accountant','ketoan']]]){await s.login(process.env[`PMF_${role}_USERNAME`],process.env[`PMF_${role}_PASSWORD`]);if(s.roles.length!==1||!aliases.includes(String(s.roles[0]).toLowerCase()))throw new Error(`BLOCKED: ${role} requires a dedicated single-role account`);}
    if(sale.userId===accountant.userId)throw new Error('BLOCKED: distinct Sale and Accountant accounts required');
    const order=await get(accountant,`/orders/${orderId}`);
    if(order.data.saleId!==sale.userId||typeof order.data.note!=='string'||!order.data.note.includes(tag))throw new Error('BLOCKED: tagged order must belong to Sale');
    const vehicle=(await get(sale,`/vehicles/${vehicleId}`)).data;
    if(typeof vehicle.note!=='string'||!vehicle.note.includes(tag)||vehicle.availabilityStatus!=='available')throw new Error('BLOCKED: vehicle must be tagged and available');
    const steps=(await get(sale,`/orders/${orderId}/approval-steps`)).data.steps;
    if(!Array.isArray(steps)||steps.length!==3||steps.some(x=>x.status!=='pending'))throw new Error('BLOCKED: all three order steps must be pending');
    const payments=(await get(accountant,`/payment-requests?orderId=${orderId}&pageSize=100`)).data;
    if(!Array.isArray(payments)||payments.length>=100)throw new Error('BLOCKED: invalid payment fixture');
    const candidates=payments.filter(p=>p.status==='confirmed'&&['deposit','full'].includes(p.paymentType));
    if(candidates.length!==1||typeof candidates[0].note!=='string'||!candidates[0].note.includes(tag))throw new Error('BLOCKED: one tagged confirmed deposit/full is required');
    const confirms=(await get(accountant,`/payment-requests/${candidates[0].id}/confirmations?pageSize=100`)).data.filter(x=>x.decision==='confirmed');
    if(confirms.length!==1||String(confirms[0].confirmedAmount)!==String(candidates[0].amount))throw new Error('BLOCKED: payment confirmation must exactly match the amount');
    // The hold read can itself expire an overdue record. Use only after the
    // fresh MCP pre-snapshot proves a generous remaining interval.
    if(Date.now()-observed>90000)throw new Error('BLOCKED: MCP snapshot became stale');
    const before=performance.now();const hold=(await get(sale,`/vehicle-holds/${holdId}`)).data;const after=performance.now();
    if(hold.orderId!==orderId||hold.vehicleId!==vehicleId||hold.endedAt!==null||Date.parse(hold.expiresAt)!==exp)throw new Error('BLOCKED: hold changed after the MCP snapshot');
    const remaining=Date.parse(hold.expiresAt)-Date.parse(hold.serverTime),rtt=after-before;
    if(!Number.isFinite(remaining)||remaining<60000||remaining>1800000)throw new Error('BLOCKED: insufficient time to schedule after hold preflight');
    const waitMs=Math.max(0,Math.round(remaining-rtt/2+offset));
    record('ready',{expiresAt:hold.expiresAt,serverTime:hold.serverTime,remainingMs:remaining,requestRttMs:Math.round(rtt),offsetMs:offset,waitMs});
    await delay(waitMs);
    const start=performance.now();let response;
    try{response=await accountant.call('POST',`/api/v1/orders/${orderId}/approval-steps/1/approve`,{body:{},ifMatch:etag(order,'order')});}
    catch{record('response',{status:null,transportError:true});throw new Error('BLOCKED: approval transport failure; inspect MCP before retry');}
    record('response',{status:response.status,errorCode:response.errorCode??null,durationMs:Math.round(performance.now()-start)});
    if(![200,409,412].includes(response.status))throw new Error('FAIL: approval response was neither success nor a deadline/version conflict');
    record('api-result',{apiResult:'OBSERVED',dbResult:'NOT_RUN',note:'Verify branch with post-deadline MCP and worker evidence; race timing is best effort.'});
  }finally{await Promise.all([sale.logout(),accountant.logout()]);fs.closeSync(fd);}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
