/**
 * Lightweight, mobile-first pure SVG/HTML charts for Phú Mỹ Ford.
 * Exposes window.pmfCharts: renderDonut, renderStackedBars, renderBarChart, renderFunnel.
 */
(function (global) {
  'use strict';

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function resolveContainer(el) {
    if (!el) return null;
    if (typeof el === 'string') return document.getElementById(el);
    return el;
  }

  function safeNum(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function renderEmpty(el, text) {
    el.innerHTML = `<div class="pmf-chart-empty">${esc(text || 'Chưa có dữ liệu để hiển thị biểu đồ.')}</div>`;
  }

  /**
   * Donut SVG Chart with percentage legend.
   */
  function renderDonut(target, opts) {
    const el = resolveContainer(target);
    if (!el) return;
    const options = opts || {};
    const segments = Array.isArray(options.segments) ? options.segments : [];
    const total = segments.reduce((sum, seg) => sum + safeNum(seg.value), 0);
    const radius = 58;
    const circumference = 2 * Math.PI * radius;

    if (total <= 0) {
      el.innerHTML = `
        <div class="pmf-donut-wrap">
          <div class="pmf-donut-ring">
            <svg class="pmf-donut-svg" viewBox="0 0 160 160" role="img" aria-label="${esc(options.emptyText || 'Không có dữ liệu')}">
              <circle cx="80" cy="80" r="${radius}" fill="none" stroke="var(--pmf-gray-200)" stroke-width="20"></circle>
            </svg>
            <div class="pmf-donut-center">
              <div class="pmf-donut-center-val">0</div>
              <div class="pmf-donut-center-lbl">${esc(options.centerLabel || 'Tổng')}</div>
            </div>
          </div>
          <div class="pmf-chart-empty">${esc(options.emptyText || 'Chưa có dữ liệu phát sinh.')}</div>
        </div>
      `;
      return;
    }

    let offset = 0;
    const circlesHtml = segments
      .filter(seg => safeNum(seg.value) > 0)
      .map(seg => {
        const val = safeNum(seg.value);
        const dashLen = (val / total) * circumference;
        const gapLen = Math.max(0, circumference - dashLen);
        const strokeDasharray = `${dashLen.toFixed(2)} ${gapLen.toFixed(2)}`;
        const strokeDashoffset = (-offset).toFixed(2);
        offset += dashLen;
        return `<circle cx="80" cy="80" r="${radius}" fill="none" stroke="${esc(seg.color || 'var(--pmf-ford-blue)')}" stroke-width="20" stroke-dasharray="${strokeDasharray}" stroke-dashoffset="${strokeDashoffset}" transform="rotate(-90 80 80)"></circle>`;
      })
      .join('');

    const legendHtml = segments.map(seg => {
      const val = safeNum(seg.value);
      const pct = total > 0 ? Math.round((val / total) * 100) : 0;
      const disp = seg.displayValue !== undefined ? seg.displayValue : String(val);
      return `
        <div class="pmf-legend-row">
          <div class="pmf-legend-left">
            <span class="pmf-legend-dot" style="background: ${esc(seg.color || 'var(--pmf-ford-blue)')};"></span>
            <span class="pmf-legend-label">${esc(seg.label)}</span>
          </div>
          <div class="pmf-legend-right">
            <strong class="pmf-legend-val">${esc(disp)}</strong>
            <span class="pmf-legend-pct">(${pct}%)</span>
          </div>
        </div>
      `;
    }).join('');

    el.innerHTML = `
      <div class="pmf-donut-wrap">
        <div class="pmf-donut-ring">
          <svg class="pmf-donut-svg" viewBox="0 0 160 160" role="img" aria-label="${esc(options.centerLabel || 'Biểu đồ tỷ trọng')}">
            <circle cx="80" cy="80" r="${radius}" fill="none" stroke="var(--pmf-gray-100)" stroke-width="20"></circle>
            ${circlesHtml}
          </svg>
          <div class="pmf-donut-center">
            <div class="pmf-donut-center-val">${esc(options.centerValue !== undefined ? options.centerValue : total)}</div>
            <div class="pmf-donut-center-lbl">${esc(options.centerLabel || 'Tổng')}</div>
          </div>
        </div>
        <div class="pmf-chart-legend">${legendHtml}</div>
      </div>
    `;
  }

  /**
   * Horizontal Stacked Bars.
   */
  function renderStackedBars(target, opts) {
    const el = resolveContainer(target);
    if (!el) return;
    const options = opts || {};
    const rows = Array.isArray(options.rows) ? options.rows : [];
    const series = Array.isArray(options.series) ? options.series : [];

    if (rows.length === 0) {
      renderEmpty(el, options.emptyText);
      return;
    }

    const rowTotals = rows.map(row => {
      const vals = row.values || {};
      const validNums = series.map(s => vals[s.key]).filter(v => typeof v === 'number' && Number.isFinite(v));
      if (validNums.length === 0) return null;
      return validNums.reduce((a, b) => a + Math.max(0, b), 0);
    });
    const maxTotal = Math.max(1, ...rowTotals.filter(v => typeof v === 'number'));

    const legendHtml = series.map(s => `
      <span class="pmf-stacked-legend-item">
        <span class="pmf-legend-dot" style="background: ${esc(s.color)};"></span>
        <span>${esc(s.label)}</span>
      </span>
    `).join('');

    const rowsHtml = rows.map((row, idx) => {
      const rowTotal = rowTotals[idx];
      if (rowTotal === null) {
        return `
          <div class="pmf-stacked-row">
            <div class="pmf-stacked-meta">
              <span class="pmf-stacked-label">${esc(row.label)}</span>
              <span class="pmf-badge badge-cho-coc" style="font-size: 0.72rem;">Chưa có thông tin</span>
            </div>
            <div class="pmf-stacked-track"></div>
          </div>
        `;
      }

      const vals = row.values || {};
      const denom = rowTotal > 0 ? Math.max(maxTotal, rowTotal) : 1;
      const segsHtml = series.map(s => {
        const v = typeof vals[s.key] === 'number' && vals[s.key] > 0 ? vals[s.key] : 0;
        if (v <= 0) return '';
        const wPct = ((v / denom) * 100).toFixed(2);
        return `<div class="pmf-stacked-seg" style="width: ${wPct}%; background: ${esc(s.color)};" title="${esc(s.label)}: ${esc(v)}"></div>`;
      }).join('');

      const countsSummary = series
        .map(s => (typeof vals[s.key] === 'number' ? `${s.label}: ${vals[s.key]}` : null))
        .filter(Boolean)
        .join(' · ');

      return `
        <div class="pmf-stacked-row">
          <div class="pmf-stacked-meta">
            <span class="pmf-stacked-label">${esc(row.label)}</span>
            <span class="pmf-stacked-total">${esc(row.subText || countsSummary || String(rowTotal))}</span>
          </div>
          <div class="pmf-stacked-track">${segsHtml}</div>
        </div>
      `;
    }).join('');

    el.innerHTML = `
      <div class="pmf-stacked-legend">${legendHtml}</div>
      <div class="pmf-stacked-list">${rowsHtml}</div>
    `;
  }

  /**
   * Simple Horizontal Bar Chart.
   */
  function renderBarChart(target, opts) {
    const el = resolveContainer(target);
    if (!el) return;
    const options = opts || {};
    const items = Array.isArray(options.items) ? options.items : [];

    if (items.length === 0) {
      renderEmpty(el, options.emptyText);
      return;
    }

    const maxVal = Math.max(1, ...items.map(it => safeNum(it.value)));
    const rowsHtml = items.map(it => {
      const val = safeNum(it.value);
      const pct = val > 0 ? Math.max(3, Math.round((val / maxVal) * 100)) : 0;
      const disp = it.displayValue !== undefined ? it.displayValue : String(val);
      return `
        <div class="pmf-bar-row">
          <div class="pmf-bar-meta">
            <span class="pmf-bar-label">${esc(it.label)}</span>
            <span class="pmf-bar-val">${esc(disp)}</span>
          </div>
          <div class="pmf-bar-track">
            <div class="pmf-bar-fill" style="width: ${pct}%; background: ${esc(it.color || 'var(--pmf-ford-blue)')};"></div>
          </div>
          ${it.secondaryText ? `<div class="pmf-bar-sub">${esc(it.secondaryText)}</div>` : ''}
        </div>
      `;
    }).join('');

    el.innerHTML = `<div class="pmf-bar-list">${rowsHtml}</div>`;
  }

  /**
   * Process Funnel / Stage Step Chart with optional overdue warning.
   */
  function renderFunnel(target, opts) {
    const el = resolveContainer(target);
    if (!el) return;
    const options = opts || {};
    const steps = Array.isArray(options.steps) ? options.steps : [];
    const overdueCount = Number(options.overdueCount || 0);

    if (steps.length === 0) {
      renderEmpty(el, options.emptyText);
      return;
    }

    const total = steps.reduce((sum, s) => sum + safeNum(s.count), 0);
    const maxCount = Math.max(1, ...steps.map(s => safeNum(s.count)));

    const overdueBanner = overdueCount > 0
      ? `<div class="pmf-funnel-alert">Cảnh báo: Có <strong>${esc(overdueCount)}</strong> hồ sơ quá hạn ngày dự kiến hoàn thành.</div>`
      : '';

    const stepsHtml = steps.map((s, idx) => {
      const cnt = safeNum(s.count);
      const pctOfTotal = total > 0 ? Math.round((cnt / total) * 100) : 0;
      const widthPct = cnt > 0 ? Math.max(6, Math.round((cnt / maxCount) * 100)) : 0;
      return `
        <div class="pmf-funnel-row">
          <div class="pmf-funnel-meta">
            <div class="pmf-funnel-title-wrap">
              <span class="pmf-funnel-step-num">${idx + 1}</span>
              <span class="pmf-funnel-label">${esc(s.label)}</span>
            </div>
            <div class="pmf-funnel-val">
              <strong>${esc(cnt)}</strong>
              <span>(${pctOfTotal}%)</span>
            </div>
          </div>
          <div class="pmf-funnel-track">
            <div class="pmf-funnel-fill" style="width: ${widthPct}%; background: ${esc(s.color || 'var(--pmf-ford-blue)')};"></div>
          </div>
          ${s.sub ? `<div class="pmf-bar-sub">${esc(s.sub)}</div>` : ''}
        </div>
      `;
    }).join('');

    el.innerHTML = `${overdueBanner}<div class="pmf-funnel-list">${stepsHtml}</div>`;
  }

  global.pmfCharts = {
    renderDonut,
    renderStackedBars,
    renderBarChart,
    renderFunnel,
  };
})(window);
