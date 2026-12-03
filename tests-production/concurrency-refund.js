'use strict';

// A dedicated canceled TEST order is required. Two HTTP sessions for the same
// Sale compete to create separate refund requests. No DB connections here.
const fs=require('node:fs');
const {Session,validateBase,expectStatus}=require('./api/client');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG=/^TEST-[A-Za-z0-9_-]{4,40}$/;
function flag(name){if(process.env[name]!=='1')throw new Error(`BLOCKED: ${name}=1 is required`);}
function ok(res,status,step){expectStatus(res,status,step);return res;}
async function main(){
  for(const name of ['PMF_RUN_API','PMF_ALLOW_WRITES','PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS','PMF_RACE_ALLOW_WRITES'])flag(name);
  const runId=process.env.PMF_RUN_ID;
  if(!TAG.test(runId||''))throw new Error('BLOCKED: a TEST PMF_RUN_ID is required');
  if(!process.env.PMF_FIXTURES_PATH)throw new Error('BLOCKED: PMF_FIXTURES_PATH is required');
  const f=JSON.parse(fs.readFileSync(process.env.PMF_FIXTURES_PATH,'utf8'));
  if(f.runId!==runId||!UUID.test(f.refundRaceOrderId||''))throw new Error('BLOCKED: fixture needs matching runId and refundRaceOrderId');
  const orderId=f.refundRaceOrderId;
  if(Object.entries(f).some(([key,value])=>key!=='refundRaceOrderId'&&/OrderId$/.test(key)&&String(value).toLowerCase()===orderId.toLowerCase()))throw new Error('BLOCKED: refund race order must be a separate fixture');
  const output=process.env.PMF_RACE_ARTIFACT_PATH;
  if(!output)throw new Error('BLOCKED: PMF_RACE_ARTIFACT_PATH must name a new private JSONL file');
  const fd=fs.openSync(output,'wx',0o600);
  const record=(type,data={})=>{const line=JSON.stringify({runId,type,at:new Date().toISOString(),orderId,...data});fs.writeSync(fd,line+'\n');console.log(line);};
  const base=validateBase(process.env.PMF_BASE_URL),a=new Session(base),b=new Session(base);
  try{
    for(const session of [a,b]) await session.login(process.env.PMF_SALE_USERNAME,process.env.PMF_SALE_PASSWORD);
    if(a.userId!==b.userId||a.roles.length!==1||String(a.roles[0]).toLowerCase()!=='sale'||b.roles.length!==1||String(b.roles[0]).toLowerCase()!=='sale')throw new Error('BLOCKED: use two sessions for one dedicated Sale');
    const get=async(path)=>ok(await a.call('GET',`/api/v1${path}`),200,`read ${path}`).data;
    const order=await get(`/orders/${orderId}`);
    if(order.status!=='cancelled'||typeof order.note!=='string'||!order.note.includes(runId))throw new Error('BLOCKED: order must be canceled and tagged for this run');
    const payments=await get(`/payment-requests?orderId=${orderId}&pageSize=100`);
    if(!Array.isArray(payments)||payments.length===0||payments.length>=100||payments.some(p=>p.status==='pending'||typeof p.note!=='string'||!p.note.includes(runId))||!payments.some(p=>p.status==='confirmed'))throw new Error('BLOCKED: use only tagged test payments, at least one confirmed and no pending');
    const refunds=await get(`/orders/${orderId}/refunds?pageSize=100`);
    if(!Array.isArray(refunds)||refunds.length>=100||refunds.some(r=>['pending','approved','completed'].includes(r.status)))throw new Error('BLOCKED: order already has an open or completed refund');
    record('preflight',{confirmedPayments:payments.filter(p=>p.status==='confirmed').length});
    const path=`/api/v1/orders/${orderId}/refunds`;
    const settled=await Promise.allSettled([a.call('POST',path,{body:{reason:`${runId} concurrent refund A`}}),b.call('POST',path,{body:{reason:`${runId} concurrent refund B`}})]);
    const responses=settled.filter(x=>x.status==='fulfilled').map(x=>x.value);
    const statuses=responses.map(r=>r.status).sort((x,y)=>x-y);
    record('responses',{statuses,networkErrors:settled.length-responses.length,refundIds:responses.filter(r=>r.status===201).map(r=>r.data?.id||null)});
    if(responses.length!==2)throw new Error('BLOCKED: a request failed at transport level; inspect DB before retrying');
    if(JSON.stringify(statuses)!=='[201,409]')throw new Error('FAIL: expected exactly one 201 and one 409; inspect API results and DB');
    record('api-result',{apiResult:'PASS',dbResult:'NOT_RUN',message:'Read-only MCP DB evidence is required to verify uniqueness.'});
  }finally{await Promise.all([a.logout(),b.logout()]);fs.closeSync(fd);}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
