(function () {
  'use strict';

  // These tables render their complete result set in the browser. Server-paged
  // tables have their own controls and must not be paginated a second time.
  const bodies = [
    'activities-table-body', 'history-check-tbody', 'detail-payments-tbody',
    'leaderboard-table-body', 'retail-pricing-body', 'stock-matrix-body',
    'dealer-import-rows', 'import-preview-tbody', 'catalog-lifecycle-tbody',
    'create-ford-order-tbody',
  ];
  const states = new WeakMap();
  const size = 10;

  function attach(body) {
    if (states.has(body)) return;
    const table = body.closest('table');
    if (!table) return;
    const pager = document.createElement('nav');
    pager.className = 'pmf-table-local-pager';
    pager.setAttribute('aria-label', 'Chuyển trang bảng');
    pager.innerHTML = '<button type="button" class="btn btn-outline" data-page-prev>Trước</button><span aria-live="polite" data-page-info></span><button type="button" class="btn btn-outline" data-page-next>Sau</button>';
    table.insertAdjacentElement('afterend', pager);
    const state = { body, pager, page: 1 };
    states.set(body, state);
    const render = () => {
      // Ignore the loading/empty row and rows hidden by their owning view.
      const rows = Array.from(body.rows).filter(row => !row.hidden && row.style.display !== 'none' && !(row.cells.length === 1 && row.cells[0].colSpan > 1));
      const totalPages = Math.max(1, Math.ceil(rows.length / size));
      state.page = Math.min(Math.max(1, state.page), totalPages);
      for (const row of body.rows) row.removeAttribute('data-pmf-page-hidden');
      rows.forEach((row, index) => {
        if (index < (state.page - 1) * size || index >= state.page * size) row.setAttribute('data-pmf-page-hidden', '');
      });
      pager.hidden = rows.length <= size;
      pager.querySelector('[data-page-info]').textContent = `Trang ${state.page} / ${totalPages} · ${rows.length} dòng`;
      pager.querySelector('[data-page-prev]').disabled = state.page <= 1;
      pager.querySelector('[data-page-next]').disabled = state.page >= totalPages;
    };
    pager.querySelector('[data-page-prev]').addEventListener('click', () => { state.page--; render(); });
    pager.querySelector('[data-page-next]').addEventListener('click', () => { state.page++; render(); });
    new MutationObserver(records => {
      if (records.some(record => record.type === 'childList' && record.target === body)) {
        state.page = 1;
        render();
      }
    }).observe(body, { childList: true });
    render();
  }

  function scan() {
    for (const id of bodies) {
      const body = document.getElementById(id);
      if (body) attach(body);
    }
    for (const selector of ['#variant-breakdown-table tbody', '#other-showrooms-table tbody']) {
      const body = document.querySelector(selector);
      if (body) attach(body);
    }
  }
  function start() {
    scan();
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
