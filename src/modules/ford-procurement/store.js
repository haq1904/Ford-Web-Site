'use strict';
function createFordProcurementStore(db){return {
 async get(client,id,lock=false){return (await (client||db).query(`SELECT id,request_number,status,created_by,approval_request_id,version,exported_at FROM public.ford_order_requests WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
 async approval(client,id,lock=false){return (await client.query(`SELECT * FROM public.approval_requests WHERE id=$1 AND request_type='ford_procurement'${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
 async hasItems(client,id){return (await client.query('SELECT 1 FROM public.ford_order_request_items WHERE request_id=$1 AND quantity>0 LIMIT 1',[id])).rowCount>0;},
 async newApproval(client,actor){return (await client.query("INSERT INTO public.approval_requests(request_type,requested_by,status,reason) VALUES('ford_procurement',$1,'pending','Trinh duyet tong hop dat xe') RETURNING *",[actor])).rows[0];},
 async addStep(client,id,approvalId,stage){await client.query('INSERT INTO public.ford_procurement_approval_steps(request_id,approval_id,stage) VALUES($1,$2,$3)',[id,approvalId,stage]);},
 async submit(client,id,approvalId){return (await client.query("UPDATE public.ford_order_requests SET status='submitted',approval_request_id=$2 WHERE id=$1 AND status IN ('draft','rejected','legacy_review') RETURNING id,request_number,status,created_by,approval_request_id,version,exported_at",[id,approvalId])).rows[0]||null;},
 async decideApproval(client,id,actor,status,why){return (await client.query("UPDATE public.approval_requests SET status=$2,decision_by=$3,decided_at=clock_timestamp(),decision_reason=$4 WHERE id=$1 AND request_type='ford_procurement' AND status='pending' RETURNING *",[id,status,actor,why])).rows[0]||null;},
 async decideRequest(client,id,approvalId,status,expectedStatus,nextApprovalId){return (await client.query("UPDATE public.ford_order_requests SET status=$3,approval_request_id=COALESCE($5,approval_request_id) WHERE id=$1 AND approval_request_id=$2 AND status=$4 RETURNING id,request_number,status,created_by,approval_request_id,version,exported_at",[id,approvalId,status,expectedStatus,nextApprovalId||null])).rows[0]||null;},
};}
module.exports={createFordProcurementStore};
