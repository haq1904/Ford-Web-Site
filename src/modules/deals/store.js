const {
  normalizeVnPhoneCanonical,
  phoneCanonicalSql,
  phoneDigitsSql,
} = require('../../shared/search-helpers');

const cols = `d.id,d.created_at,d.updated_at,d.customer_id,d.contact_phone,d.assigned_sale_id,d.status,d.interested_variant_id,d.closed_reason,d.created_by,d.version`;

/** db supplies parameterized query and transaction; tx is passed to other module checks. */
function createDealStore(db) {
  function scopeSql(scope, userParam) { return scope === 'own' ? ` AND d.assigned_sale_id = ${userParam}` : ''; }
  return {
    async list({ actorId, scope, pageSize, offset, status, assignedSaleId, q, from, to }) {
      const cleanQ = typeof q === 'string' ? q.trim() : null;
      const args = [actorId, status ?? null, assignedSaleId ?? null, cleanQ || null, from ?? null, to ?? null];
      const where = `WHERE $1::uuid IS NOT NULL AND ($2::text IS NULL OR d.status=$2) AND ($3::uuid IS NULL OR d.assigned_sale_id=$3) AND ($4::text IS NULL OR position($4 in d.contact_phone)>0 OR (regexp_replace($4, '\\D', '', 'g') <> '' AND (position(regexp_replace($4, '\\D', '', 'g') in ${phoneDigitsSql('d.contact_phone')}) > 0 OR position(regexp_replace($4, '\\D', '', 'g') in ${phoneCanonicalSql('d.contact_phone')}) > 0)))${scopeSql(scope, '$1').length ? '' : ''} AND ($5::date IS NULL OR d.created_at >= ($5::date::timestamp AT TIME ZONE 'UTC')) AND ($6::date IS NULL OR d.created_at < (($6::date + 1)::timestamp AT TIME ZONE 'UTC'))${scopeSql(scope, '$1')}`;
      const total = await db.query(`SELECT count(*)::int AS total FROM public.deals d ${where}`, args);
      const rows = await db.query(`SELECT ${cols} FROM public.deals d ${where} ORDER BY d.created_at DESC,d.id LIMIT $7 OFFSET $8`, [...args,pageSize,offset]);
      return { rows: rows.rows, total: total.rows[0].total };
    },
    async get(id, actorId, scope, client = db) {
      const result = await client.query(`SELECT ${cols} FROM public.deals d WHERE d.id=$1${scopeSql(scope, '$2')}`, scope === 'own' ? [id,actorId] : [id]);
      return result.rows[0] || null;
    },
    async duplicate(phone, actorId, statuses) {
      const canonical = normalizeVnPhoneCanonical(phone);
      let phoneSql = 'd.contact_phone = $1';
      const params = [phone, actorId, statuses];
      if (canonical && canonical !== phone) {
        params.push(canonical);
        phoneSql = `(d.contact_phone = $1 OR (${phoneCanonicalSql('d.contact_phone')} <> '' AND ${phoneCanonicalSql('d.contact_phone')} = $4))`;
      } else if (canonical) {
        phoneSql = `(d.contact_phone = $1 OR (${phoneCanonicalSql('d.contact_phone')} <> '' AND ${phoneCanonicalSql('d.contact_phone')} = $1))`;
      }
      const { rows } = await db.query(`
        SELECT count(*)::int AS count,coalesce(bool_or(d.assigned_sale_id=$2),false) AS own
        FROM public.deals d
        WHERE ${phoneSql}
          AND d.status = ANY($3::text[])
          AND (NOT EXISTS (
            SELECT 1 FROM public.sales_orders o
            WHERE o.deal_id=d.id AND o.status IN ('completed','delivered')
          ) OR EXISTS (
            SELECT 1 FROM public.sales_orders o
            WHERE o.deal_id=d.id AND (o.status IS NULL OR o.status NOT IN ('completed','delivered','cancelled','closed'))
          ))`, params);
      return rows[0];
    },
    async history(id, actorId, scope, limit, offset) {
      const args=[id,actorId];
      const where=`WHERE d.id=$1 AND $2::uuid IS NOT NULL${scopeSql(scope,'$2')}`;
      const count=await db.query(`SELECT count(*)::int AS total FROM public.deal_histories h JOIN public.deals d ON d.id=h.deal_id ${where}`,args);
      const { rows } = await db.query(`SELECT h.id,h.created_at,h.deal_id,h.action,h.reason,h.actor_id,h.occurred_at FROM public.deal_histories h JOIN public.deals d ON d.id=h.deal_id ${where} ORDER BY h.occurred_at,h.id LIMIT $3 OFFSET $4`, [...args,limit,offset]);
      return {rows,total:count.rows[0].total};
    },
    async create(actorId, body, verifyCustomer) {
      return db.transaction(async tx => {
        if (body.customerId) await verifyCustomer(tx, actorId, body.customerId);
        const result = await tx.query(`INSERT INTO public.deals(customer_id,contact_phone,assigned_sale_id,status,interested_variant_id,created_by) VALUES($1,$2,$3,'new',$4,$3) RETURNING id`, [body.customerId ?? null,body.contactPhone,actorId,body.interestedVariantId ?? null]);
        const id=result.rows[0].id;
        await tx.query("INSERT INTO public.deal_histories(deal_id,action,actor_id,occurred_at) VALUES($1,'created',$2,now())",[id,actorId]);
        return this.get(id,actorId,'own',tx);
      });
    },
    async change({ id, actorId, scope, expected, body, reason, close, verifyCustomer, canClose }) {
      return db.transaction(async tx => {
        const args = scope === 'own' ? [id,actorId] : [id];
        const { rows }=await tx.query(`SELECT ${cols} FROM public.deals d WHERE d.id=$1${scopeSql(scope,'$2')} FOR UPDATE`,args);
        const old=rows[0]; if (!old) return { kind:'missing' };
        if (String(old.version)!==expected) return {kind:'conflict'};
        if (old.status==='closed') return {kind:'closed'};
        if (close && await canClose(tx,actorId,old)!==true) return {kind:'unconfigured'};
        if (body.customerId) await verifyCustomer(tx,actorId,body.customerId);
        const map={ customerId:'customer_id',contactPhone:'contact_phone',interestedVariantId:'interested_variant_id' };
        const keys=Object.keys(body); const params=keys.map(k=>body[k]);
        const sets=keys.map((k,i)=>`${map[k]}=$${i+2}`);
        if(close){sets.push("status='closed'");sets.push(`closed_reason=$${params.length+2}`);params.push(reason);}
        await tx.query(`UPDATE public.deals SET ${sets.join(',')} WHERE id=$1`,[id,...params]);
        await tx.query('INSERT INTO public.deal_histories(deal_id,action,reason,actor_id,occurred_at) VALUES($1,$2,$3,$4,now())',[id,close?'closed':'updated',reason ?? null,actorId]);
        return { kind:'ok', row:await this.get(id,actorId,scope,tx) };
      });
    },
  };
}
module.exports={createDealStore};
