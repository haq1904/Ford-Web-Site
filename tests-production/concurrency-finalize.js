'use strict';

// Two independent sessions compete on the same approved refund or ready handover.
// Test fixtures and isolated business writes are mandatory; no DB access here.
const fs=require('node:fs');
const {Session,validateBase,expectStatus,id,etag,uploadForm}=require('./api/client');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG=/^TEST-[A-Za-z0-9_-]{4,40}$/;
const PDF=Buffer.from('%PDF-1.4\n% TEST ONLY - NO REAL REFUND\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
function flag(k){if(process.env[k]!=='1')throw new Error(`BLOCKED: ${k}=1 is required`);}
function u(v,k){if(!UUID.test(v||''))throw new Error(`BLOCKED: ${k} must be a UUID`);return v;}
function ok(r,status,step){expectStatus(r,status,step);return r;}
async function main(){
  const mode=process.argv[2];if(!['refund','handover'].includes(mode))throw new Error('Usage: node concurrency-finalize.js refund|handover');
  for(const k of ['PMF_RUN_API','PMF_ALLOW_WRITES','PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS','PMF_RACE_ALLOW_WRITES'])flag(k);
  if(mode==='handover')flag('PMF_UI_ALLOW_FINALIZE');
  const tag=process.env.PMF_RUN_ID;if(!TAG.test(tag||''))throw new Error('BLOCKED: invalid TEST runId');
  const f=JSON.parse(fs.readFileSync(process.env.PMF_FIXTURES_PATH,'utf8'));if(f.runId!==tag)throw new Error('BLOCKED: runId mismatch');
  const orderId=u(f[`${mode}FinalizeRaceOrderId`],`${mode}FinalizeRaceOrderId`);
  const targetId=u(f[`${mode}FinalizeRaceId`],`${mode}FinalizeRaceId`);
  if(!process.env.PMF_RACE_ARTIFACT_PATH)throw new Error('BLOCKED: PMF_RACE_ARTIFACT_PATH is required');
  const fd=fs.openSync(process.env.PMF_RACE_ARTIFACT_PATH,'wx',0o600);
  const record=(type,x={})=>{const line=JSON.stringify({runId:tag,mode,type,orderId,targetId,at:new Date().toISOString(),...x});fs.writeSync(fd,line+'\n');console.log(line);};
  const role=mode==='refund'?'ACCOUNTANT':'SALE',aliases=mode==='refund'?['accountant','ketoan']:['sale'];
  const a=new Session(validateBase(process.env.PMF_BASE_URL)),b=new Session(validateBase(process.env.PMF_BASE_URL));
  try{
    for(const s of [a,b]){await s.login(process.env[`PMF_${role}_USERNAME`],process.env[`PMF_${role}_PASSWORD`]);if(s.roles.length!==1||!aliases.includes(String(s.roles[0]).toLowerCase()))throw new Error('BLOCKED: dedicated single-role account required');}
    if(a.userId!==b.userId)throw new Error('BLOCKED: both sessions must belong to the same test account');
    const get=async path=>ok(await a.call('GET',`/api/v1${path}`),200,`read ${path}`);
    const order=(await get(`/orders/${orderId}`)).data;
    if(typeof order.note!=='string'||!order.note.includes(tag))throw new Error('BLOCKED: order is not tagged for this run');
    let target,path,body;
    if(mode==='refund'){
      target=await get(`/refunds/${targetId}`);
      if(target.data.orderId!==orderId||target.data.status!=='approved')throw new Error('BLOCKED: refund must be approved and belong to test order');
      const file=ok(await a.call('POST','/api/v1/files',{body:uploadForm('refund',`${tag}-refund-proof.pdf`,'application/pdf',PDF)}),201,'upload test refund proof');
      const proofId=id(file,'test proof');record('proof',{proofId});path=`/api/v1/refunds/${targetId}/complete`;body={evidenceFileId:proofId};
    }else{
      target=await get(`/handovers/${targetId}`);
      if(target.data.orderId!==orderId||target.data.saleId!==a.userId||['delivered','completed'].includes(target.data.status))throw new Error('BLOCKED: handover must be open and belong to this Sale and test order');
      const documentId=u(f.handoverFinalizeRaceDocumentId,'handoverFinalizeRaceDocumentId');
      const document=(await get(`/documents/${documentId}`)).data;
      if(document.orderId!==orderId||document.documentType!=='handover')throw new Error('BLOCKED: handover document must belong to test order');
      const versions=(await get(`/documents/${documentId}/versions`)).data;
      if(!Array.isArray(versions)||!versions.some(v=>v.isSigned===true&&v.fileId))throw new Error('BLOCKED: handover document needs a signed TEST version');
      const readiness=(await get(`/handovers/${targetId}/readiness`)).data;
      if(readiness.ready!==true)throw new Error('BLOCKED: handover is not ready');
      path=`/api/v1/handovers/${targetId}/complete`;body={handoverAt:new Date().toISOString(),signedDocumentId:documentId};
    }
    const ifMatch=etag(target,'race target');record('preflight');
    const settled=await Promise.allSettled([a.call('POST',path,{body,ifMatch}),b.call('POST',path,{body,ifMatch})]);
    const replies=settled.filter(x=>x.status==='fulfilled').map(x=>x.value);
    const statuses=replies.map(r=>r.status).sort((x,y)=>x-y);
    record('responses',{statuses,networkErrors:2-replies.length});
    if(replies.length!==2)throw new Error('BLOCKED: network failed; inspect DB before retry');
    if(statuses.length!==2||statuses[0]!==200||![409,412].includes(statuses[1]))throw new Error('FAIL: expected one success and one stale/conflict response');
    record('api-result',{apiResult:'PASS',dbResult:'NOT_RUN',message:'Verify DB state through MCP before reporting end-to-end PASS.'});
  }finally{await Promise.all([a.logout(),b.logout()]);fs.closeSync(fd);}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
