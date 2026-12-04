'use strict';

/**
 * Isolated hypothetical stock snapshot for other Ford dealerships.
 *
 * PROVENANCE & BOUNDARIES:
 * - This static dataset is strictly hypothetical demo data for UI lookup on /vehicles (Admin only).
 * - It is NOT synchronized with external dealerships, NOT backed by live DMS/API feeds,
 *   and contains zero real VINs or internal Phú Mỹ Ford stock codes.
 * - It MUST NOT be imported into `public.vehicles`, `/api/v1/stock`, `/api/v1/stock/export`,
 *   vehicle holds, FIFO queues, orders, or sales reports.
 */
(function (root) {
  const smart = (typeof module !== 'undefined' && module.exports)
    ? require('./smart-vehicle-search')
    : (root && root.pmfSmartVehicleSearch ? root.pmfSmartVehicleSearch : null);

  const RAW_CATALOG = [
    // Sài Gòn Ford (Phổ Quang) — 5 configs
    { showroom: 'Sài Gòn Ford (Phổ Quang)', model: 'Ranger', variant: 'Wildtrak 2.0L Bi-Turbo 4x4 AT', color: 'Vàng Luxe', quantity: 2 },
    { showroom: 'Sài Gòn Ford (Phổ Quang)', model: 'Ranger', variant: 'XLS 2.0L 4x4 AT', color: 'Xám Meteor', quantity: 2 },
    { showroom: 'Sài Gòn Ford (Phổ Quang)', model: 'Everest', variant: 'Titanium+ 2.0L Bi-Turbo 4x4 AT', color: 'Đen Panther', quantity: 1 },
    { showroom: 'Sài Gòn Ford (Phổ Quang)', model: 'Territory', variant: 'Titanium X 1.5L EcoBoost', color: 'Đỏ Ruby', quantity: 2 },
    { showroom: 'Sài Gòn Ford (Phổ Quang)', model: 'Explorer', variant: 'Limited 2.3L EcoBoost 4WD', color: 'Trắng Ngọc Trai', quantity: 1 },

    // Bến Thành Ford — 5 configs
    { showroom: 'Bến Thành Ford', model: 'Ranger', variant: 'XLS 2.0L 4x2 AT', color: 'Trắng Bắc Cực', quantity: 3 },
    { showroom: 'Bến Thành Ford', model: 'Ranger', variant: 'Stormtrak 2.0L Bi-Turbo 4x4 AT', color: 'Xám Meteor', quantity: 1 },
    { showroom: 'Bến Thành Ford', model: 'Everest', variant: 'Platinum 2.0L Bi-Turbo 4x4 AT', color: 'Đen Panther', quantity: 1 },
    { showroom: 'Bến Thành Ford', model: 'Territory', variant: 'Titanium X 1.5L EcoBoost', color: 'Trắng Ngọc Trai', quantity: 2 },
    { showroom: 'Bến Thành Ford', model: 'Transit', variant: 'Trend 16 Chỗ 2.3L TDCi', color: 'Trắng Bắc Cực', quantity: 2 },

    // Cao Thắng Ford — 5 configs
    { showroom: 'Cao Thắng Ford', model: 'Ranger', variant: 'Raptor 2.0L Bi-Turbo 4x4 AT', color: 'Xám Meteor', quantity: 1 },
    { showroom: 'Cao Thắng Ford', model: 'Ranger', variant: 'Sport 2.0L Turbo 4x4 AT', color: 'Xanh Dương', quantity: 2 },
    { showroom: 'Cao Thắng Ford', model: 'Everest', variant: 'Platinum 2.0L Bi-Turbo 4x4 AT', color: 'Trắng Ngọc Trai', quantity: 1 },
    { showroom: 'Cao Thắng Ford', model: 'Territory', variant: 'Sport 1.5L EcoBoost', color: 'Đen Panther', quantity: 2 },
    { showroom: 'Cao Thắng Ford', model: 'Explorer', variant: 'Limited 2.3L EcoBoost 4WD', color: 'Xanh Dương', quantity: 1 },

    // Gia Định Ford — 5 configs
    { showroom: 'Gia Định Ford', model: 'Ranger', variant: 'XLS 2.0L 4x2 AT', color: 'Bạc', quantity: 4 },
    { showroom: 'Gia Định Ford', model: 'Everest', variant: 'Sport 2.0L Turbo 4x2 AT', color: 'Xanh Dương', quantity: 2 },
    { showroom: 'Gia Định Ford', model: 'Everest', variant: 'Ambient 2.0L Turbo 4x2 AT', color: 'Bạc', quantity: 2 },
    { showroom: 'Gia Định Ford', model: 'Territory', variant: 'Trend 1.5L EcoBoost', color: 'Bạc', quantity: 3 },
    { showroom: 'Gia Định Ford', model: 'Transit', variant: 'Premium 16 Chỗ 2.3L TDCi', color: 'Bạc', quantity: 1 },

    // City Ford Bình Triệu — 5 configs
    { showroom: 'City Ford Bình Triệu', model: 'Ranger', variant: 'Sport 2.0L Turbo 4x4 AT', color: 'Đỏ Cam', quantity: 2 },
    { showroom: 'City Ford Bình Triệu', model: 'Ranger', variant: 'XL 2.0L 4x4 MT', color: 'Trắng Bắc Cực', quantity: 3 },
    { showroom: 'City Ford Bình Triệu', model: 'Everest', variant: 'Titanium 2.0L Turbo 4x2 AT', color: 'Trắng Ngọc Trai', quantity: 2 },
    { showroom: 'City Ford Bình Triệu', model: 'Territory', variant: 'Titanium 1.5L EcoBoost', color: 'Đen Panther', quantity: 3 },
    { showroom: 'City Ford Bình Triệu', model: 'Transit', variant: 'Trend 16 Chỗ 2.3L TDCi', color: 'Bạc', quantity: 2 },

    // Western Ford An Lạc — 5 configs
    { showroom: 'Western Ford An Lạc', model: 'Ranger', variant: 'Wildtrak 2.0L Bi-Turbo 4x4 AT', color: 'Trắng Bắc Cực', quantity: 2 },
    { showroom: 'Western Ford An Lạc', model: 'Everest', variant: 'Titanium 2.0L Turbo 4x2 AT', color: 'Nâu Equinox', quantity: 2 },
    { showroom: 'Western Ford An Lạc', model: 'Territory', variant: 'Trend 1.5L EcoBoost', color: 'Trắng Ngọc Trai', quantity: 2 },
    { showroom: 'Western Ford An Lạc', model: 'Explorer', variant: 'Limited 2.3L EcoBoost 4WD', color: 'Đen Panther', quantity: 1 },
    { showroom: 'Western Ford An Lạc', model: 'Transit', variant: 'Premium Plus 18 Chỗ 2.3L TDCi', color: 'Bạc', quantity: 1 },

    // Suối Tiên Ford — 5 configs
    { showroom: 'Suối Tiên Ford', model: 'Ranger', variant: 'Wildtrak 2.0L Bi-Turbo 4x4 AT', color: 'Đen Panther', quantity: 1 },
    { showroom: 'Suối Tiên Ford', model: 'Ranger', variant: 'Raptor 2.0L Bi-Turbo 4x4 AT', color: 'Đỏ Cam', quantity: 1 },
    { showroom: 'Suối Tiên Ford', model: 'Everest', variant: 'Titanium+ 2.0L Bi-Turbo 4x4 AT', color: 'Nâu Equinox', quantity: 2 },
    { showroom: 'Suối Tiên Ford', model: 'Territory', variant: 'Titanium X 1.5L EcoBoost', color: 'Xanh Dương', quantity: 2 },
    { showroom: 'Suối Tiên Ford', model: 'Transit', variant: 'Premium 16 Chỗ 2.3L TDCi', color: 'Trắng Bắc Cực', quantity: 1 },

    // Tân Thuận Ford — 5 configs
    { showroom: 'Tân Thuận Ford', model: 'Ranger', variant: 'Stormtrak 2.0L Bi-Turbo 4x4 AT', color: 'Đen Panther', quantity: 2 },
    { showroom: 'Tân Thuận Ford', model: 'Everest', variant: 'Sport 2.0L Turbo 4x2 AT', color: 'Trắng Ngọc Trai', quantity: 2 },
    { showroom: 'Tân Thuận Ford', model: 'Territory', variant: 'Sport 1.5L EcoBoost', color: 'Đỏ Ruby', quantity: 2 },
    { showroom: 'Tân Thuận Ford', model: 'Explorer', variant: 'Limited 2.3L EcoBoost 4WD', color: 'Đỏ Ruby', quantity: 1 },
    { showroom: 'Tân Thuận Ford', model: 'Transit', variant: 'Trend 16 Chỗ 2.3L TDCi', color: 'Xám Meteor', quantity: 2 },
  ];

  const OTHER_SHOWROOMS_CATALOG = Object.freeze(
    RAW_CATALOG
      .slice()
      .sort((a, b) => (
        a.showroom.localeCompare(b.showroom, 'vi') ||
        a.model.localeCompare(b.model, 'vi') ||
        a.variant.localeCompare(b.variant, 'vi') ||
        a.color.localeCompare(b.color, 'vi')
      ))
      .map(item => Object.freeze({ ...item }))
  );

  function fallbackNormalize(value) {
    return String(value == null ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .trim();
  }

  function searchOtherShowroomsWithMeta(query, rows = OTHER_SHOWROOMS_CATALOG) {
    const sourceRows = Array.isArray(rows) ? rows : [];
    const trimmed = String(query == null ? '' : query).trim();
    if (!trimmed) {
      return { items: sourceRows.slice(), isFuzzy: false, isDefault: true };
    }
    if (smart && typeof smart.rankSmartVehicleMatches === 'function') {
      const res = smart.rankSmartVehicleMatches(sourceRows, trimmed, item => ({
        primary: `${item.model || ''} ${item.variant || ''}`.trim(),
        secondary: String(item.showroom || ''),
        extra: String(item.color || ''),
      }));
      return { ...res, isDefault: false };
    }
    const q = fallbackNormalize(trimmed);
    const tokens = q.split(/\s+/).filter(Boolean);
    const matched = sourceRows.filter(item => {
      const haystack = fallbackNormalize(`${item.showroom} ${item.model} ${item.variant} ${item.color}`);
      return tokens.every(tok => haystack.includes(tok));
    });
    return { items: matched, isFuzzy: false, isDefault: false };
  }

  function searchOtherShowroomsCatalog(query, rows = OTHER_SHOWROOMS_CATALOG) {
    return searchOtherShowroomsWithMeta(query, rows).items;
  }

  const api = {
    OTHER_SHOWROOMS_CATALOG,
    searchOtherShowroomsCatalog,
    searchOtherShowroomsWithMeta,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.pmfOtherShowroomsCatalog = OTHER_SHOWROOMS_CATALOG;
    root.pmfSearchOtherShowrooms = searchOtherShowroomsCatalog;
    root.pmfSearchOtherShowroomsWithMeta = searchOtherShowroomsWithMeta;
  }
})(typeof window !== 'undefined' ? window : globalThis);
