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
    }
  };

  // Export toàn cục ra window
  window.pmfMock = MockDataAdapter;
  window.mockData = MockDataAdapter;
})();
