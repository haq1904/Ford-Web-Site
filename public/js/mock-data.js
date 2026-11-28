/**
 * PHÚ MỸ FORD - MOCK DATA ADAPTER (mock-data.js)
 * Mô phỏng API v1 theo Hợp đồng API & Đặc tả 5 vai trò Phú Mỹ Ford.
 * Cung cấp dữ liệu mẫu xe, tồn kho, đơn hàng, khách hàng, thông báo và KPI.
 */

(function () {
  'use strict';

  // 1. DANH MỤC DÒNG XE & PHIÊN BẢN (Catalog)
  const VEHICLE_MODELS = [
    {
      id: 'ranger-wildtrak',
      code: 'RANGER-WT-4X4',
      name: 'Ford Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT',
      category: 'Bán tải',
      listPrice: 979000000,
      colors: ['Vàng Luxe', 'Đen Panther', 'Trắng Tuyết', 'Xám Meteor', 'Bạc Tỏa Sáng']
    },
    {
      id: 'everest-titanium-plus',
      code: 'EVEREST-TIT-4WD',
      name: 'Ford Everest Titanium+ 2.0L Bi-Turbo 4x4 AT',
      category: 'SUV 7 Chỗ',
      listPrice: 1468000000,
      colors: ['Trắng Tuyết', 'Đen Absolute', 'Nâu Equinox', 'Xanh Dương', 'Bạc Sang Trọng']
    },
    {
      id: 'territory-titanium-x',
      code: 'TERRITORY-TIT-X',
      name: 'Ford Territory Titanium X 1.5L EcoBoost',
      category: 'C-SUV',
      listPrice: 929000000,
      colors: ['Trắng Kim Cương', 'Đen Panther', 'Đỏ Ruby', 'Nâu Ánh Kim', 'Bạc']
    },
    {
      id: 'explorer-limited',
      code: 'EXPLORER-LIM-4WD',
      name: 'Ford Explorer Limited 2.3L EcoBoost 4WD',
      category: 'Full-size SUV',
      listPrice: 2099000000,
      colors: ['Trắng Star White', 'Đen Agate', 'Xanh Stone Blue', 'Đỏ Rapid Red']
    },
    {
      id: 'transit-trend',
      code: 'TRANSIT-TREND-16',
      name: 'Ford Transit Trend 16 Chỗ 2.3L TDCi',
      category: 'Thương mại',
      listPrice: 905000000,
      colors: ['Bạc Nhũ', 'Trắng Kim Cương']
    }
  ];

  // 2. KHO XE CHI TIẾT & SỐ VIN (Vehicles & VIN Inventory)
  const VEHICLES = [
    {
      vin: 'VNPMF2026WT00188',
      modelId: 'ranger-wildtrak',
      modelName: 'Ford Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT',
      color: 'Vàng Luxe',
      engineNo: 'EN-WT26-9881',
      listPrice: 979000000,
      salePrice: 969000000,
      status: 'OK', // Sẵn sàng xuất kho
      statusLabel: 'Sẵn sàng bán',
      location: 'Kho Phú Mỹ Quận 7 - Ô A12',
      lotCode: 'LOT-2026-Q1-01',
      eta: '2026-03-01',
      createdAt: '2026-02-15'
    },
    {
      vin: 'VNPMF2026WT00189',
      modelId: 'ranger-wildtrak',
      modelName: 'Ford Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT',
      color: 'Đen Panther',
      engineNo: 'EN-WT26-9882',
      listPrice: 979000000,
      salePrice: 979000000,
      status: 'DANG_GIU', // Đang giữ deal
      statusLabel: 'Đang giữ cọc',
      location: 'Kho Phú Mỹ Quận 7 - Ô A14',
      lotCode: 'LOT-2026-Q1-01',
      assignedSale: 'Nguyễn Văn Hùng (Sale 01)',
      orderId: 'ORD-2026-0312',
      createdAt: '2026-02-16'
    },
    {
      vin: 'VNPMF2026EV00234',
      modelId: 'everest-titanium-plus',
      modelName: 'Ford Everest Titanium+ 2.0L Bi-Turbo 4x4 AT',
      color: 'Trắng Tuyết',
      engineNo: 'EN-EV26-4431',
      listPrice: 1468000000,
      salePrice: 1450000000,
      status: 'OK_XE', // Đã PDI đạt chuẩn
      statusLabel: 'Đã PDI (OK XE)',
      location: 'Showroom Phú Mỹ Ford - Tầng Trưng Bày',
      lotCode: 'LOT-2026-Q1-02',
      createdAt: '2026-02-18'
    },
    {
      vin: 'VNPMF2026EV00235',
      modelId: 'everest-titanium-plus',
      modelName: 'Ford Everest Titanium+ 2.0L Bi-Turbo 4x4 AT',
      color: 'Đen Absolute',
      engineNo: 'EN-EV26-4432',
      listPrice: 1468000000,
      salePrice: 1468000000,
      status: 'CHO_GIAO', // Chờ giao cho khách
      statusLabel: 'Chờ bàn giao',
      location: 'Khu vực PDI Bàn Giao Xe',
      lotCode: 'LOT-2026-Q1-02',
      assignedSale: 'Trần Thị Thu (Sale 02)',
      orderId: 'ORD-2026-0298',
      deliveryDate: '2026-03-02',
      createdAt: '2026-02-10'
    },
    {
      vin: 'VNPMF2026TR00551',
      modelId: 'territory-titanium-x',
      modelName: 'Ford Territory Titanium X 1.5L EcoBoost',
      color: 'Trắng Kim Cương',
      engineNo: 'EN-TR26-1102',
      listPrice: 929000000,
      salePrice: 919000000,
      status: 'OK',
      statusLabel: 'Sẵn sàng bán',
      location: 'Kho Phú Mỹ Quận 7 - Ô B04',
      lotCode: 'LOT-2026-Q1-03',
      createdAt: '2026-02-20'
    },
    {
      vin: 'VNPMF2026TR00552',
      modelId: 'territory-titanium-x',
      modelName: 'Ford Territory Titanium X 1.5L EcoBoost',
      color: 'Đỏ Ruby',
      engineNo: 'EN-TR26-1103',
      listPrice: 929000000,
      salePrice: 929000000,
      status: 'DA_GIAO',
      statusLabel: 'Đã bàn giao',
      location: 'Đã xuất đại lý',
      lotCode: 'LOT-2026-Q1-03',
      assignedSale: 'Lê Hoàng Nam (Sale 03)',
      orderId: 'ORD-2026-0275',
      createdAt: '2026-01-25'
    },
    {
      vin: 'VNPMF2026EX00091',
      modelId: 'explorer-limited',
      modelName: 'Ford Explorer Limited 2.3L EcoBoost 4WD',
      color: 'Xanh Stone Blue',
      engineNo: 'EN-EX26-0911',
      listPrice: 2099000000,
      salePrice: 2099000000,
      status: 'OK_XE',
      statusLabel: 'Đã PDI (OK XE)',
      location: 'Showroom Phú Mỹ Ford - VIP Lounge',
      lotCode: 'LOT-2026-Q1-EX',
      createdAt: '2026-02-12'
    },
    {
      vin: 'VNPMF2026TT00712',
      modelId: 'transit-trend',
      modelName: 'Ford Transit Trend 16 Chỗ 2.3L TDCi',
      color: 'Bạc Nhũ',
      engineNo: 'EN-TT26-7712',
      listPrice: 905000000,
      salePrice: 895000000,
      status: 'OK',
      statusLabel: 'Sẵn sàng bán',
      location: 'Bãi Xe Thương Mại Phú Mỹ',
      lotCode: 'LOT-2026-Q1-TR',
      createdAt: '2026-02-14'
    }
  ];

  // 3. KHÁCH HÀNG (Customers)
  const CUSTOMERS = [
    {
      id: 'CUST-001',
      name: 'Nguyễn Thành Long',
      type: 'INDIVIDUAL',
      phone: '0903123456',
      email: 'thanhlong.nguyen@gmail.com',
      idCard: '079088001234',
      address: '124 Nguyễn Thị Thập, P. Tân Phú, Quận 7, TP.HCM',
      assignedSale: 'Nguyễn Văn Hùng',
      status: 'ACTIVE_DEAL'
    },
    {
      id: 'CUST-002',
      name: 'Công ty Cổ phần Vận tải & Xây dựng An Phát',
      type: 'COMPANY',
      taxCode: '0315892341',
      representative: 'Ông Trần Quốc Dũng (Giám đốc)',
      phone: '0918765432',
      email: 'kinhdoanh@anphatgroup.vn',
      address: 'Tòa nhà Landmark 81, P. 22, Bình Thạnh, TP.HCM',
      assignedSale: 'Trần Thị Thu',
      status: 'ACTIVE_DEAL'
    },
    {
      id: 'CUST-003',
      name: 'Phạm Minh Tuấn',
      type: 'INDIVIDUAL',
      phone: '0989345678',
      email: 'tuanpm.arch@gmail.com',
      idCard: '079091005678',
      address: '45 Đường số 10, KDC Him Lam, Tân Hưng, Quận 7, TP.HCM',
      assignedSale: 'Lê Hoàng Nam',
      status: 'PROSPECT'
    },
    {
      id: 'CUST-004',
      name: 'Võ Hoàng Yến',
      type: 'INDIVIDUAL',
      phone: '0938555999',
      email: 'hoangyen.vo@fpt.com.vn',
      idCard: '079194002345',
      address: 'Villa 18 Chateau, Phú Mỹ Hưng, Quận 7, TP.HCM',
      assignedSale: 'Nguyễn Văn Hùng',
      status: 'CLOSED_WON'
    }
  ];

  // 4. ĐƠN HÀNG (Orders)
  const ORDERS = [
    {
      id: 'ORD-2026-0312',
      orderNumber: 'PMF-DH-260312',
      customerName: 'Nguyễn Thành Long',
      customerPhone: '0903123456',
      vehicleName: 'Ford Ranger Wildtrak 2.0L 4x4 AT (Vàng Luxe)',
      vin: 'VNPMF2026WT00189',
      totalAmount: 979000000,
      depositAmount: 50000000,
      paidAmount: 50000000,
      status: 'DA_COC', // Đã cọc
      statusLabel: 'Đã nhận cọc',
      paymentMethod: 'VAY_NGAN_HANG', // Vay ngân hàng
      bankName: 'Vietcombank Nam Sài Gòn',
      saleName: 'Nguyễn Văn Hùng',
      createdAt: '2026-02-26 14:30',
      progressStep: 2 // 1: Chờ cọc, 2: Đã cọc, 3: Kế toán duyệt, 4: Vay NH, 5: Đăng ký, 6: Giao xe
    },
    {
      id: 'ORD-2026-0310',
      orderNumber: 'PMF-DH-260310',
      customerName: 'Công ty CP Vận tải An Phát',
      customerPhone: '0918765432',
      vehicleName: 'Ford Transit Trend 16 Chỗ (Bạc Nhũ)',
      vin: 'VNPMF2026TT00712',
      totalAmount: 895000000,
      depositAmount: 30000000,
      paidAmount: 0,
      status: 'CHO_COC', // Chờ cọc
      statusLabel: 'Chờ chuyển khoản cọc',
      paymentMethod: 'TIEN_MAT_UY_NHIEM_CHI',
      saleName: 'Trần Thị Thu',
      createdAt: '2026-02-27 09:15',
      progressStep: 1
    },
    {
      id: 'ORD-2026-0298',
      orderNumber: 'PMF-DH-260298',
      customerName: 'Trần Quốc Bảo',
      customerPhone: '0908889999',
      vehicleName: 'Ford Everest Titanium+ 4x4 (Đen Absolute)',
      vin: 'VNPMF2026EV00235',
      totalAmount: 1468000000,
      depositAmount: 100000000,
      paidAmount: 1468000000,
      status: 'CHO_GIAO', // Chờ giao
      statusLabel: 'Sẵn sàng giao PDI',
      paymentMethod: 'VAY_NGAN_HANG',
      bankName: 'Techcombank',
      saleName: 'Trần Thị Thu',
      createdAt: '2026-02-15 10:00',
      progressStep: 5
    },
    {
      id: 'ORD-2026-0275',
      orderNumber: 'PMF-DH-260275',
      customerName: 'Võ Hoàng Yến',
      customerPhone: '0938555999',
      vehicleName: 'Ford Territory Titanium X (Đỏ Ruby)',
      vin: 'VNPMF2026TR00552',
      totalAmount: 929000000,
      depositAmount: 50000000,
      paidAmount: 929000000,
      status: 'DA_GIAO',
      statusLabel: 'Đã hoàn tất bàn giao',
      paymentMethod: 'TIEN_MAT',
      saleName: 'Lê Hoàng Nam',
      createdAt: '2026-01-20 16:45',
      progressStep: 6
    },
    {
      id: 'ORD-2026-0315',
      orderNumber: 'PMF-DH-260315',
      customerName: 'Lê Thanh Thảo',
      customerPhone: '0944112233',
      vehicleName: 'Ford Explorer Limited (Xanh Stone Blue)',
      vin: 'VNPMF2026EX00091',
      totalAmount: 2099000000,
      depositAmount: 100000000,
      paidAmount: 100000000,
      status: 'CHO_DUYET', // Chờ duyệt ngoại lệ chiết khấu
      statusLabel: 'Chờ GĐ duyệt chiết khấu',
      paymentMethod: 'TIEN_MAT',
      saleName: 'Nguyễn Văn Hùng',
      createdAt: '2026-02-28 11:20',
      progressStep: 2
    }
  ];

  // 5. THÔNG BÁO THEO VAI TRÒ (Role-based Notifications)
  const NOTIFICATIONS = {
    sale: [
      {
        id: 'NOTI-S1',
        title: 'Xác nhận cọc thành công',
        desc: 'Kế toán đã duyệt cọc 50.000.000đ cho đơn PMF-DH-260312 (Khách: Nguyễn Thành Long). VIN VNPMF2026WT00189 đã được khóa giữ xe.',
        time: '10 phút trước',
        unread: true,
        type: 'success',
        link: '/orders'
      },
      {
        id: 'NOTI-S2',
        title: 'Cảnh báo trùng số điện thoại (LMS)',
        desc: 'Số ĐT 0903123456 vừa được nhập bởi Sale Trần Thị Thu. Hệ thống ghi nhận bạn là người đầu tiên tiếp cận deal này.',
        time: '1 giờ trước',
        unread: true,
        type: 'warning',
        link: '/customers/check-deal'
      },
      {
        id: 'NOTI-S3',
        title: 'Xe mới cập bến kho Phú Mỹ',
        desc: 'Lô xe Ranger Wildtrak 5 chiếc vừa hoàn tất kiểm tra lưu bãi, sẵn sàng gắn đơn giao ngay.',
        time: '4 giờ trước',
        unread: false,
        type: 'info',
        link: '/stock'
      }
    ],
    ketoan: [
      {
        id: 'NOTI-K1',
        title: 'Yêu cầu duyệt phiếu thu tiền cọc',
        desc: 'Sale Nguyễn Văn Hùng gửi yêu cầu duyệt cọc 50.000.000đ cho đơn hàng PMF-DH-260312. Hình chụp ủy nhiệm chi đính kèm.',
        time: '15 phút trước',
        unread: true,
        type: 'warning',
        link: '/finance/receipts'
      },
      {
        id: 'NOTI-K2',
        title: 'Thông báo giải ngân Ngân hàng',
        desc: 'Vietcombank Nam Sài Gòn đã phát hành thông báo giải ngân 750.000.000đ cho khách hàng Nguyễn Thành Long.',
        time: '2 giờ trước',
        unread: true,
        type: 'success',
        link: '/finance/loans'
      },
      {
        id: 'NOTI-K3',
        title: 'Yêu cầu xuất hóa đơn VAT',
        desc: 'Đơn PMF-DH-260298 (Everest Đen) đã hoàn tất thu 100% tiền, yêu cầu xuất HĐ VAT cho công ty.',
        time: 'Hôm qua',
        unread: false,
        type: 'info',
        link: '/finance/invoices'
      }
    ],
    quanly: [
      {
        id: 'NOTI-Q1',
        title: 'Duyệt chiết khấu vượt khung',
        desc: 'Sale Nguyễn Văn Hùng xin duyệt giảm giá thêm 20 triệu + phụ kiện Film 3M cho xe Explorer Limited (Đơn PMF-DH-260315).',
        time: '30 phút trước',
        unread: true,
        type: 'warning',
        link: '/approvals'
      },
      {
        id: 'NOTI-Q2',
        title: 'Tranh chấp Deal khách hàng',
        desc: 'Phát hiện trùng liên hệ 0918765432 giữa Sale Thu và Sale Nam đối với khách hàng An Phát Group.',
        time: '3 giờ trước',
        unread: true,
        type: 'error',
        link: '/approvals'
      },
      {
        id: 'NOTI-Q3',
        title: 'Báo cáo doanh số tuần 4',
        desc: 'Toàn đại lý Phú Mỹ Ford đạt 42 xe bàn giao, hoàn thành 105% chỉ tiêu tháng 2/2026.',
        time: 'Hôm qua',
        unread: false,
        type: 'info',
        link: '/reports/sales'
      }
    ],
    admin: [
      {
        id: 'NOTI-A1',
        title: 'Nhập kho lô VIN mới từ Ford VN',
        desc: 'Có 18 số VIN mới được đồng bộ từ Ford Việt Nam Dealer Portal cần phê duyệt lưu kho.',
        time: '1 giờ trước',
        unread: true,
        type: 'info',
        link: '/vehicles'
      },
      {
        id: 'NOTI-A2',
        title: 'Tài khoản nhân sự mới',
        desc: 'Phòng nhân sự gửi yêu cầu cấp tài khoản vai trò Sale cho nhân viên mới Trần Văn Tuấn.',
        time: '5 giờ trước',
        unread: false,
        type: 'info',
        link: '/admin/users'
      }
    ],
    dangky: [
      {
        id: 'NOTI-D1',
        title: 'Hồ sơ sẵn sàng bấm biển số',
        desc: 'Xe Everest Titanium VIN VNPMF2026EV00235 đã hoàn tất nộp trước bạ, lịch hẹn bấm biển: 14h00 chiều nay.',
        time: '45 phút trước',
        unread: true,
        type: 'warning',
        link: '/registration'
      },
      {
        id: 'NOTI-D2',
        title: 'Checklist PDI hoàn tất',
        desc: 'Tổ kỹ thuật PDI đã hoàn tất kiểm tra 50 hạng mục kỹ thuật cho xe Ranger Wildtrak VNPMF2026WT00188.',
        time: '3 giờ trước',
        unread: false,
        type: 'success',
        link: '/handover'
      }
    ]
  };

  // 6. CHỈ SỐ KPI THEO VAI TRÒ (KPI Metrics)
  const KPI_DATA = {
    sale: [
      {
        title: 'Hợp Đồng Trong Tháng',
        value: '8 Xe',
        trend: '+25%',
        trendType: 'up',
        sub: 'Vượt chỉ tiêu cá nhân',
        icon: 'car'
      },
      {
        title: 'Đơn Chờ Đóng Cọc',
        value: '3 Đơn',
        trend: '48h',
        trendType: 'neutral',
        sub: 'Hạn giữ xe sắp hết',
        icon: 'clock'
      },
      {
        title: 'Xe Có Sẵn Giao Ngay',
        value: '14 Xe',
        trend: 'OK XE',
        trendType: 'up',
        sub: 'Có thể ráp đơn giao 24h',
        icon: 'check-circle'
      },
      {
        title: 'Hoa Hồng Dự Kiến',
        value: '42.5 Tr',
        trend: '+12%',
        trendType: 'up',
        sub: 'Tạm tính tháng 2/2026',
        icon: 'dollar'
      }
    ],
    ketoan: [
      {
        title: 'Phiếu Thu Chờ Duyệt',
        value: '4 Phiếu',
        trend: 'Cần xử lý',
        trendType: 'down',
        sub: 'Tổng tiền 230.000.000đ',
        icon: 'receipt'
      },
      {
        title: 'Doanh Thu Thực Thu',
        value: '18.4 Tỷ',
        trend: '+18%',
        trendType: 'up',
        sub: 'Đã vào tài khoản đại lý',
        icon: 'dollar'
      },
      {
        title: 'Hồ Sơ Chờ Ngân Hàng',
        value: '6 Bộ',
        trend: 'Đang theo dõi',
        trendType: 'neutral',
        sub: 'Tổng bảo lãnh 5.8 Tỷ',
        icon: 'bank'
      },
      {
        title: 'Đề Nghị Xuất Hóa Đơn',
        value: '5 HĐ',
        trend: 'Đủ điều kiện',
        trendType: 'up',
        sub: 'Đã thanh toán 100%',
        icon: 'file-text'
      }
    ],
    quanly: [
      {
        title: 'Doanh Số Toàn Đại Lý',
        value: '68 Xe',
        trend: '+112%',
        trendType: 'up',
        sub: 'Đạt chỉ tiêu tháng 2/2026',
        icon: 'award'
      },
      {
        title: 'Yêu Cầu Chờ Duyệt',
        value: '3 Việc',
        trend: 'Ưu tiên cao',
        trendType: 'down',
        sub: '2 Chiết khấu, 1 Đổi VIN',
        icon: 'shield-alert'
      },
      {
        title: 'Tồn Kho Toàn Hệ Thống',
        value: '38 Xe',
        trend: 'Cân đối',
        trendType: 'neutral',
        sub: '22 Sẵn sàng, 16 Đang giữ',
        icon: 'box'
      },
      {
        title: 'Tỷ Lệ Chốt Deal LMS',
        value: '34.8%',
        trend: '+4.2%',
        trendType: 'up',
        sub: 'Chống trùng deal hiệu quả',
        icon: 'users'
      }
    ],
    admin: [
      {
        title: 'Tổng Số Xe Trong Kho',
        value: '52 Xe',
        trend: 'Đủ định mức',
        trendType: 'up',
        sub: '38 Xe kho, 14 Xe đang về',
        icon: 'car'
      },
      {
        title: 'Số VIN Khả Dụng',
        value: '22 VIN',
        trend: 'OK / OK XE',
        trendType: 'up',
        sub: 'Sẵn sàng phân bổ bán',
        icon: 'check-circle'
      },
      {
        title: 'Tài Khoản Hoạt Động',
        value: '45 Users',
        trend: '5 Vai trò',
        trendType: 'neutral',
        sub: '32 Sale, 6 Kế toán, 7 Khác',
        icon: 'users'
      },
      {
        title: 'An Ninh & Phiên Làm Việc',
        value: '100% OK',
        trend: 'An toàn',
        trendType: 'up',
        sub: '0 Cảnh báo bất thường',
        icon: 'shield'
      }
    ],
    dangky: [
      {
        title: 'Hồ Sơ Đang Đăng Ký',
        value: '7 Bộ',
        trend: 'Đúng hạn',
        trendType: 'up',
        sub: '4 Cá nhân, 3 Doanh nghiệp',
        icon: 'file-text'
      },
      {
        title: 'Lịch Bấm Biển Hôm Nay',
        value: '3 Xe',
        trend: '282 Nơ Trang Long',
        trendType: 'neutral',
        sub: '14h00 - 16h30',
        icon: 'clock'
      },
      {
        title: 'Xe Chờ PDI Bàn Giao',
        value: '4 Xe',
        trend: 'Cần kiểm tra',
        trendType: 'down',
        sub: 'Checklist 50 tiêu chuẩn',
        icon: 'wrench'
      },
      {
        title: 'Đã Bàn Giao Tuần Này',
        value: '12 Xe',
        trend: 'Biên bản 5 trang',
        trendType: 'up',
        sub: '100% khách hàng hài lòng',
        icon: 'check-circle'
      }
    ]
  };

  // 7. HÀNG CHỜ HÀNH ĐỘNG CẦN ƯU TIÊN (Priority Action Queue)
  const PRIORITY_QUEUES = {
    sale: [
      { id: 'ACT-S1', title: 'Khách hàng Nguyễn Thành Long cần bổ sung CCCD công chứng để ngân hàng giải ngân', priority: 'Cao', deadline: 'Trước 17h00 hôm nay', badge: 'Hồ sơ vay' },
      { id: 'ACT-S2', title: 'Liên hệ khách Hoàng Yến nhắc lịch bảo dưỡng 1.000km đầu tiên cho xe Territory', priority: 'Trung bình', deadline: 'Ngày mai', badge: 'Chăm sóc KH' },
      { id: 'ACT-S3', title: 'Kiểm tra tồn kho Everest màu Trắng Tuyết để báo giá cho deal công ty An Phát', priority: 'Cao', deadline: 'Trong 2 giờ tới', badge: 'Báo giá' }
    ],
    ketoan: [
      { id: 'ACT-K1', title: 'Duyệt phiếu thu cọc 50tr cho đơn PMF-DH-260312 để Sale hoàn tất khóa VIN xe', priority: 'Khẩn cấp', deadline: 'Ngay bây giờ', badge: 'Thu tiền' },
      { id: 'ACT-K2', title: 'Đối soát sao kê ngân hàng VCB Nam Sài Gòn cuối ngày với 3 khoản tiền cọc mới', priority: 'Cao', deadline: 'Trước 17h30', badge: 'Đối soát' },
      { id: 'ACT-K3', title: 'Xuất hóa đơn điện tử cho xe Transit công ty An Phát sau khi kiểm tra đủ 100% tiền', priority: 'Trung bình', deadline: 'Sáng mai', badge: 'Hóa đơn' }
    ],
    quanly: [
      { id: 'ACT-Q1', title: 'Phê duyệt đề xuất giảm giá thêm 20tr xe Explorer cho khách VIP Võ Hoàng Yến', priority: 'Khẩn cấp', deadline: 'Cần quyết gấp', badge: 'Chiết khấu' },
      { id: 'ACT-Q2', title: 'Họp giải quyết tranh chấp thông tin khách hàng số 0918765432 giữa Sale Thu và Sale Nam', priority: 'Cao', deadline: '15h00 hôm nay', badge: 'Chống trùng deal' },
      { id: 'ACT-Q3', title: 'Ký duyệt Dealer Payment Form đặt hàng 12 xe đợt tháng 3/2026 gửi Ford Việt Nam', priority: 'Cao', deadline: 'Hôm nay', badge: 'Đặt xe Ford' }
    ],
    admin: [
      { id: 'ACT-A1', title: 'Phê duyệt gán mã kho cho 18 số VIN mới nhập từ cảng về bãi xe Phú Mỹ', priority: 'Cao', deadline: 'Trong ngày', badge: 'Kho VIN' },
      { id: 'ACT-A2', title: 'Kiểm tra phân quyền tài khoản Kế toán trưởng mới theo công văn nhân sự', priority: 'Trung bình', deadline: 'Trước 18h00', badge: 'Phân quyền' }
    ],
    dangky: [
      { id: 'ACT-D1', title: 'Có mặt tại Đội Đăng ký xe 282 Nơ Trang Long hỗ trợ bấm biển cho khách Trần Quốc Bảo', priority: 'Khẩn cấp', deadline: '14h00 chiều nay', badge: 'Bấm biển' },
      { id: 'ACT-D2', title: 'Nghiệm thu checklist PDI xe Ranger Wildtrak trước giờ khách tới nhận xe', priority: 'Cao', deadline: '16h00 hôm nay', badge: 'Kiểm tra PDI' }
    ]
  };

  // 8. HOẠT ĐỘNG GẦN NHẤT (Recent Activities)
  const RECENT_ACTIVITIES = {
    sale: [
      { id: 'REC-1', time: '14:30', user: 'Nguyễn Văn Hùng', action: 'Tạo đơn hàng mới', target: 'PMF-DH-260312 (Ranger Wildtrak)', status: 'Chờ cọc', statusClass: 'badge-cho-coc' },
      { id: 'REC-2', time: '11:15', user: 'Trần Thị Thu', action: 'Check trùng Deal', target: 'SĐT 0918765432 (Hợp lệ)', status: 'Hợp lệ', statusClass: 'badge-ok' },
      { id: 'REC-3', time: '09:40', user: 'Lê Hoàng Nam', action: 'Cập nhật tiến độ', target: 'Đơn PMF-DH-260275 đã nhận biển số', status: 'Đã bấm biển', statusClass: 'badge-ok-xe' }
    ],
    ketoan: [
      { id: 'REC-K1', time: '15:10', user: 'Kế toán Thu Quỹ', action: 'Duyệt phiếu thu', target: 'PT-260312 - 50.000.000đ (Nguyễn Thành Long)', status: 'Đã thu', statusClass: 'badge-da-coc' },
      { id: 'REC-K2', time: '13:45', user: 'Kế toán Ngân hàng', action: 'Cập nhật bảo lãnh', target: 'Techcombank giải ngân 1.1 Tỷ (Đơn 260298)', status: 'Đã giải ngân', statusClass: 'badge-ok' },
      { id: 'REC-K3', time: '10:20', user: 'Kế toán Hóa đơn', action: 'Phát hành HĐ VAT', target: 'HĐ-002981 cho Công ty TNHH Minh Khang', status: 'Đã xuất HĐ', statusClass: 'badge-ok-xe' }
    ],
    quanly: [
      { id: 'REC-Q1', time: '14:50', user: 'Giám Đốc Bán Hàng', action: 'Duyệt chiết khấu', target: 'Giảm 15tr phụ kiện xe Territory Titanium X', status: 'Đã duyệt', statusClass: 'badge-ok' },
      { id: 'REC-Q2', time: '11:30', user: 'Trưởng Phòng Kinh Doanh', action: 'Phân xử Deal trùng', target: 'Giao quyền chăm sóc khách 0903123456 cho Sale 01', status: 'Đã xử lý', statusClass: 'badge-ok-xe' }
    ],
    admin: [
      { id: 'REC-A1', time: '16:00', user: 'Quản Trị Viên', action: 'Đồng bộ kho xe', target: 'Cập nhật danh sách 52 xe từ hệ thống Ford VN', status: 'Thành công', statusClass: 'badge-ok' },
      { id: 'REC-A2', time: '08:30', user: 'Quản Trị Viên', action: 'Khóa tài khoản', target: 'user_locked (Thu hồi phiên bảo mật)', status: 'Đã khóa', statusClass: 'badge-huy' }
    ],
    dangky: [
      { id: 'REC-D1', time: '15:20', user: 'Nhân viên Đăng ký', action: 'Cập nhật biển số', target: 'Xe Everest Titanium - Biển số 51K-988.22', status: 'Có biển số', statusClass: 'badge-ok' },
      { id: 'REC-D2', time: '10:15', user: 'Kỹ thuật viên PDI', action: 'Ký biên bản PDI', target: 'Xe Ranger Wildtrak đạt chuẩn 50/50 hạng mục', status: 'OK XE', statusClass: 'badge-ok-xe' }
    ]
  };

  // 8.1. HÀNG CHỜ KẾ TOÁN THU TIỀN & CỌC (Receipts)
  const RECEIPTS = [
    {
      id: 'RC-2026-001',
      txCode: 'GD-260312-01',
      orderId: 'ORD-2026-0312',
      orderNumber: 'PMF-DH-260312',
      customerName: 'Nguyễn Thành Long',
      phone: '0903123456',
      vehicle: 'Ford Ranger Wildtrak 2.0L 4x4 AT',
      amount: 50000000,
      type: 'COC',
      typeLabel: 'Đặt cọc giữ xe',
      method: 'CHUYEN_KHOAN',
      methodLabel: 'Chuyển khoản VCB',
      bank: 'Vietcombank Nam Sài Gòn',
      account: '0071001234567 - PMF',
      saleName: 'Nguyễn Văn Hùng',
      requestTime: '2026-02-28 14:15',
      status: 'CHO_DUYET',
      statusLabel: 'Chờ xác nhận',
      receiptNo: null
    },
    {
      id: 'RC-2026-002',
      txCode: 'GD-260298-02',
      orderId: 'ORD-2026-0298',
      orderNumber: 'PMF-DH-260298',
      customerName: 'Trần Quốc Bảo',
      phone: '0908889999',
      vehicle: 'Ford Everest Titanium+ 4x4 (Đen)',
      amount: 1368000000,
      type: 'THANH_TOAN_100',
      typeLabel: 'Thanh toán đợt cuối',
      method: 'CHUYEN_KHOAN',
      methodLabel: 'Chuyển khoản TCB',
      bank: 'Techcombank CN Gia Định',
      account: '19030099887766 - PMF',
      saleName: 'Trần Thị Thu',
      requestTime: '2026-02-28 10:30',
      status: 'DA_THU',
      statusLabel: 'Đã xác nhận thực thu',
      receiptNo: 'PT-2026-00452',
      confirmedAt: '2026-02-28 11:05',
      accountant: 'Lê Thùy Trang'
    },
    {
      id: 'RC-2026-003',
      txCode: 'GD-260310-01',
      orderId: 'ORD-2026-0310',
      orderNumber: 'PMF-DH-260310',
      customerName: 'Công ty CP Vận tải An Phát',
      phone: '0918765432',
      vehicle: 'Ford Transit Trend 16 Chỗ',
      amount: 30000000,
      type: 'COC',
      typeLabel: 'Đặt cọc giữ xe',
      method: 'UY_NHIEM_CHI',
      methodLabel: 'Ủy nhiệm chi ngân hàng',
      bank: 'MB Bank CN TP.HCM',
      account: '0071001234567 - PMF',
      saleName: 'Trần Thị Thu',
      requestTime: '2026-02-27 15:45',
      status: 'CHO_DUYET',
      statusLabel: 'Chờ xác nhận',
      receiptNo: null
    },
    {
      id: 'RC-2026-004',
      txCode: 'GD-260315-01',
      orderId: 'ORD-2026-0315',
      orderNumber: 'PMF-DH-260315',
      customerName: 'Lê Thanh Thảo',
      phone: '0944112233',
      vehicle: 'Ford Explorer Limited (Xanh)',
      amount: 100000000,
      type: 'COC',
      typeLabel: 'Đặt cọc đợt 1',
      method: 'TIEN_MAT',
      methodLabel: 'Tiền mặt tại quỹ',
      bank: 'Quỹ tiền mặt Showroom',
      account: 'Thủ quỹ tiếp nhận',
      saleName: 'Nguyễn Văn Hùng',
      requestTime: '2026-02-28 11:20',
      status: 'CHO_DUYET',
      statusLabel: 'Chờ xác nhận',
      receiptNo: null
    },
    {
      id: 'RC-2026-005',
      txCode: 'GD-260275-03',
      orderId: 'ORD-2026-0275',
      orderNumber: 'PMF-DH-260275',
      customerName: 'Võ Hoàng Yến',
      phone: '0938555999',
      vehicle: 'Ford Territory Titanium X',
      amount: 879000000,
      type: 'THANH_TOAN_100',
      typeLabel: 'Thanh toán 100%',
      method: 'CHUYEN_KHOAN',
      methodLabel: 'Chuyển khoản VCB',
      bank: 'Vietcombank Nam Sài Gòn',
      account: '0071001234567 - PMF',
      saleName: 'Lê Hoàng Nam',
      requestTime: '2026-02-25 09:00',
      status: 'DA_THU',
      statusLabel: 'Đã xác nhận thực thu',
      receiptNo: 'PT-2026-00441',
      confirmedAt: '2026-02-25 09:35',
      accountant: 'Lê Thùy Trang'
    }
  ];

  // 8.2. HỒ SƠ VAY & THEO DÕI GIẢI NGÂN (Loans)
  const LOANS = [
    {
      id: 'LN-2026-001',
      orderId: 'ORD-2026-0312',
      orderNumber: 'PMF-DH-260312',
      customerName: 'Nguyễn Thành Long',
      phone: '0903123456',
      vehicle: 'Ford Ranger Wildtrak 2.0L 4x4',
      carPrice: 979000000,
      loanAmount: 750000000,
      loanRatio: '76.6%',
      bankName: 'Vietcombank Nam Sài Gòn',
      creditOfficer: 'Trương Minh Tuấn (0988.112.233)',
      status: 'DA_CO_TBCT',
      statusLabel: 'Đã có thông báo cho vay',
      tbctNo: 'TBCT/26/VCB-NSG/089',
      tbctDate: '2026-02-27',
      disbursementDeadline: '2026-03-05',
      disbursedAmount: 0,
      disbursedAt: null,
      saleName: 'Nguyễn Văn Hùng'
    },
    {
      id: 'LN-2026-002',
      orderId: 'ORD-2026-0298',
      orderNumber: 'PMF-DH-260298',
      customerName: 'Trần Quốc Bảo',
      phone: '0908889999',
      vehicle: 'Ford Everest Titanium+ 4x4',
      carPrice: 1468000000,
      loanAmount: 1100000000,
      loanRatio: '74.9%',
      bankName: 'Techcombank CN Gia Định',
      creditOfficer: 'Phạm Hoàng Yến (0912.445.566)',
      status: 'DA_GIAI_NGAN',
      statusLabel: 'Đã giải ngân về đại lý',
      tbctNo: 'BLTT-TCB-2026-0211',
      tbctDate: '2026-02-20',
      disbursedAmount: 1100000000,
      disbursedAt: '2026-02-26 13:45',
      disbursementTx: 'TCB-TX-9908821',
      saleName: 'Trần Thị Thu'
    },
    {
      id: 'LN-2026-003',
      orderId: 'ORD-2026-0310',
      orderNumber: 'PMF-DH-260310',
      customerName: 'Công ty CP Vận tải An Phát',
      phone: '0918765432',
      vehicle: 'Ford Transit Trend 16 Chỗ',
      carPrice: 895000000,
      loanAmount: 600000000,
      loanRatio: '67.0%',
      bankName: 'MB Bank CN TP.HCM',
      creditOfficer: 'Lê Hoàng Hải (0909.778.899)',
      status: 'CHO_THAM_DINH',
      statusLabel: 'Chờ thông báo cho vay',
      tbctNo: null,
      tbctDate: null,
      disbursedAmount: 0,
      disbursedAt: null,
      saleName: 'Trần Thị Thu'
    },
    {
      id: 'LN-2026-004',
      orderId: 'ORD-2026-0305',
      orderNumber: 'PMF-DH-260305',
      customerName: 'Hoàng Minh Quân',
      phone: '0937123789',
      vehicle: 'Ford Territory Titanium X',
      carPrice: 929000000,
      loanAmount: 700000000,
      loanRatio: '75.3%',
      bankName: 'VIB CN Tân Phú',
      creditOfficer: 'Đỗ Thị Kim Oanh (0933.221.144)',
      status: 'DA_CO_TBCT',
      statusLabel: 'Đã có thông báo cho vay',
      tbctNo: 'VIB-TP-2026/0432',
      tbctDate: '2026-02-26',
      disbursedAmount: 0,
      disbursedAt: null,
      saleName: 'Lê Hoàng Nam'
    }
  ];

  // 8.3. ĐỀ NGHỊ XUẤT HÓA ĐƠN VAT (Invoices)
  const INVOICES = [
    {
      id: 'INV-REQ-001',
      orderId: 'ORD-2026-0298',
      orderNumber: 'PMF-DH-260298',
      customerType: 'COMPANY',
      buyerName: 'Công ty TNHH Thương mại Dịch vụ Nam Sài Gòn',
      taxCode: '0315897234',
      address: 'Số 45 Đường số 7, KDC Him Lam, Phường Tân Hưng, Quận 7, TP.HCM',
      vin: 'VNPMF2026EV00235',
      engineNo: 'EN-EV26-4432',
      vehicleName: 'Ford Everest Titanium+ 2.0L Bi-Turbo 4x4 AT',
      netAmount: 1334545455,
      vatAmount: 133454545,
      totalAmount: 1468000000,
      paidRatio: '100% (Thu đủ)',
      invoiceNo: null,
      invoiceDate: null,
      status: 'CHO_XUAT',
      statusLabel: 'Chờ xuất hóa đơn'
    },
    {
      id: 'INV-REQ-002',
      orderId: 'ORD-2026-0275',
      orderNumber: 'PMF-DH-260275',
      customerType: 'INDIVIDUAL',
      buyerName: 'Võ Hoàng Yến',
      taxCode: '079194002345 (CCCD)',
      address: 'Villa 18 Chateau, Phú Mỹ Hưng, Quận 7, TP.HCM',
      vin: 'VNPMF2026TR00552',
      engineNo: 'EN-TR26-1103',
      vehicleName: 'Ford Territory Titanium X 1.5L EcoBoost',
      netAmount: 844545455,
      vatAmount: 84454545,
      totalAmount: 929000000,
      paidRatio: '100% (Thu đủ)',
      invoiceNo: 'C26MPF-0002981',
      invoiceDate: '2026-02-26',
      status: 'DA_XUAT',
      statusLabel: 'Đã xuất hóa đơn'
    },
    {
      id: 'INV-REQ-003',
      orderId: 'ORD-2026-0290',
      orderNumber: 'PMF-DH-260290',
      customerType: 'COMPANY',
      buyerName: 'Công ty Cổ phần Vận tải & Logistics Miền Nam',
      taxCode: '0309988776',
      address: 'Kho B5 Cảng Tân Thuận, Phường Tân Thuận Đông, Quận 7, TP.HCM',
      vin: 'VNPMF2026TT00699',
      engineNo: 'EN-TT26-8801',
      vehicleName: 'Ford Transit Trend 16 Chỗ 2.3L TDCi',
      netAmount: 813636364,
      vatAmount: 81363636,
      totalAmount: 895000000,
      paidRatio: '100% (Thu đủ)',
      invoiceNo: null,
      invoiceDate: null,
      status: 'CHO_XUAT',
      statusLabel: 'Chờ xuất hóa đơn'
    }
  ];

  // 8.4. TIẾN ĐỘ ĐĂNG KÝ BIỂN SỐ (Registrations)
  const REGISTRATIONS = [
    {
      id: 'REG-001',
      orderNumber: 'PMF-DH-260298',
      customerName: 'Trần Quốc Bảo',
      phone: '0908889999',
      customerType: 'INDIVIDUAL',
      vehicle: 'Ford Everest Titanium+ 4x4 (Đen)',
      vin: 'VNPMF2026EV00235',
      step: 2,
      stepLabel: 'Chờ bấm biển số',
      taxReceipt: 'ETAX-HCM-26-004491',
      plate: null,
      appointmentDate: '2026-02-28 14:00',
      location: 'Đội ĐK Xe 282 Nơ Trang Long, Bình Thạnh',
      assignedStaff: 'Đặng Hữu Phúc',
      status: 'DANG_XU_LY'
    },
    {
      id: 'REG-002',
      orderNumber: 'PMF-DH-260275',
      customerName: 'Võ Hoàng Yến',
      phone: '0938555999',
      customerType: 'INDIVIDUAL',
      vehicle: 'Ford Territory Titanium X (Đỏ)',
      vin: 'VNPMF2026TR00552',
      step: 4,
      stepLabel: 'Đã có giấy hẹn & Đăng kiểm',
      plate: '51K-988.22',
      appointmentDate: '2026-02-26',
      location: 'Điểm ĐK 1366 Huỳnh Tấn Phát, Q7',
      assignedStaff: 'Đặng Hữu Phúc',
      status: 'HOAN_TAT'
    },
    {
      id: 'REG-003',
      orderNumber: 'PMF-DH-260310',
      customerName: 'Công ty CP Vận tải An Phát',
      phone: '0918765432',
      customerType: 'COMPANY',
      vehicle: 'Ford Transit Trend 16 Chỗ (Bạc)',
      vin: 'VNPMF2026TT00712',
      step: 1,
      stepLabel: 'Chờ nộp thuế trước bạ',
      plate: null,
      appointmentDate: '2026-03-02',
      location: 'Đội ĐK Xe Rạch Chiếc, TP.Thủ Đức',
      assignedStaff: 'Lê Kim Loan',
      status: 'DANG_XU_LY'
    },
    {
      id: 'REG-004',
      orderNumber: 'PMF-DH-260312',
      customerName: 'Nguyễn Thành Long',
      phone: '0903123456',
      customerType: 'INDIVIDUAL',
      vehicle: 'Ford Ranger Wildtrak 2.0L (Vàng)',
      vin: 'VNPMF2026WT00189',
      step: 1,
      stepLabel: 'Chờ nộp thuế trước bạ',
      plate: null,
      appointmentDate: '2026-03-03',
      location: 'Điểm ĐK 1366 Huỳnh Tấn Phát, Q7',
      assignedStaff: 'Đặng Hữu Phúc',
      status: 'CHO_HAP_DON'
    },
    {
      id: 'REG-005',
      orderNumber: 'PMF-DH-260301',
      customerName: 'Phạm Đình Trọng',
      phone: '0912334455',
      customerType: 'INDIVIDUAL',
      vehicle: 'Ford Explorer Limited (Trắng)',
      vin: 'VNPMF2026EX00088',
      step: 3,
      stepLabel: 'Đã có biển số',
      plate: '51L-123.89',
      appointmentDate: '2026-02-28',
      location: 'Đội ĐK Xe 282 Nơ Trang Long',
      assignedStaff: 'Lê Kim Loan',
      status: 'DANG_XU_LY'
    }
  ];

  // 8.5. HÀNG CHỜ KIỂM TRA PDI & BÀN GIAO XE (Handovers)
  const HANDOVERS = [
    {
      id: 'HO-001',
      orderNumber: 'PMF-DH-260298',
      customerName: 'Trần Quốc Bảo',
      phone: '0908889999',
      vehicle: 'Ford Everest Titanium+ 4x4 (Đen)',
      vin: 'VNPMF2026EV00235',
      scheduledAt: '2026-03-02 10:00',
      saleName: 'Trần Thị Thu',
      pdiStatus: 'DAT_CHUAN',
      pdiScore: '50/50 Hạng mục',
      financeCondition: '100%_DA_THU',
      cleanStatus: 'DA_VE_SINH_GAN_NO',
      status: 'SAN_SANG_GIAO',
      statusLabel: 'Sẵn sàng bàn giao'
    },
    {
      id: 'HO-002',
      orderNumber: 'PMF-DH-260312',
      customerName: 'Nguyễn Thành Long',
      phone: '0903123456',
      vehicle: 'Ford Ranger Wildtrak 4x4 (Vàng)',
      vin: 'VNPMF2026WT00189',
      scheduledAt: '2026-03-05 15:30',
      saleName: 'Nguyễn Văn Hùng',
      pdiStatus: 'DANG_KIEM_TRA',
      pdiScore: '38/50 Hạng mục',
      financeCondition: 'CHO_NGAN_HANG_GIAI_NGAN',
      cleanStatus: 'CHUA_VE_SINH',
      status: 'CHO_PDI',
      statusLabel: 'Chờ hoàn tất PDI'
    },
    {
      id: 'HO-003',
      orderNumber: 'PMF-DH-260275',
      customerName: 'Võ Hoàng Yến',
      phone: '0938555999',
      vehicle: 'Ford Territory Titanium X (Đỏ)',
      vin: 'VNPMF2026TR00552',
      scheduledAt: '2026-02-26 14:00',
      saleName: 'Lê Hoàng Nam',
      pdiStatus: 'DAT_CHUAN',
      pdiScore: '50/50 Hạng mục',
      financeCondition: '100%_DA_THU',
      cleanStatus: 'HOAN_TAT',
      status: 'DA_GIAO_XE',
      statusLabel: 'Đã hoàn tất giao xe',
      deliveredAt: '2026-02-26 14:45',
      csatRating: 5
    },
    {
      id: 'HO-004',
      orderNumber: 'PMF-DH-260301',
      customerName: 'Phạm Đình Trọng',
      phone: '0912334455',
      vehicle: 'Ford Explorer Limited (Trắng)',
      vin: 'VNPMF2026EX00088',
      scheduledAt: '2026-03-03 09:30',
      saleName: 'Nguyễn Văn Hùng',
      pdiStatus: 'DAT_CHUAN',
      pdiScore: '50/50 Hạng mục',
      financeCondition: '100%_DA_THU',
      cleanStatus: 'DANG_PHU_CERAMIC',
      status: 'SAN_SANG_GIAO',
      statusLabel: 'Sẵn sàng bàn giao'
    }
  ];

  // 8.6. DUYỆT NGOẠI LỆ CHO QUẢN LÝ (Approvals)
  const APPROVALS = [
    {
      id: 'APP-2026-01',
      type: 'TRUNG_DEAL_LMS',
      typeLabel: 'Tranh chấp Deal LMS',
      priority: 'Khẩn cấp',
      title: 'Trùng số ĐT 0918765432 (Khách An Phát)',
      description: 'Sale Trần Thị Thu nhập lead lúc 09:15 ngày 27/02, Sale Lê Hoàng Nam nhập lead lúc 10:20 ngày 27/02. Hai bên đề nghị phân định quyền tiếp cận.',
      requester: 'Trần Thị Thu & Lê Hoàng Nam',
      createdAt: '2026-02-27 10:30',
      status: 'CHO_DUYET',
      statusLabel: 'Chờ quản lý phân xử'
    },
    {
      id: 'APP-2026-02',
      type: 'GIU_VIN_NGOAI_LE',
      typeLabel: 'Giữ VIN chưa đủ cọc',
      priority: 'Cao',
      title: 'Gia hạn giữ VIN VNPMF2026WT00189 thêm 48h',
      description: 'Khách hàng Nguyễn Thành Long mới chuyển cọc 20tr (quy định 50tr), đang chờ bán đất để nộp nốt 30tr cọc. Sale xin bảo lãnh giữ xe.',
      requester: 'Nguyễn Văn Hùng',
      createdAt: '2026-02-28 08:45',
      status: 'CHO_DUYET',
      statusLabel: 'Chờ GĐ phê duyệt'
    },
    {
      id: 'APP-2026-03',
      type: 'CHIET_KHAU_DAC_BIET',
      typeLabel: 'Chiết khấu vượt khung',
      priority: 'Cao',
      title: 'Giảm thêm 20 triệu + Phim 3M Crystalline xe Explorer',
      description: 'Khách hàng VIP Võ Hoàng Yến mua chiếc thứ 2 trong năm, đề nghị giảm thêm 20.000.000đ tiền mặt và tặng gói phim 3M trị giá 16.000.000đ.',
      requester: 'Nguyễn Văn Hùng',
      createdAt: '2026-02-28 11:30',
      status: 'CHO_DUYET',
      statusLabel: 'Chờ GĐ phê duyệt'
    },
    {
      id: 'APP-2026-04',
      type: 'HUY_DON_HOAN_COC',
      typeLabel: 'Hủy đơn & Hoàn cọc',
      priority: 'Trung bình',
      title: 'Hủy cọc 30 triệu đơn PMF-DH-260199 do trượt visa',
      description: 'Khách hàng định cư nước ngoài không thể nhận xe, đề nghị hoàn 100% tiền cọc 30.000.000đ đã nộp ngày 15/01/2026.',
      requester: 'Lê Hoàng Nam',
      createdAt: '2026-02-26 16:00',
      status: 'DA_DUYET',
      statusLabel: 'Đã phê duyệt hoàn cọc',
      approvedBy: 'Giám Đốc Bán Hàng',
      approvedAt: '2026-02-27 09:15'
    }
  ];

  // 8.7. BÁO CÁO DOANH SỐ & HOA HỒNG (Sales Reports)
  const SALES_REPORTS = {
    summary: {
      totalRevenue: 68500000000,
      totalVehicles: 68,
      closeRate: '34.8%',
      totalCommission: 286500000
    },
    byModel: [
      { model: 'Ford Ranger Wildtrak / Raptor', count: 28, percent: 41, revenue: 27412000000 },
      { model: 'Ford Everest Titanium+ 4x4', count: 22, percent: 32, revenue: 32296000000 },
      { model: 'Ford Territory Titanium X', count: 12, percent: 18, revenue: 11148000000 },
      { model: 'Ford Explorer Limited', count: 4, percent: 6, revenue: 8396000000 },
      { model: 'Ford Transit Trend 16 Chỗ', count: 2, percent: 3, revenue: 1790000000 }
    ],
    leaderboard: [
      { rank: 1, badge: '🥇 Top 1', name: 'Nguyễn Văn Hùng', code: 'NV-SALE-01', signed: 18, delivered: 15, revenue: 17800000000, commission: 82500000, kpiPercent: 125 },
      { rank: 2, badge: '🥈 Top 2', name: 'Trần Thị Thu', code: 'NV-SALE-02', signed: 15, delivered: 12, revenue: 14500000000, commission: 66000000, kpiPercent: 110 },
      { rank: 3, badge: '🥉 Top 3', name: 'Lê Hoàng Nam', code: 'NV-SALE-03', signed: 12, delivered: 11, revenue: 11200000000, commission: 52000000, kpiPercent: 102 },
      { rank: 4, badge: 'Top 4', name: 'Phạm Thùy Linh', code: 'NV-SALE-04', signed: 9, delivered: 8, revenue: 8900000000, commission: 38500000, kpiPercent: 92 },
      { rank: 5, badge: 'Top 5', name: 'Đặng Quốc Tuấn', code: 'NV-SALE-05', signed: 7, delivered: 6, revenue: 6400000000, commission: 28000000, kpiPercent: 85 }
    ]
  };

  // 8.8. QUẢN TRỊ TÀI KHOẢN NGƯỜI DÙNG (Users)
  const USERS = [
    { id: 'USR-001', username: 'admin', fullName: 'Trần Quản Trị', email: 'admin@phumyford.com.vn', phone: '0901234567', role: 'admin', roleLabel: 'Quản Trị Viên', status: 'ACTIVE', lastLogin: '2026-02-28 15:30', mustChangePassword: false },
    { id: 'USR-002', username: 'quanly', fullName: 'Nguyễn Văn Giám Đốc', email: 'giamdoc@phumyford.com.vn', phone: '0902345678', role: 'quanly', roleLabel: 'Giám Đốc Bán Hàng', status: 'ACTIVE', lastLogin: '2026-02-28 14:45', mustChangePassword: false },
    { id: 'USR-003', username: 'sale', fullName: 'Nguyễn Văn Hùng', email: 'hung.nv@phumyford.com.vn', phone: '0903456789', role: 'sale', roleLabel: 'Tư Vấn Bán Hàng', status: 'ACTIVE', lastLogin: '2026-02-28 15:10', mustChangePassword: false },
    { id: 'USR-004', username: 'ketoan', fullName: 'Lê Thùy Trang', email: 'trang.lt@phumyford.com.vn', phone: '0904567890', role: 'ketoan', roleLabel: 'Kế Toán Trưởng', status: 'ACTIVE', lastLogin: '2026-02-28 15:20', mustChangePassword: false },
    { id: 'USR-005', username: 'dangky', fullName: 'Đặng Hữu Phúc', email: 'phuc.dh@phumyford.com.vn', phone: '0905678901', role: 'dangky', roleLabel: 'Chuyên Viên Đăng Ký & PDI', status: 'ACTIVE', lastLogin: '2026-02-28 13:50', mustChangePassword: false },
    { id: 'USR-006', username: 'sale_thu', fullName: 'Trần Thị Thu', email: 'thu.tt@phumyford.com.vn', phone: '0906789012', role: 'sale', roleLabel: 'Tư Vấn Bán Hàng', status: 'ACTIVE', lastLogin: '2026-02-28 11:15', mustChangePassword: false },
    { id: 'USR-007', username: 'sale_nam', fullName: 'Lê Hoàng Nam', email: 'nam.lh@phumyford.com.vn', phone: '0907890123', role: 'sale', roleLabel: 'Tư Vấn Bán Hàng', status: 'ACTIVE', lastLogin: '2026-02-28 10:20', mustChangePassword: false },
    { id: 'USR-008', username: 'ketoan_quy', fullName: 'Nguyễn Mai Anh', email: 'maianh.nm@phumyford.com.vn', phone: '0908901234', role: 'ketoan', roleLabel: 'Kế Toán Thu Quỹ', status: 'ACTIVE', lastLogin: '2026-02-28 09:30', mustChangePassword: false },
    { id: 'USR-009', username: 'user_locked', fullName: 'Hoàng Văn Khóa', email: 'khoa.hv@phumyford.com.vn', phone: '0909012345', role: 'sale', roleLabel: 'Tư Vấn Bán Hàng', status: 'LOCKED', lastLogin: '2026-01-15 17:00', mustChangePassword: true },
    { id: 'USR-010', username: 'dangky_loan', fullName: 'Lê Kim Loan', email: 'loan.lk@phumyford.com.vn', phone: '0910123456', role: 'dangky', roleLabel: 'Chuyên Viên Đăng Ký', status: 'ACTIVE', lastLogin: '2026-02-28 08:30', mustChangePassword: false }
  ];

  // 9. API ADAPTER OBJECT
  const MockDataAdapter = {
    // Models & Catalog
    getModels: function () {
      return JSON.parse(JSON.stringify(VEHICLE_MODELS));
    },

    // Kho xe & VIN
    getVehicles: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(VEHICLES));
      if (filters.status) {
        list = list.filter(v => v.status === filters.status);
      }
      if (filters.modelId) {
        list = list.filter(v => v.modelId === filters.modelId);
      }
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(v => v.vin.toLowerCase().includes(q) || v.modelName.toLowerCase().includes(q) || v.color.toLowerCase().includes(q));
      }
      return list;
    },

    // Tồn kho tổng hợp (Stock summary)
    getStockSummary: function () {
      const summary = {
        total: VEHICLES.length,
        ready: VEHICLES.filter(v => v.status === 'OK' || v.status === 'OK_XE').length,
        reserved: VEHICLES.filter(v => v.status === 'DANG_GIU' || v.status === 'CHO_GIAO').length,
        delivered: VEHICLES.filter(v => v.status === 'DA_GIAO').length,
        byModel: {}
      };

      VEHICLE_MODELS.forEach(m => {
        const inStock = VEHICLES.filter(v => v.modelId === m.id && (v.status === 'OK' || v.status === 'OK_XE')).length;
        summary.byModel[m.id] = {
          name: m.name,
          category: m.category,
          price: m.listPrice,
          availableCount: inStock
        };
      });

      return summary;
    },

    // Khách hàng
    getCustomers: function (query = '') {
      let list = JSON.parse(JSON.stringify(CUSTOMERS));
      if (query) {
        const q = query.toLowerCase();
        list = list.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q) || (c.email && c.email.toLowerCase().includes(q)));
      }
      return list;
    },

    // Kiểm tra chống trùng deal
    checkDealConflict: function (phone, customerName = '') {
      const existing = CUSTOMERS.find(c => c.phone === phone);
      if (existing) {
        return {
          conflict: true,
          status: 'CONFLICT_DETECTED',
          message: `Số điện thoại ${phone} đã được phụ trách bởi ${existing.assignedSale}.`,
          customer: existing
        };
      }
      return {
        conflict: false,
        status: 'CLEAR',
        message: `Số điện thoại ${phone} chưa tồn tại trên hệ thống. Deal hợp lệ để tiếp cận.`,
        customer: null
      };
    },

    // Đơn hàng
    getOrders: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(ORDERS));
      if (filters.status) {
        list = list.filter(o => o.status === filters.status);
      }
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(o => o.orderNumber.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q) || o.customerPhone.includes(q));
      }
      return list;
    },

    // Thông báo theo vai trò
    getNotifications: function (role = 'sale') {
      const normalizedRole = (role || 'sale').toLowerCase();
      return JSON.parse(JSON.stringify(NOTIFICATIONS[normalizedRole] || NOTIFICATIONS.sale));
    },

    getUnreadNotificationCount: function (role = 'sale') {
      const notis = this.getNotifications(role);
      return notis.filter(n => n.unread).length;
    },

    // Đánh dấu đã đọc
    markAllNotificationsRead: function (role = 'sale') {
      const normalizedRole = (role || 'sale').toLowerCase();
      if (NOTIFICATIONS[normalizedRole]) {
        NOTIFICATIONS[normalizedRole].forEach(n => { n.unread = false; });
      }
      return true;
    },

    // Chỉ số KPI theo vai trò
    getKpiStats: function (role = 'sale') {
      const normalizedRole = (role || 'sale').toLowerCase();
      return JSON.parse(JSON.stringify(KPI_DATA[normalizedRole] || KPI_DATA.sale));
    },

    // Hàng chờ hành động theo vai trò
    getPriorityQueue: function (role = 'sale') {
      const normalizedRole = (role || 'sale').toLowerCase();
      return JSON.parse(JSON.stringify(PRIORITY_QUEUES[normalizedRole] || PRIORITY_QUEUES.sale));
    },

    // Hoạt động gần nhất
    getRecentActivities: function (role = 'sale') {
      const normalizedRole = (role || 'sale').toLowerCase();
      return JSON.parse(JSON.stringify(RECENT_ACTIVITIES[normalizedRole] || RECENT_ACTIVITIES.sale));
    },

    // Định dạng tiền tệ VNĐ
    formatCurrency: function (num) {
      if (typeof num !== 'number') return num;
      return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(num);
    },

    // Định dạng số rút gọn (ví dụ: 1.45 Tỷ, 979 Tr)
    formatCurrencyShort: function (num) {
      if (!num || isNaN(num)) return '0đ';
      if (num >= 1000000000) {
        return (num / 1000000000).toFixed(2).replace(/\.00$/, '') + ' Tỷ';
      }
      if (num >= 1000000) {
        return (num / 1000000).toFixed(0) + ' Triệu';
      }
      return this.formatCurrency(num);
    },

    // 10. PHÂN HỆ KẾ TOÁN (Receipts, Loans, Invoices)
    getReceipts: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(RECEIPTS));
      if (filters.status) list = list.filter(r => r.status === filters.status);
      if (filters.type) list = list.filter(r => r.type === filters.type);
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(r => r.txCode.toLowerCase().includes(q) || r.orderNumber.toLowerCase().includes(q) || r.customerName.toLowerCase().includes(q) || r.phone.includes(q));
      }
      return list;
    },

    getLoans: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(LOANS));
      if (filters.status) list = list.filter(l => l.status === filters.status);
      if (filters.bank) list = list.filter(l => l.bankName.toLowerCase().includes(filters.bank.toLowerCase()));
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(l => l.customerName.toLowerCase().includes(q) || l.phone.includes(q) || l.orderNumber.toLowerCase().includes(q) || l.bankName.toLowerCase().includes(q));
      }
      return list;
    },

    getInvoices: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(INVOICES));
      if (filters.status) list = list.filter(i => i.status === filters.status);
      if (filters.customerType) list = list.filter(i => i.customerType === filters.customerType);
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(i => i.buyerName.toLowerCase().includes(q) || i.taxCode.includes(q) || i.orderNumber.toLowerCase().includes(q) || i.vin.toLowerCase().includes(q));
      }
      return list;
    },

    // 11. PHÂN HỆ ĐĂNG KÝ & BÀN GIAO (Registrations, Handovers)
    getRegistrations: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(REGISTRATIONS));
      if (filters.step) list = list.filter(r => r.step === parseInt(filters.step, 10));
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(r => r.customerName.toLowerCase().includes(q) || r.orderNumber.toLowerCase().includes(q) || r.vin.toLowerCase().includes(q) || (r.plate && r.plate.toLowerCase().includes(q)));
      }
      return list;
    },

    getHandovers: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(HANDOVERS));
      if (filters.status) list = list.filter(h => h.status === filters.status);
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(h => h.customerName.toLowerCase().includes(q) || h.orderNumber.toLowerCase().includes(q) || h.vin.toLowerCase().includes(q) || h.saleName.toLowerCase().includes(q));
      }
      return list;
    },

    // 12. PHÂN HỆ DUYỆT NGOẠI LỆ & BÁO CÁO (Approvals, Reports)
    getApprovals: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(APPROVALS));
      if (filters.type) list = list.filter(a => a.type === filters.type);
      if (filters.status) list = list.filter(a => a.status === filters.status);
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(a => a.title.toLowerCase().includes(q) || a.requester.toLowerCase().includes(q) || a.description.toLowerCase().includes(q));
      }
      return list;
    },

    getSalesReport: function () {
      return JSON.parse(JSON.stringify(SALES_REPORTS));
    },

    // 13. QUẢN TRỊ NGƯỜI DÙNG (Users)
    getUsers: function (filters = {}) {
      let list = JSON.parse(JSON.stringify(USERS));
      if (filters.role) list = list.filter(u => u.role === filters.role);
      if (filters.status) list = list.filter(u => u.status === filters.status);
      if (filters.search) {
        const q = filters.search.toLowerCase();
        list = list.filter(u => u.fullName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.phone.includes(q));
      }
      return list;
    }
  };

  // Export toàn cục ra window
  window.pmfMock = MockDataAdapter;
  window.mockData = MockDataAdapter;
})();
