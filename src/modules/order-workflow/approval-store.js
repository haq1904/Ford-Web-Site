'use strict';
function createOrderApprovalStore(db) {
  return {
    async order(client,id,lock=false){return (await client.query(`SELECT * FROM public.sales_orders WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
    async steps(client,orderId){return (await client.query('SELECT * FROM public.order_approval_steps WHERE order_id=$1 ORDER BY step_no',[orderId])).rows;},
    async createSteps(client,orderId){return (await client.query("INSERT INTO public.order_approval_steps(order_id,step_no,status) SELECT $1,n,'pending' FROM generate_series(1,3) n RETURNING *",[orderId])).rows.sort((a,b)=>a.step_no-b.step_no);},
    async submitOrder(client,orderId){return (await client.query('UPDATE public.sales_orders SET submitted_at=clock_timestamp() WHERE id=$1 AND submitted_at IS NULL RETURNING *',[orderId])).rows[0]||null;},
    async decideStep(client,orderId,stepNo,actor,status,reason){return (await client.query("UPDATE public.order_approval_steps SET status=$3,decided_by=$4,decided_at=clock_timestamp(),reason=$5 WHERE order_id=$1 AND step_no=$2 AND status='pending' RETURNING *",[orderId,stepNo,status,actor,reason])).rows[0]||null;},
    async touchOrder(client,orderId){return (await client.query('UPDATE public.sales_orders SET updated_at=clock_timestamp() WHERE id=$1 RETURNING *',[orderId])).rows[0]||null;},
    async cancelOrder(client,orderId,reason){return (await client.query("UPDATE public.sales_orders SET status='cancelled',cancelled_at=clock_timestamp(),cancel_reason=$2 WHERE id=$1 AND cancelled_at IS NULL AND deleted_at IS NULL AND locked_at IS NULL AND completed_at IS NULL RETURNING *",[orderId,reason])).rows[0]||null;},
    async getOrder(orderId){return this.order(db,orderId,false);},
  };
}
module.exports={createOrderApprovalStore};
