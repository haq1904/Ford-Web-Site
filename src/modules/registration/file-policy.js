'use strict';

const SCOPES = Object.freeze({ case: 'registration-result', item: 'registration-checklist' });

/**
 * canReadCase must independently check current actor role and record scope.
 * canLink runs inside the order/case transaction and reserves file metadata;
 * upload is separate and must use the scope matching its intended purpose.
 */
function createRegistrationFilePolicy({ db, canReadCase }) {
  if (!db || typeof db.query !== 'function' || typeof canReadCase !== 'function') throw new TypeError('Registration file policy dependencies required');
  return {
    async canLink(actor, fileId, caseRow, client, context) {
      const kind=context?.kind;
      if (!actor?.id || !fileId || !caseRow?.id || !caseRow?.order_id || !SCOPES[kind] ||
          (kind==='item' && !context.itemId) || !client || typeof client.query !== 'function') return false;
      if (await canReadCase(actor,caseRow,client)!==true) return false;
      const file=(await client.query(`SELECT f.id FROM public.stored_files f
        WHERE f.id=$1 AND f.uploaded_by=$2 AND f.access_scope=$3 AND f.size_bytes>0
          AND lower(f.mime_type) IN ('application/pdf','image/jpeg','image/png') FOR UPDATE OF f`,
        [fileId,actor.id,SCOPES[kind]])).rows[0];
      if (!file) return false;
      // A file can be reattached only to the same slot. Never share it across
      // a different checklist item, result, order, or document category.
      const occupied=await client.query(`SELECT EXISTS (
        SELECT 1 FROM public.registration_cases r WHERE r.result_file_id=$1 AND NOT ($2::text='case' AND r.id=$3)
        UNION ALL SELECT 1 FROM public.registration_checklist_items i WHERE i.file_id=$1 AND NOT ($2::text='item' AND i.id=$4::uuid AND i.case_id=$3)
        UNION ALL SELECT 1 FROM public.document_versions v WHERE v.file_id=$1
        UNION ALL SELECT 1 FROM public.customer_documents c WHERE c.file_id=$1
        UNION ALL SELECT 1 FROM public.payment_requests p WHERE p.evidence_file_id=$1
        UNION ALL SELECT 1 FROM public.refund_requests r WHERE r.evidence_file_id=$1
        UNION ALL SELECT 1 FROM public.bank_loans b WHERE b.approval_notice_file_id=$1
        UNION ALL SELECT 1 FROM public.invoices i WHERE i.file_id=$1
        UNION ALL SELECT 1 FROM public.handovers h WHERE h.inspection_photo_file_id=$1
      ) AS used`,[fileId,kind,caseRow.id,context.itemId??null]);
      return occupied.rows[0]?.used===false;
    },
    async canViewFileRef(actor, caseRow, fileId, kind, itemId) {
      if (!actor?.id || !fileId || !caseRow?.id || !SCOPES[kind] || (kind==='item' && !itemId)) return false;
      if (await canReadCase(actor,caseRow,db)!==true) return false;
      const result=await db.query(`SELECT 1 FROM public.stored_files f
        WHERE f.id=$1 AND f.access_scope=$2 AND (
          ($3::text='case' AND EXISTS (SELECT 1 FROM public.registration_cases r WHERE r.id=$4 AND r.result_file_id=f.id)) OR
          ($3::text='item' AND EXISTS (SELECT 1 FROM public.registration_checklist_items i WHERE i.id=$5::uuid AND i.case_id=$4 AND i.file_id=f.id))
        )`,[fileId,SCOPES[kind],kind,caseRow.id,itemId??null]);
      return result.rowCount>0;
    },
    // For GET /files/:id and download. Linked files follow the case's current
    // permissions, even for the uploader; a still-unlinked upload remains
    // accessible only to the uploader who needs to attach it.
    async canReadFile(actor, file) {
      if (!actor?.id || !file?.id || !Object.values(SCOPES).includes(file.access_scope)) return false;
      const cases=await db.query(`SELECT r.* FROM public.registration_cases r WHERE
        ($2::text='registration-result' AND r.result_file_id=$1) OR
        ($2::text='registration-checklist' AND EXISTS
          (SELECT 1 FROM public.registration_checklist_items i WHERE i.case_id=r.id AND i.file_id=$1))
        ORDER BY r.id LIMIT 2`,[file.id,file.access_scope]);
      if (cases.rows.length>1) return false;
      if (cases.rows.length===1) return await canReadCase(actor,cases.rows[0],db)===true;
      return file.uploaded_by===actor.id;
    },
  };
}

module.exports = { createRegistrationFilePolicy, REGISTRATION_FILE_SCOPES: SCOPES };
