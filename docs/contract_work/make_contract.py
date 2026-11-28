from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from pathlib import Path
import re
BASE=Path('D:/Web/phu_my_ford_demo')
OUT=BASE/'docs/Hop_dong_API_va_kieu_du_lieu_Phu_My_Ford.docx'
d=Document(); sec=d.sections[0]; sec.top_margin=Inches(.75); sec.bottom_margin=Inches(.75); sec.left_margin=Inches(.8); sec.right_margin=Inches(.8); sec.page_width=Inches(8.5); sec.page_height=Inches(11)
styles=d.styles
for name in ['Normal','Title','Heading 1','Heading 2','Heading 3']:
 s=styles[name]; s.font.name='Arial'; s.font.color.rgb=RGBColor.from_string('000000')
styles['Normal'].font.size=Pt(10); styles['Normal'].paragraph_format.space_after=Pt(5)
for name,size in [('Title',23),('Heading 1',16),('Heading 2',12),('Heading 3',11)]:
 styles[name].font.size=Pt(size); styles[name].paragraph_format.space_before=Pt(10); styles[name].paragraph_format.space_after=Pt(5)
styles['Title'].paragraph_format.space_after=Pt(12)

def p(t,style=None): d.add_paragraph(t,style)
def h(t,level=1): d.add_heading(t,level)
def table(headers, rows, widths=None):
 t=d.add_table(rows=1, cols=len(headers)); t.alignment=WD_TABLE_ALIGNMENT.CENTER; t.autofit=False
 tPr=t._tbl.tblPr; borders=OxmlElement('w:tblBorders')
 for side in ['top','left','bottom','right','insideH','insideV']:
  el=OxmlElement('w:'+side); el.set(qn('w:val'),'single'); el.set(qn('w:sz'),'5'); el.set(qn('w:color'),'D9D9D9'); borders.append(el)
 tPr.append(borders)
 for i,x in enumerate(headers): t.rows[0].cells[i].text=x
 trPr=t.rows[0]._tr.get_or_add_trPr(); rep=OxmlElement('w:tblHeader'); rep.set(qn('w:val'),'true'); trPr.append(rep)
 for i,row in enumerate(rows):
  cells=t.add_row().cells
  for j,x in enumerate(row): cells[j].text=str(x)
 for ri,row in enumerate(t.rows):
  for j,c in enumerate(row.cells):
   c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
   if widths: c.width=Inches(widths[j])
   tcPr=c._tc.get_or_add_tcPr(); mar=OxmlElement('w:tcMar')
   for side in ['top','bottom','left','right']:
    el=OxmlElement('w:'+side); el.set(qn('w:w'),'85'); el.set(qn('w:type'),'dxa'); mar.append(el)
   tcPr.append(mar)
   if ri==0 or (ri%2==0):
    sh=OxmlElement('w:shd'); sh.set(qn('w:fill'),'24415E' if ri==0 else 'F3F6F9'); tcPr.append(sh)
   for para in c.paragraphs:
    para.paragraph_format.space_after=Pt(0); para.paragraph_format.line_spacing=1.08
    for run in para.runs:
     run.font.name='Arial'; run.font.size=Pt(9)
     if ri==0: run.bold=True; run.font.color.rgb=RGBColor(255,255,255)
 d.add_paragraph().paragraph_format.space_after=Pt(0)

def code(txt):
 for line in txt.strip().splitlines():
  q=d.add_paragraph(); q.paragraph_format.space_after=Pt(0); q.paragraph_format.left_indent=Inches(.15); r=q.add_run(line); r.font.name='Consolas'; r.font.size=Pt(8)

d.add_paragraph('Hợp đồng API và kiểu dữ liệu Phú Mỹ Ford', 'Title')
p('Tài liệu làm việc cho nhóm Backend và Frontend', 'Subtitle')
p('Phiên bản đề xuất 0.1  |  Ngày 28/11/2026  |  Phạm vi: website quản lý xe và đơn hàng')
p('Mục đích: thống nhất giao diện trao đổi, dữ liệu và điều kiện kiểm tra để hai nhóm phát triển song song. Tài liệu là hợp đồng kỹ thuật đề xuất để các bên rà soát; các quy tắc cần nghiệp vụ quyết định được đánh dấu ở phần cuối. Không coi các API dưới đây là chức năng đã triển khai.')
h('1 Phạm vi và nguyên tắc sử dụng')
p('Nguồn đối chiếu: Đặc tả chức năng website Phú Mỹ Ford 5 vai trò, phiên bản 1.0 ngày 23/11/2026; Từ điển entity Phú Mỹ Ford; migration 20261128000000_initial_entities.sql và docs/backend-review.md. Hiện dự án chỉ có GET /api/health; chưa có API nghiệp vụ, đăng nhập hoặc frontend. Các đường dẫn /api/v1 dưới đây là hợp đồng đề xuất.')
p('Thứ tự ưu tiên: quy tắc nghiệp vụ đã xác nhận trong đặc tả; hợp đồng kỹ thuật này sau khi được BE, FE và nghiệp vụ duyệt; sau cùng là chi tiết lưu trữ. Schema SQL hiện tại chưa tự quyết định quyền và trạng thái nghiệp vụ. Bất kỳ thay đổi phá vỡ tương thích phải cập nhật hợp đồng, phiên bản và bộ giả lập/kiểm thử chung trước khi triển khai.')
h('2 Quy ước giao tiếp')
table(['Nội dung','Hợp đồng đề xuất'],[
('Giao thức','HTTPS, JSON UTF-8; tiền tố /api/v1; path dùng danh từ số nhiều và kebab-case, trường JSON camelCase. Các URL trong phần API tương đối với /api/v1.'),
('Định danh','id và khóa ngoại là UUID string. Mã nghiệp vụ như orderCode là string; không dùng mã hiển thị thay UUID trong URL.'),
('Ngày và giờ','date là YYYY-MM-DD, không kèm múi giờ; date-time là ISO 8601 có Z hoặc offset, lưu UTC; giao diện hiển thị theo Asia/Ho_Chi_Minh. Thời điểm tạo/quyết định do server cấp.'),
('Tiền và số lượng','Decimal là string chuẩn không dấu phân cách hàng nghìn, ví dụ "50000000.00"; tiền VND tối đa numeric(18,2), quantity dòng đơn numeric(12,2); quantity xe/lô/Ford là integer. Server tính và làm tròn thập phân 2 chữ số, không dùng JS number cho tiền.'),
('null và bỏ trường','Trong response, trường thông thường luôn có; giá trị chưa có là null. Trường response được ký hiệu ? trong mục 3 là nullable, không phải tùy chọn. Trường nhạy cảm bị hạn chế có thể vắng mặt hoàn toàn, FE không xem việc vắng mặt là null. POST bắt buộc theo DTO; PATCH chỉ cập nhật trường được gửi, null chỉ xóa trường nullable; trường chỉ đọc bị từ chối.'),
('Danh sách','GET list nhận page (mặc định 1), pageSize (mặc định 20, tối đa 100), sort (ví dụ -createdAt), q, from, to và bộ lọc theo từng màn hình được liệt kê trong catalog; server từ chối filter/sort không hỗ trợ bằng 422. Tổng số sau lọc và kiểm quyền.'),
('Xác thực','Đề xuất cookie phiên Secure, HttpOnly, SameSite=Lax; FE gửi credentials, thao tác thay đổi gửi X-CSRF-Token từ endpoint session; /auth/login được miễn CSRF vì chưa có phiên, đồng thời server phải kiểm tra Origin. Không lưu token trong localStorage. Session có hạn, logout/khóa người dùng thu hồi; TTL cụ thể do vận hành duyệt.'),
('Tính nhất quán','Response bản ghi sửa được có ETag; PATCH và PUT gửi If-Match với ETag mới nhất. Với hành động trên bản ghi đã có, gửi If-Match nếu API đọc bản ghi đó phát ETag; các hành động còn lại được kiểm tra trạng thái trong transaction. Thiếu điều kiện bắt buộc trả 428, xung đột phiên bản trả 412. Các thao tác tạo và hành động ảnh hưởng tiền, phân bổ, phê duyệt, hoàn tất hoặc xuất tệp bắt buộc Idempotency-Key; cùng key và cùng nội dung trả lại kết quả, khác nội dung trả 409. Bổ sung version/session/idempotency storage vào migration.'),
('Tệp','Upload multipart/form-data riêng với field file; JSON limit 32 KB hiện tại không áp dụng cho upload. Kiểm tra quyền, loại và dung lượng theo cấu hình phía server; file lưu private. Tải file qua API kiểm tra quyền theo hồ sơ tại thời điểm tải, không lộ bucket/object key.')], [1.4,5.35])
h('2.1 Response, lỗi và phân trang',2)
code('''GET /api/v1/orders?page=1&pageSize=20
200 {"data":[{"id":"...","orderCode":"SO-001"}],
     "meta":{"page":1,"pageSize":20,"total":1,"totalPages":1}}
200 {"data":{"id":"..."}}
400 {"error":{"code":"INVALID_JSON","message":"JSON không hợp lệ",
              "details":[],"requestId":"..."}}''')
p('Thành công trả 200 khi đọc/sửa/hành động, 201 khi tạo và header Location, 204 khi xóa hoặc đăng xuất không có body. Xuất/tải tệp trả binary với Content-Type và Content-Disposition; không bọc JSON. Danh sách rỗng trả data: []. Error luôn gồm code, message, details (mảng {field, code, message}, có thể rỗng), requestId; không chứa stack trace hoặc dữ liệu nhạy cảm.')
table(['HTTP','Mã lỗi đề xuất và cách xử lý'],[
('400','INVALID_JSON, BODY_TOO_LARGE (413 cho body quá lớn): sửa định dạng hoặc kích thước.'),('401','UNAUTHENTICATED, SESSION_EXPIRED: đăng nhập lại.'),('403','FORBIDDEN, CSRF_INVALID: không đủ quyền hoặc CSRF không hợp lệ.'),('404','NOT_FOUND: không tồn tại hoặc không được phép biết bản ghi.'),('409','CONFLICT, VIN_ALREADY_ALLOCATED, DUPLICATE_VIN, IDEMPOTENCY_CONFLICT, INVALID_TRANSITION: tải lại dữ liệu, không tự thử lại thao tác nguy hiểm.'),('412 / 428','VERSION_CONFLICT / PRECONDITION_REQUIRED: tải bản mới hoặc gửi If-Match.'),('422','VALIDATION_ERROR, BUSINESS_RULE_UNMET, BUSINESS_RULE_UNCONFIGURED: details nêu từng trường hoặc điều kiện thiếu, hay chính sách chưa được duyệt.'),('429','RATE_LIMITED: tuân theo Retry-After.'),('500 / 503','INTERNAL_ERROR / SERVICE_UNAVAILABLE: thông báo lỗi chung và requestId.')],[1.0,5.75])
h('2.2 Quyền và phạm vi dữ liệu',2)
p('Mã vai trò trong dữ liệu: admin, sale, accountant, manager, registration. Một người có thể có nhiều vai trò; quyền hiệu lực là tập hợp quyền được cấp, sau đó áp dụng phạm vi bản ghi và trường. Quản trị tài khoản là quyền riêng user.manage, không mặc nhiên có ở admin. /auth/me trả permissions để FE dựng giao diện; BE luôn kiểm quyền trên mọi request.')
table(['Nhóm','Quyền nghiệp vụ mặc định'],[
('Admin','Quản lý danh mục, xe và lô; xem Stock; duyệt/phân bổ/giải phóng VIN theo phân công; tạo và xuất phiếu Ford. Không xác nhận thực thu.'),('Sale','Tạo/sửa khách, giao dịch, đơn được giao; gửi yêu cầu giữ xe, thu tiền và hóa đơn; chuẩn bị hồ sơ, hợp đồng và bàn giao. Không tự xác nhận thực thu hoặc phân bổ VIN.'),('Kế toán','Xử lý khoản thu, điều chỉnh đã duyệt, công nợ và hóa đơn trong phạm vi được cấp; không tự sửa giá bán hoặc phân bổ VIN.'),('Quản lý','Giám sát và duyệt ngoại lệ theo phạm vi được phân công; không mặc nhiên xác nhận tiền hay sửa chứng từ.'),('Đăng ký','Xem phần cần thiết của hồ sơ được giao; tiếp nhận, xử lý checklist và cập nhật kết quả đăng ký; không sửa giá/VIN hoặc xác nhận tiền.')],[1.25,5.5])
p('Dữ liệu định danh, giá WS, ngân hàng, hồ sơ vay, tệp và nhật ký nhạy cảm cần quyền riêng. Tìm trùng chỉ trả cảnh báo tổng quát hoặc dữ liệu được phép; không tiết lộ chủ hồ sơ, CCCD hay điện thoại của người khác. Response được lọc trường tại server; FE phải xử lý 403/404 kể cả khi nút đã hiển thị.')
h('3 Kiểu dữ liệu dùng chung')
p('Bảng dưới là kiểu dữ liệu trên wire; dấu ? sau tên trường nghĩa là nullable, không phải tùy ý bỏ trường. Các trường có ký hiệu [hạn chế] có thể bị loại khỏi response do quyền. Trường tạo và cập nhật do server quản lý, không gửi trong create/update trừ khi endpoint nêu rõ. id, createdAt có ở mọi DTO lưu trữ; updatedAt có ở các DTO trừ bảng lịch sử bất biến. Các enum trạng thái bên dưới là giá trị đề xuất, cần duyệt và migration; FE phải hiển thị dự phòng khi gặp giá trị mới.')
code('''type UUID = string; type Date = string; type DateTime = string;
type Money = string; type Decimal = string;
type PageMeta = {page:number; pageSize:number; total:number; totalPages:number};
type ApiError = {code:string; message:string; details:FieldError[]; requestId:string};
type FieldError = {field:string|null; code:string; message:string};
type Session = {user:User; roles:string[]; permissions:string[];
  expiresAt:DateTime; csrfToken:string; mustChangePassword:boolean};''')
h('3.1 Enum và trạng thái đề xuất',2)
table(['Kiểu','Giá trị JSON'],[
('CustomerType','individual | company (đã có CHECK trong schema).'),('PurchaseType','cash | bank_loan (cash nghĩa là không vay; đã có CHECK).'),('PaymentDecision','confirmed | rejected (đã có CHECK; rejected bắt buộc reason).'),('DealStatus','new | working | duplicate_review | transferred | closed.'),('OrderStatus','new | processing | waiting_vehicle | ready_for_handover | completed | cancelled.'),('AllocationRequestStatus','pending | approved | rejected | cancelled; AllocationStatus: held | released | replaced.'),('PaymentStatus','pending | confirmed | rejected; PaymentType: deposit | installment | customer_equity | bank_disbursement. Phân biệt request với tổng thực thu.'),('LoanStatus','not_submitted | reviewing | notice_received | awaiting_disbursement | disbursed.'),('DocumentStatus','draft | pending_approval | pending_signature | signed | amended.'),('RegistrationStatus','pending | missing_documents | accepted | in_progress | awaiting_result | completed | rework.'),('ChecklistStatus','missing | submitted | needs_supplement | valid; HandoverStatus: not_prepared | ready | delivered | completed.'),('ApprovalStatus','pending | approved | rejected. Các loại item, lý do, trạng thái nguồn xe và rule Stock là danh mục cấu hình được duyệt; không suy diễn OK, OK XE, OK2S.')],[1.8,4.95])
p('Trạng thái của giao dịch, đơn, phân bổ, thu tiền, vay, chứng từ, đăng ký và bàn giao độc lập. Danh sách trên chỉ chuẩn hóa ký hiệu để mock API; không tự bật bước ký, giao, hoàn cọc hay tính khả dụng khi nghiệp vụ chưa duyệt.')

h('3.2 Từ điển đối tượng response',2)
p('Các DTO sau là hình dạng cơ sở của response, theo từ điển entity và migration. string(n) là độ dài tối đa; text là string; date và date-time theo mục 2. Các trường id, createdAt, updatedAt như quy ước chung không lặp lại ở mỗi DTO. Mã trạng thái và mã loại là string tối đa theo bảng cho tới khi danh mục được duyệt; server không được tự coi các giá trị tự do là chuyển trạng thái hợp lệ. Các thông tin dưới đây không trao quyền xem toàn bộ trường.')
sql=(BASE/'supabase/migrations/20261128000000_initial_entities.sql').read_text(encoding='utf-8')
exclude={'user_roles','role_permissions'}
private={'users':{'password_hash'},'stored_files':{'bucket','object_key','access_scope'},'notifications':{'recipient_id','event_key'},'document_versions':{'data_snapshot'},'deal_histories':{'old_value','new_value'},'audit_logs':{'before_data','after_data'}}
sensitive={'customers':{'phone','email','address','identity_number','tax_code','representative_name','representative_title'},'users':{'phone','email'},'vehicle_variants':{'ws_price'},'sales_orders':{'sale_price'},'ford_order_requests':{'bank_details'},'payment_requests':{'evidence_file_id'},'bank_loans':{'approval_notice_file_id','expected_financed_amount'},'invoices':{'file_id'}}
rename={'users':'User','roles':'Role','permissions':'Permission','vehicle_models':'VehicleModel','vehicle_variants':'VehicleVariant','colors':'Color','variant_colors':'VariantColor','vehicles':'Vehicle','vehicle_batches':'VehicleBatch','vehicle_status_history':'VehicleStatusHistory','customers':'Customer','stored_files':'StoredFile','customer_documents':'CustomerDocument','deals':'Deal','deal_histories':'DealHistory','sales_orders':'SalesOrder','order_items':'OrderItem','allocation_requests':'AllocationRequest','vehicle_allocations':'VehicleAllocation','payment_requests':'PaymentRequest','payment_confirmations':'PaymentConfirmation','payment_adjustments':'PaymentAdjustment','bank_loans':'BankLoan','invoice_requests':'InvoiceRequest','invoices':'Invoice','documents':'Document','document_versions':'DocumentVersion','registration_cases':'RegistrationCase','registration_checklist_items':'RegistrationChecklistItem','handovers':'Handover','handover_checklist_items':'HandoverChecklistItem','approval_requests':'ApprovalRequest','notifications':'Notification','audit_logs':'AuditLog','ford_order_requests':'FordOrderRequest','ford_order_request_items':'FordOrderRequestItem'}
def camel(s):
 a=s.split('_'); return a[0]+''.join(x.title() for x in a[1:])
def typ(s):
 if s.startswith('varchar'): return 'string'+s[7:]
 if s.startswith('numeric'): return 'decimal-string'+s[7:]
 return {'uuid':'UUID','text':'string','date':'date','timestamptz':'date-time','boolean':'boolean','integer':'integer','bigint':'integer-string','jsonb':'JSON object'}.get(s,s)
for name,body in re.findall(r'create table public\.(\w+)\s*\((.*?)\n\);',sql,re.S|re.I):
 if name in exclude: continue
 fields=[]
 for line in body.splitlines():
  m=re.match(r'\s*(\w+)\s+(varchar\(\d+\)|numeric\(\d+,\d+\)|timestamptz|uuid|text|date|boolean|integer|bigint|jsonb)(.*)',line,re.I)
  if not m: continue
  f,t,rest=m.groups()
  if f in {'id','created_at','updated_at'} or f in private.get(name,set()): continue
  extra=' [hạn chế]' if f in sensitive.get(name,set()) else ''
  fields.append(f'{camel(f)}{"?" if "not null" not in rest.lower() else ""}: {typ(t)}{extra}')
 h(rename[name],3)
 p('; '.join(fields)+'.')
p('Quan hệ quyền role và permission được trả trong Session; không xuất các bảng nối. StoredFile chỉ là metadata, sizeBytes là integer-string để không mất chính xác. AuditLog và DealHistory chỉ trả metadata và lý do theo quyền; dữ liệu trước/sau nội bộ không thuộc DTO công khai. DocumentVersion không công khai snapshot nội bộ; xem trước chứng từ qua endpoint preview. Các trường tiền nhạy cảm, giấy tờ và dữ liệu cá nhân được kiểm tra theo quyền riêng.')
h('3.3 DTO tổng hợp và input thao tác',2)
code('''StockRow = {modelId:UUID; variantId:UUID; colorId:UUID;
  available:number|null; incoming:number|null; held:number|null;
  displayStatus?:string; estimatedArrivalDate?:Date|null};
OrderBalance = {currency:"VND"; vehicleAmount:Money; itemsAmount:Money;
  totalDue:Money; confirmedPaid:Money; approvedAdjustments:Money;
  balance:Money; asOf:DateTime};
CustomerDuplicateWarning = {hasPossibleDuplicate:boolean; matchTypes:string[];
  canOpenCustomer:boolean; customerId?:UUID};
HandoverReadiness = {ready:boolean; blockers:{code:string; message:string}[]};
ImportPreview = {importId:UUID; expiresAt:DateTime;
  rows:ImportPreviewRow[]; validCount:number; invalidCount:number};
ImportPreviewRow = {rowNumber:number; normalized?:object;
  errors:FieldError[]; warnings:FieldError[]};
OrderSummary = {order:SalesOrder; items?:OrderItem[];
  allocation?:VehicleAllocation|null; paymentSummary?:OrderBalance;
  loan?:BankLoan|null; documents?:Document[];
  registration?:RegistrationCase|null; handover?:Handover|null};''')
p('StockRow.available/incoming = null nếu chưa thể xác định do mapping nguồn chưa duyệt; 0 chỉ khi đã tính chắc chắn không có xe. order balance được tính tại server từ nghĩa vụ, xác nhận thực thu hợp lệ và điều chỉnh đã xử lý; chi tiết dấu của điều chỉnh phải được kế toán duyệt. HandoverReadiness là phép kiểm tra tại thời điểm đọc; hành động giao phải kiểm tra lại trong transaction.')
h('4 Danh mục API')
p('Phần này định nghĩa đường dẫn tương đối /api/v1. Mọi request yêu cầu phiên hợp lệ trừ login. Mọi thao tác sửa trừ login chịu kiểm tra CSRF, quyền và phạm vi; mọi đối tượng được trả theo từ điển ở mục 3. Success của GET là {data: DTO} hoặc danh sách theo mục 2; tạo trả 201. Các ID trong path là UUID. Mã quyền dưới đây là nhãn mô tả phạm vi, permission code chi tiết cần được quản trị viên phân quyền duyệt.')


catalog=(BASE/'docs/contract_work/api_catalog.txt').read_text(encoding='utf-8')
start=catalog.index('1. XÁC THỰC')
end=catalog.index('8. NGUYÊN TẮC CHUYỂN')
catalog=catalog[start:end]
catalog=catalog.replace('UserPublic','User').replace('VEHICLE_ALREADY_ALLOCATED','VIN_ALREADY_ALLOCATED')
catalog=catalog.replace('BUSINESS_RULE_FAILED','BUSINESS_RULE_UNMET').replace('?query', '?q').replace('&query', '&q')
catalog=catalog.replace('chỉ đọc, lọc dữ liệu beforeData/afterData theo quyền; không cung cấp update/delete.', 'chỉ trả metadata và lý do được phép; không trả beforeData/afterData, không cung cấp update/delete.')
catalog=catalog.replace('POST /orders/{id}/allocation-requests | S | {note?}', 'POST /orders/{id}/allocation-requests | S | {}')
catalog=catalog.replace('trả templateCode và đầy đủ dữ liệu để FE xem trước', 'trả templateCode; FE xem nội dung bằng endpoint preview PDF')
catalog=catalog.replace('{status?,estimatedCompletionDate?,licensePlate?,resultFileId?,note?} → RegistrationCase', '{status?,estimatedCompletionDate?,licensePlate?,resultFileId?,note?,reason?} → RegistrationCase; reason bắt buộc khi chuyển ngược và được ghi audit, không phải trường của DTO')
catalog=catalog.replace('{templateCode?,dataSnapshot?,fileId?}', '{templateCode?,fileId?}')
catalog=catalog.replace('Giá trị dự kiến không phải giải ngân', 'Giá trị dự kiến không phải giải ngân')
catalog=catalog.replace('received/missing_documents','accepted/missing_documents').replace('needs_rework','rework').replace('needs_more/valid','needs_supplement/valid')
catalog=catalog.replace('{username,password} → {user:User,roles:string[],permissions:string[],csrfToken,expiresAt}', '{username,password} → Session')
catalog=catalog.replace('User={id,username,fullName,phone?,email?,isActive,roles}; không trả passwordHash.', 'Không trả passwordHash.')
catalog=catalog.replace('GET /auth/me cấp', 'GET /auth/me cấp')
catalog=catalog.replace('POST /auth/logout | mọi vai trò | {} → {loggedOut:true}', 'POST /auth/logout | mọi vai trò | {} → 204')
catalog=catalog.replace('GET /orders/{id}/payment-summary', 'GET /orders/{id}/payment-summary')
catalog=catalog.replace('displayStatus?:string,estimatedArrivalDate?:date|null', 'displayStatus?:string,estimatedArrivalDate?:date|null')
for line in catalog.splitlines():
 line=line.strip()
 if not line: continue
 if re.match(r'^[1-7]\. ',line): h(line[3:].title(),2)
 else: p(line)
p('GET /handovers/{id} → Handover kèm ETag; GET /document-versions/{id} → DocumentVersion kèm ETag, trong phạm vi được phép. Các resource không có GET chi tiết được bảo vệ bằng transaction và kiểm tra trạng thái; không bắt buộc If-Match cho action tương ứng.')
p('GET /document-versions/{id}/draft | S/M theo quyền | → {versionId:UUID, templateCode:string|null, clauses:DraftClause[], note:string|null}; DraftClause={code:string, title:string, text:string}. PATCH /document-versions/{id}/draft | S | {clauses?:DraftClause[],note?:string|null} → cùng DTO; chỉ cho bản nháp chưa ký và chỉ sửa điều khoản được mẫu duyệt cho phép, yêu cầu If-Match, tạo nhật ký. POST /documents/{id}/versions {templateCode?,fileId?} tạo phiên bản nháp mới và snapshot server; lịch sử bản ký bất biến. Nội dung và danh sách mã điều khoản cần mẫu gốc được duyệt; bổ sung lưu trữ draft/phiên bản trong migration.')
p('POST /files là ngoại lệ response tạo: trả metadata {id,originalName,mimeType,sizeBytes,createdAt}; GET /files/{id} trả StoredFile theo quyền. Mọi POST là action như approve, confirm, export trả 200 theo mô tả endpoint; chỉ tạo tài nguyên mới trả 201 và Location.')
p('GET /handovers/{id}/readiness | S/K/M theo phạm vi | → HandoverReadiness. Kết quả là kiểm tra tại thời điểm đọc; thao tác complete phải kiểm tra lại trong transaction.')
p('POST /deals/{id}/transfer | M được phân quyền | {saleId:UUID,approvalId:UUID,reason:string} → Deal. POST /orders/{id}/transfer | M được phân quyền | {saleId:UUID,approvalId:UUID,reason:string} → SalesOrder. Chỉ thực hiện sau phê duyệt hợp lệ, ghi lịch sử và thông báo; chính sách hiệu lực phê duyệt cần được duyệt trước khi bật.')
p('POST /allocations/{id}/replace | A | {vehicleId:UUID,approvalId:UUID,reason:string} → {released:VehicleAllocation,allocation:VehicleAllocation,vehicle:Vehicle}; giải phóng xe cũ và giữ xe mới trong cùng transaction, kiểm tra phê duyệt và xung đột VIN; một trong các bước thất bại thì rollback toàn bộ.')
p('Khi chưa có chính sách xác nhận chênh lệch, confirmedAmount phải bằng amount của yêu cầu. BankLoan.status disbursed chỉ được server cập nhật khi kế toán xác nhận khoản giải ngân thực tế; client không được tự đặt trạng thái này. Các trạng thái còn lại chỉ được chuyển theo danh mục và quyền được duyệt.')
p('Quy ước input trong danh mục: trường không có dấu ? là bắt buộc; ? nghĩa được phép bỏ. Các trường tùy chọn tương ứng trường nullable trong mục 3 có thể nhận null; các trường khác không nhận null. Field server tính hoặc không nằm trong whitelist bị từ chối. Giá trị string có giới hạn như DTO tương ứng; quantity và amount theo mục 2. Các endpoint action có body rỗng vẫn gửi {} và If-Match theo quy tắc tại mục 2.')

h('5 Quy tắc nghiệp vụ xuyên API')
table(['Luồng','Điều kiện server phải thực thi'],[
('Xe và Stock','VIN khi có là duy nhất. Xe chưa VIN được theo dõi trong lô, không tạo VIN giả; khi chuyển lô thành xe phải giảm số lượng trong cùng transaction, không đếm trùng. Stock không công bố số sẵn khi mapping chưa xác định.'),
('Giao dịch và đơn','Kiểm tra trùng khách/deal chỉ cảnh báo, không chặn cứng theo điện thoại; tạo đơn phải chọn variant và color hợp lệ. Đơn chờ xe không đồng nghĩa đã giữ VIN.'),
('Phân bổ VIN','Duyệt phải khóa và kiểm tra đơn/xe, VIN có thật, cấu hình phù hợp và xe còn khả dụng; tạo allocation và cập nhật request nguyên tử. Unique allocation hiệu lực là chốt bảo vệ cuối; thất bại trả 409. Thu hồi/đổi xe cần lý do và quyền/phê duyệt theo quy tắc được duyệt.'),
('Thu tiền','Sale chỉ tạo yêu cầu. Kế toán xác nhận hoặc từ chối, lý do từ chối bắt buộc. Xác nhận và chứng từ lịch sử bất biến; điều chỉnh/hoàn tiền là bản ghi riêng được duyệt và kế toán xử lý. Chỉ tiền đã xác nhận hợp lệ được cộng vào thực thu.'),
('Vay và hóa đơn','Thông báo cho vay và khoản tài trợ dự kiến không phải giải ngân. Có thể xử lý yêu cầu hóa đơn trước giải ngân nếu điều kiện được duyệt, không mặc nhiên cho giao xe. Website ghi nhận hóa đơn phát hành ngoài; không tự nhận là đã phát hành hóa đơn hợp lệ.'),
('Chứng từ','Chọn mẫu theo cá nhân/công ty × tiền mặt/vay; bản nháp có phiên bản. Bản ký và snapshot tại thời điểm ký không bị ghi đè; chỉnh sửa dùng bản mới/phụ lục. Không mặc định tích các ô đồng ý hoặc kiểm tra.'),
('Bàn giao','Kiểm lại tiền thực nhận đủ theo kế toán, hồ sơ và checklist/xe đủ điều kiện, bản bàn giao ký hợp lệ trước khi ghi nhận giao. Trả blockers và 422 nếu thiếu; không cho phép bỏ qua bằng cách sửa trực tiếp status.'),
('Ford','Số lượng > 0; lineTotal = quantity × wsPrice, tổng do server tính và kiểm khi xuất. Xuất Excel chỉ tạo file, không gửi hãng và không tăng tồn. Mẫu chính thức cần đối chiếu file nguồn.'),
('Thông báo và audit','Ghi sự kiện nghiệp vụ và notification bền vững trong transaction/outbox; tránh gửi trùng. Notification không có dữ liệu nhạy cảm và khi mở đích phải kiểm tra lại quyền. Audit ghi actor, thời điểm, thay đổi được phép xem; không ghi mật khẩu/token.')],[1.45,5.3])
h('6 Ví dụ tích hợp')
p('Ví dụ sau mô tả hình dạng dữ liệu, không phải dữ liệu thật. FE không tự tính hay đánh dấu xác nhận thay BE.')
code('''POST /api/v1/orders
{"customerId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
 "purchaseType":"bank_loan",
 "variantId":"cccccccc-cccc-4ccc-8ccc-cccccccccccc",
 "colorId":"dddddddd-dddd-4ddd-8ddd-dddddddddddd",
 "salePrice":"900000000.00", "dealId":null,
 "estimatedDeliveryDate":null, "note":null}
201 {"data":{"id":"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
 "orderCode":"SO-001", "status":"new", "purchaseType":"bank_loan",
 "salePrice":"900000000.00", "...":"các trường SalesOrder còn lại"}}''')
p('Ví dụ rút gọn response ở trên dùng dấu ba chấm để minh họa, không phải JSON thực tế; response thật chứa đầy đủ trường được phép theo SalesOrder. Giá bị loại khỏi response nếu người xem không được cấp quyền.')
code('''POST /api/v1/orders/{orderId}/payment-requests
{"paymentType":"deposit","amount":"50000000.00",
 "paymentDate":"2026-11-28","method":"bank_transfer",
 "evidenceFileId":null,"note":null}
201 {"data":{"id":"...", "status":"pending", "...":"..."}}
POST /api/v1/payment-requests/{paymentRequestId}/reject
{"reason":"Cần bổ sung chứng từ", "evidenceNote":null}
200 {"data":{"request":{}, "confirmation":{}}}''')
p('Idempotency-Key là UUID ngẫu nhiên duy nhất cho một ý định tạo/duyệt. Khi mạng lỗi, FE có thể gửi lại cùng key và body; không tạo key mới cho cùng thao tác. Khi nhận 409 VIN_ALREADY_ALLOCATED hoặc 412 VERSION_CONFLICT, FE tải lại dữ liệu và yêu cầu người dùng quyết định lại.')
h('7 Kiểm thử hợp đồng và nghiệm thu')
table(['Tình huống','Kết quả cần kiểm'],[
('Phân quyền','Sale gọi endpoint xác nhận tiền nhận 403; Đăng ký không sửa VIN/giá; tệp bị thu quyền trả 403/404. Người dùng bị khóa mất phiên.'),
('Cạnh tranh','Hai yêu cầu cùng giữ VIN: chỉ một thành công, giao dịch còn lại 409; không phát sinh hai phân bổ hiệu lực hoặc thông báo sai.'),
('Trùng và dữ liệu nhạy cảm','Trùng SĐT hiện cảnh báo nhưng vẫn cho tiếp tục theo quyền; response không lộ khách của Sale khác. Không trả passwordHash, bucket hoặc objectKey.'),
('Thu tiền và vay','Từ chối thiếu reason trả 422. Sale gửi yêu cầu không làm tăng confirmedPaid. Chỉ có thông báo vay thì chưa đủ điều kiện giao.'),
('Bản ký và giao xe','Cập nhật khách không thay đổi bản hợp đồng đã ký; ghi đè version ký bị từ chối. Chưa đủ thực thu, giấy tờ hoặc checklist thì giao trả 422 và blockers.'),
('Thông báo','Người nhận offline đăng nhập lại vẫn thấy; kết nối lại đồng bộ và không nhân bản; link đến hồ sơ được kiểm tra quyền lại.'),
('Số liệu và file','Decimal lớn và .01 giữ chính xác; cộng dòng Ford chính xác; tải file chỉ qua người được cấp quyền. File import trùng VIN có lỗi dòng và không tạo xe trùng.'),
('Đồng bộ contract','Kiểm schema response và request, danh mục enum, 401/403/409/412/422, null so với vắng trường; chạy mock FE và contract test BE trên cùng fixture.')],[1.55,5.2])
h('8 Những quyết định cần nghiệp vụ và nhóm kỹ thuật phê duyệt')
table(['Ưu tiên','Vấn đề và nguyên tắc trong khi chờ'],[
('Cao','Mức và thứ tự cọc: mẫu nêu 20 triệu, trao đổi gợi ý 50 triệu. Không mặc định cố định số tiền hoặc thứ tự ký/cọc.'),
('Cao','Điều kiện ký hợp đồng, đối ứng, hóa đơn trước giải ngân, hoàn/hủy cọc và thẩm quyền ngoại lệ: cấu hình hoặc khóa bước liên quan cho tới khi duyệt.'),
('Cao','Quy tắc Stock OK/OK XE/OK2S, ô trống và chuyển lô thành VIN: không suy diễn; mô tả và phê duyệt mapping.'),
('Cao','Quy tắc trùng deal, hạn giữ, tranh chấp, chuyển Sale và hoa hồng: chỉ cảnh báo và ghi nhận yêu cầu; xác định phạm vi xử lý, công thức và thời điểm chốt.'),
('Cao','Quyền chi tiết theo vai trò/trường/bản ghi, đặc biệt quyền quản trị và xem giá/tệp; chốt permission codes, phân công và kiểm thử.'),
('Cao','Các mẫu 4 hợp đồng đủ 4 trang/8 điều, biên bản bàn giao 5 trang và file Dealer Payment Form Request chưa có trong thư mục nguồn; cần cung cấp và duyệt bản gốc trước khi phát hành chính thức.'),
('Trung bình','Checklist đăng ký/PDI, trách nhiệm ký, Bravo/tích hợp hóa đơn, chính sách lưu/xóa dữ liệu, TTL phiên và giới hạn tệp; cấu hình sau khi chủ sở hữu nghiệp vụ chốt.')],[1.2,5.55])
p('Người chốt nghiệp vụ: đại diện Admin, Sale, Kế toán, Quản lý và Đăng ký. Người chốt kỹ thuật: trưởng nhóm BE và FE. Sau khi duyệt, cập nhật phiên bản tài liệu, các enum/DTO và migration, sau đó phát hành OpenAPI/mocks và kiểm thử hợp đồng cùng phiên bản.')
h('9 Kế hoạch bàn giao cho hai nhóm')
p('Bước 1: duyệt convention chung, quyền và các quyết định ưu tiên cao; thống nhất fixture không chứa dữ liệu thật. Bước 2: BE cung cấp OpenAPI/mocks và migrate các ràng buộc còn thiếu; FE dựng màn hình dựa trên DTO và các trạng thái chờ. Bước 3: tích hợp theo chuỗi đăng nhập → danh mục/Stock → khách/deal → đơn/phân bổ → thanh toán → chứng từ → đăng ký/bàn giao, rồi chạy các tình huống ở mục 7. Bước 4: duyệt mẫu gốc và quy tắc còn mở trước khi triển khai chính thức.')

# Footer page numbers
footer=sec.footer.paragraphs[0]; footer.alignment=WD_ALIGN_PARAGRAPH.RIGHT
run=footer.add_run('Phú Mỹ Ford  |  '); run.font.size=Pt(8)
fld=OxmlElement('w:fldSimple'); fld.set(qn('w:instr'),'PAGE'); footer._p.append(fld)
d.save(OUT)
print(OUT)
