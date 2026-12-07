const {
  escapeLike,
  foldSearchText,
  foldVietnameseSql,
  phoneDigitsSql,
  phoneCanonicalSql,
  normalizeVnPhoneCanonical,
  extractPhoneSearchPatterns,
} = require('../../shared/search-helpers');

// Scopes are closed enums; only values, never SQL fragments, cross this boundary.
const columns = {
  customerType: 'customer_type',
  legalName: 'legal_name',
  phone: 'phone',
  email: 'email',
  address: 'address',
  identityNumber: 'identity_number',
  taxCode: 'tax_code',
  representativeName: 'representative_name',
  representativeTitle: 'representative_title',
  careStatus: 'care_status',
  careStatusNote: 'care_status_note',
};

function scopeClause(scope, values, alias = 'c') {
  if (scope.kind === 'all') return 'TRUE';
  if (scope.kind === 'createdBy') {
    if (typeof scope.userId !== 'string') throw new Error('Invalid customer scope');
    values.push(scope.userId);
    return `${alias}.created_by = $${values.length}::uuid`;
  }
  if (scope.kind === 'assignedRegistration') {
    if (typeof scope.userId !== 'string') throw new Error('Invalid customer scope');
    return `EXISTS (SELECT 1 FROM public.sales_orders _o JOIN public.registration_cases _rc ON _rc.order_id = _o.id WHERE _o.customer_id = ${alias}.id)`;
  }
  throw new Error('Invalid customer scope');
}

function createCustomerStore(db) {
  return {
    async list(scope, options) {
      const values = [];
      const parts = [scopeClause(scope, values)];
      const rawQ = typeof options.q === 'string' ? options.q.trim() : '';
      if (rawQ) {
        const visibleSet = Array.isArray(options.visibleFields)
          ? new Set(options.visibleFields)
          : new Set(['phone', 'email', 'identityNumber', 'taxCode', 'representativeName']);
        const escapedPat = `%${escapeLike(rawQ)}%`;
        values.push(escapedPat);
        const rawIdx = values.length;
        const foldedQ = foldSearchText(rawQ);
        const foldedPat = `%${escapeLike(foldedQ)}%`;
        let foldedIdx = rawIdx;
        if (foldedPat !== escapedPat) {
          values.push(foldedPat);
          foldedIdx = values.length;
        }
        const orClauses = [
          `c.legal_name ILIKE $${rawIdx} ESCAPE '\\'`,
          `${foldVietnameseSql('c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'`,
        ];
        if (visibleSet.has('phone')) {
          orClauses.push(`c.phone ILIKE $${rawIdx} ESCAPE '\\'`);
          for (const phonePat of extractPhoneSearchPatterns(rawQ)) {
            values.push(phonePat);
            const phoneIdx = values.length;
            orClauses.push(`${phoneDigitsSql('c.phone')} LIKE $${phoneIdx} ESCAPE '\\'`);
            orClauses.push(`${phoneCanonicalSql('c.phone')} LIKE $${phoneIdx} ESCAPE '\\'`);
          }
        }
        if (visibleSet.has('identityNumber')) {
          orClauses.push(`c.identity_number ILIKE $${rawIdx} ESCAPE '\\'`);
        }
        if (visibleSet.has('taxCode')) {
          orClauses.push(`c.tax_code ILIKE $${rawIdx} ESCAPE '\\'`);
        }
        if (visibleSet.has('email')) {
          orClauses.push(`c.email ILIKE $${rawIdx} ESCAPE '\\'`);
        }
        if (visibleSet.has('representativeName')) {
          orClauses.push(`c.representative_name ILIKE $${rawIdx} ESCAPE '\\'`);
          orClauses.push(`${foldVietnameseSql('c.representative_name')} LIKE $${foldedIdx} ESCAPE '\\'`);
        }
        parts.push(`(${orClauses.join(' OR ')})`);
      }
      if (options.customerType) {
        values.push(options.customerType);
        parts.push(`c.customer_type = $${values.length}`);
      }
      if (options.careStatus) {
        if (options.careStatus === 'unset') {
          parts.push('c.care_status IS NULL');
        } else {
          values.push(options.careStatus);
          parts.push(`c.care_status = $${values.length}`);
        }
      }
      const where = parts.join(' AND ');
      const sort = { createdAt: 'c.created_at', legalName: 'c.legal_name', customerType: 'c.customer_type' }[options.sort];
      if (!sort) throw new Error('Invalid customer sort');
      const count = await db.query(
        `SELECT count(*)::int AS total,
           count(*) FILTER (WHERE c.customer_type = 'company')::int AS company_count,
           count(*) FILTER (WHERE c.customer_type = 'individual')::int AS individual_count
         FROM public.customers c WHERE ${where}`,
        values
      );
      const result = await db.query(
        `SELECT c.* FROM public.customers c WHERE ${where} ORDER BY ${sort} ${options.desc ? 'DESC' : 'ASC'}, c.id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, options.pageSize, (options.page - 1) * options.pageSize]
      );
      const countRow = count.rows[0] || {};
      const total = Number(countRow.total || 0);
      return {
        rows: result.rows,
        total,
        summary: {
          total,
          companyCount: Number(countRow.company_count || 0),
          individualCount: Number(countRow.individual_count || 0),
        },
      };
    },
    async get(scope, id) {
      const values = [id];
      const clause = scopeClause(scope, values);
      return (await db.query(`SELECT c.* FROM public.customers c WHERE c.id = $1 AND ${clause}`, values)).rows[0];
    },
    async create(actor, body) {
      const keys = Object.keys(body);
      const names = keys.map(x => columns[x]);
      return (await db.query(
        `INSERT INTO public.customers (created_by, ${names.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
        [actor, ...keys.map(x => body[x])]
      )).rows[0];
    },
    async update(scope, id, version, body) {
      const values = [id, version];
      const clause = scopeClause(scope, values);
      const sets = Object.keys(body).map(key => {
        values.push(body[key]);
        return `${columns[key]} = $${values.length}`;
      });
      return (await db.query(
        `UPDATE public.customers c SET ${sets.join(', ')} WHERE c.id = $1 AND c.version = $2 AND ${clause} RETURNING c.*`,
        values
      )).rows[0];
    },
    async duplicates(scope, fields) {
      const values = [];
      const checks = [];
      for (const [key, value] of Object.entries(fields)) {
        values.push(value);
        checks.push({ key, sql: `c.${columns[key]} = $${values.length}` });
      }
      const unrestricted = checks.map(c => `EXISTS (SELECT 1 FROM public.customers c WHERE ${c.sql}) AS "${c.key}"`).join(', ');
      const scopeValues = values.slice();
      const scopeSql = scopeClause(scope, scopeValues);
      const row = (await db.query(
        `SELECT ${unrestricted}, (SELECT c.id FROM public.customers c WHERE (${checks.map(c => c.sql).join(' OR ')}) AND ${scopeSql} ORDER BY c.created_at, c.id LIMIT 1) AS visible_id`,
        scopeValues
      )).rows[0];
      return row;
    },
  };
}

module.exports = { createCustomerStore };
