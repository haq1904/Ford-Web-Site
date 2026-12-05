const express = require('express');
const { ApiError, invalid } = require('../../shared/errors');
const { normalize } = require('../orders/decimal');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createRetailPricingService({ db, recordAudit, onInventoryChanged }) {
  if (!db || typeof db.transaction !== 'function' || typeof recordAudit !== 'function') throw new TypeError('Retail pricing needs database and audit');
  return {
    async setWholesale(actor, variantId, body, ifMatch) {
      if (!UUID.test(actor?.id || '') || !UUID.test(variantId || '')) throw invalid('id', 'Mã không hợp lệ.');
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'wsPrice')) throw invalid(null, 'Cần giá sỉ.');
      const price=normalize(body.wsPrice, 'wsPrice', 16, true);
      if (!ifMatch) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Cần phiên bản hiện tại.');
      const tag=/^"([0-9a-f-]{36}):([1-9]\d*):wholesale"$/i.exec(ifMatch);
      if (!tag || tag[1].toLowerCase() !== variantId.toLowerCase()) throw new ApiError(412, 'VERSION_CONFLICT', 'Phiên bản không khớp.');
      return db.transaction(async client => {
        const current=(await client.query('SELECT * FROM public.variant_colors WHERE id=$1 FOR UPDATE',[variantId])).rows[0];
        if (!current) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy màu của phiên bản xe.');
        if (String(current.version)!==tag[2]) throw new ApiError(412, 'VERSION_CONFLICT', 'Phiên bản đã thay đổi.');
        if (current.ws_price !== null && normalize(String(current.ws_price),'wsPrice',16,true) === price) return {data:{id:variantId,wsPrice:current.ws_price,suggestedRetailPrice:current.suggested_retail_price},etag:ifMatch};
        const percent=String(current.retail_markup_percent ?? '10').split('.');
        const percentageUnits=BigInt(percent[0])*10000n+BigInt((percent[1] || '').padEnd(4,'0'));
        const priceCents=BigInt(price.replace('.',''));
        if ((priceCents*(1000000n+percentageUnits)+500000n)/1000000n >= 1000000000000000000n) throw invalid('wsPrice','Giá đề xuất vượt giới hạn lưu trữ.');
        const row=(await client.query('UPDATE public.variant_colors SET ws_price=$2,approved_retail_price=NULL,retail_price_approved_by=NULL,retail_price_approved_at=NULL WHERE id=$1 RETURNING *',[variantId,price])).rows[0];
        await recordAudit(client,{actorId:actor.id,action:'vehicle.wholesale_price.updated',entityType:'variant_color',entityId:variantId,beforeData:{wsPrice:current.ws_price},afterData:{wsPrice:price}});
        if (typeof onInventoryChanged === 'function') {
          await onInventoryChanged(client, { eventType: 'pricing.wholesale_updated', resourceType: 'pricing', resourceId: variantId, roles: ['admin'], actorId: actor.id });
        }
        return {data:{id:variantId,wsPrice:row.ws_price,suggestedRetailPrice:row.suggested_retail_price},etag:`"${variantId}:${row.version}:wholesale"`};
      });
    },
    async approve(actor, variantId, body, ifMatch) {
      if (!UUID.test(actor?.id || '') || !UUID.test(variantId || '')) throw invalid('id', 'Mã không hợp lệ.');
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => k !== 'approvedPrice') || !Object.hasOwn(body, 'approvedPrice')) throw invalid(null, 'Cần giá bán được duyệt.');
      const price = normalize(body.approvedPrice, 'approvedPrice', 16, true);
      if (!ifMatch) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Cần phiên bản hiện tại.');
      const tag = /^"([0-9a-f-]{36}):([1-9]\d*):wholesale"$/i.exec(ifMatch);
      if (!tag || tag[1].toLowerCase() !== variantId.toLowerCase()) throw new ApiError(412, 'VERSION_CONFLICT', 'Phiên bản không khớp.');
      return db.transaction(async client => {
        const current = (await client.query('SELECT * FROM public.variant_colors WHERE id=$1 FOR UPDATE', [variantId])).rows[0];
        if (!current) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy màu của phiên bản xe.');
        if (String(current.version) !== tag[2]) throw new ApiError(412, 'VERSION_CONFLICT', 'Phiên bản đã thay đổi.');
        const catalogStatus = current.catalog_status || (current.is_active ? 'active' : 'discontinued');
        if (catalogStatus === 'procurement_only' || !current.ws_price || !current.suggested_retail_price) throw new ApiError(409, 'PRICE_SUGGESTION_REQUIRED', 'Admin cần nhập giá sỉ và đưa cấu hình vào bán trước khi duyệt giá bán.');
        const next = (await client.query(`UPDATE public.variant_colors SET approved_retail_price=$2,retail_price_approved_by=$3,retail_price_approved_at=clock_timestamp() WHERE id=$1 RETURNING *`, [variantId, price, actor.id])).rows[0];
        await client.query(`INSERT INTO public.vehicle_retail_price_approvals (variant_id,variant_color_id,suggested_price,approved_price,wholesale_price,markup_percent,approved_by,approved_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [current.variant_id, variantId, current.suggested_retail_price, price, current.ws_price, current.retail_markup_percent, actor.id, next.retail_price_approved_at]);
        await recordAudit(client, {actorId:actor.id, action:'vehicle.retail_price.approved', entityType:'variant_color', entityId:variantId, beforeData:{approvedRetailPrice:current.approved_retail_price}, afterData:{approvedRetailPrice:price, suggestedRetailPrice:current.suggested_retail_price}});
        if (typeof onInventoryChanged === 'function') {
          await onInventoryChanged(client, { eventType: 'pricing.retail_approved', resourceType: 'pricing', resourceId: variantId, roles: ['sale', 'admin', 'manager'], actorId: actor.id });
        }
        return {data:{id:variantId,approvedRetailPrice:next.approved_retail_price,approvedAt:next.retail_price_approved_at,approvedBy:actor.id},etag:`"${variantId}:${next.version}:wholesale"`};
      });
    },
  };
}

function createRetailPricingRouter({service, authenticate, authorizeAdmin, verifyCsrf}) {
  if (![authenticate, authorizeAdmin, verifyCsrf].every(x => typeof x === 'function')) throw new TypeError('Retail pricing needs authorization');
  const router=express.Router();
  router.put('/variant-colors/:id/wholesale-price', authenticate, authorizeAdmin, verifyCsrf, async (req,res) => {
    const result=await service.setWholesale(req.auth.user,req.params.id,req.body,req.get('If-Match'));
    res.set('Cache-Control','no-store').set('ETag',result.etag).json({data:result.data});
  });
  router.post('/variant-colors/:id/retail-price/approve', authenticate, authorizeAdmin, verifyCsrf, async (req,res) => {
    const result=await service.approve(req.auth.user,req.params.id,req.body,req.get('If-Match'));
    res.set('Cache-Control','no-store').set('ETag',result.etag).json({data:result.data});
  });
  return router;
}
module.exports={createRetailPricingService,createRetailPricingRouter};
