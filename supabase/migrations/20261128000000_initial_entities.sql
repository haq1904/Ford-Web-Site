-- Initial data dictionary schema. Business statuses and authorization require further confirmation.

create table public.users (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  username varchar(100) not null unique,
  password_hash text not null,
  full_name varchar(200) not null,
  phone varchar(30),
  email varchar(255),
  is_active boolean not null,
  last_login_at timestamptz
);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  code varchar(50) not null unique,
  name varchar(100) not null,
  description text
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_id uuid not null,
  role_id uuid not null,
  assigned_by uuid,
  assigned_at timestamptz not null
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  code varchar(100) not null unique,
  name varchar(150) not null,
  description text
);

create table public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  role_id uuid not null,
  permission_id uuid not null
);

create table public.vehicle_models (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  code varchar(50) not null unique,
  name varchar(150) not null,
  is_active boolean not null
);

create table public.vehicle_variants (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  model_id uuid not null,
  model_code varchar(80) not null unique,
  name varchar(200) not null,
  description text,
  ws_price numeric(18,2),
  is_active boolean not null
);

create table public.colors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  code varchar(50) not null unique,
  name varchar(100) not null,
  is_active boolean not null
);

create table public.variant_colors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  variant_id uuid not null,
  color_id uuid not null,
  is_active boolean not null
);

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  variant_id uuid not null,
  color_id uuid not null,
  vin varchar(100) unique,
  engine_number varchar(100),
  model_year integer,
  source_status varchar(50),
  availability_status varchar(50) not null,
  estimated_arrival_date date,
  actual_arrival_date date,
  location text,
  note text
);

create table public.vehicle_batches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  variant_id uuid not null,
  color_id uuid not null,
  quantity_remaining integer not null,
  source_status varchar(50),
  estimated_arrival_date date,
  note text
);

create table public.vehicle_status_history (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  vehicle_id uuid not null,
  old_status varchar(50),
  new_status varchar(50) not null,
  changed_by uuid not null,
  reason text,
  changed_at timestamptz not null
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  customer_type varchar(20) not null,
  legal_name varchar(255) not null,
  phone varchar(30),
  email varchar(255),
  address text,
  identity_number varchar(50),
  tax_code varchar(50),
  representative_name varchar(200),
  representative_title varchar(150),
  created_by uuid not null
);

create table public.stored_files (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  bucket varchar(100) not null,
  object_key text not null,
  original_name text not null,
  mime_type varchar(150),
  size_bytes bigint not null,
  uploaded_by uuid not null,
  access_scope varchar(50) not null
);

create table public.customer_documents (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  customer_id uuid not null,
  file_id uuid not null,
  document_type varchar(50) not null,
  note text
);

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  customer_id uuid,
  contact_phone varchar(30) not null,
  assigned_sale_id uuid not null,
  status varchar(50) not null,
  interested_variant_id uuid,
  closed_reason text,
  created_by uuid not null
);

create table public.deal_histories (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  deal_id uuid not null,
  action varchar(50) not null,
  old_value jsonb,
  new_value jsonb,
  reason text,
  actor_id uuid not null,
  occurred_at timestamptz not null
);

create table public.sales_orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_code varchar(50) not null unique,
  customer_id uuid not null,
  deal_id uuid,
  sale_id uuid not null,
  purchase_type varchar(20) not null,
  variant_id uuid not null,
  color_id uuid not null,
  sale_price numeric(18,2) not null,
  status varchar(50) not null,
  estimated_delivery_date date,
  note text
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null,
  item_type varchar(50) not null,
  description text not null,
  quantity numeric(12,2) not null,
  unit_price numeric(18,2) not null,
  amount numeric(18,2) not null,
  note text
);

create table public.allocation_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null,
  requested_by uuid not null,
  status varchar(50) not null,
  requested_at timestamptz not null,
  reviewed_by uuid,
  reviewed_at timestamptz,
  reason text
);

create table public.vehicle_allocations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  request_id uuid,
  order_id uuid not null,
  vehicle_id uuid not null,
  status varchar(50) not null,
  allocated_by uuid not null,
  allocated_at timestamptz not null,
  released_at timestamptz,
  release_reason text
);

create table public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null,
  payment_type varchar(50) not null,
  amount numeric(18,2) not null,
  payment_date date,
  method varchar(30),
  evidence_file_id uuid,
  requested_by uuid not null,
  status varchar(40) not null,
  note text
);

create table public.payment_confirmations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  payment_request_id uuid not null,
  decision varchar(20) not null,
  confirmed_amount numeric(18,2),
  actor_id uuid not null,
  reason text,
  evidence_note text,
  decided_at timestamptz not null
);

create table public.payment_adjustments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  payment_request_id uuid not null,
  amount numeric(18,2) not null,
  adjustment_type varchar(40) not null,
  reason text not null,
  approved_by uuid,
  accountant_id uuid,
  status varchar(40) not null
);

create table public.bank_loans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null unique,
  bank_name varchar(200),
  status varchar(50) not null,
  approval_notice_file_id uuid,
  approval_notice_date date,
  expected_financed_amount numeric(18,2),
  note text
);

create table public.invoice_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null,
  requested_by uuid not null,
  status varchar(40) not null,
  requested_at timestamptz not null,
  processed_by uuid,
  note text
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null,
  request_id uuid,
  invoice_number varchar(100),
  issued_date date,
  status varchar(40) not null,
  file_id uuid,
  confirmed_by uuid
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null,
  document_type varchar(50) not null,
  document_number varchar(100),
  status varchar(50) not null,
  created_by uuid not null
);

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  document_id uuid not null,
  version_number integer not null,
  template_code varchar(100),
  data_snapshot jsonb,
  file_id uuid,
  is_signed boolean not null,
  signed_at timestamptz,
  created_by uuid not null
);

create table public.registration_cases (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null unique,
  assigned_to uuid,
  status varchar(50) not null,
  estimated_completion_date date,
  license_plate varchar(30),
  result_file_id uuid,
  note text
);

create table public.registration_checklist_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  case_id uuid not null,
  document_type varchar(100) not null,
  status varchar(40) not null,
  file_id uuid,
  reviewed_by uuid,
  note text
);

create table public.handovers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid not null unique,
  vehicle_id uuid,
  sale_id uuid not null,
  status varchar(40) not null,
  handover_at timestamptz,
  signed_document_id uuid,
  note text
);

create table public.handover_checklist_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  handover_id uuid not null,
  item_code varchar(100) not null,
  description text not null,
  result varchar(40),
  confirmed_by uuid,
  note text
);

create table public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  request_type varchar(50) not null,
  order_id uuid,
  deal_id uuid,
  requested_by uuid not null,
  status varchar(40) not null,
  reason text not null,
  decision_by uuid,
  decision_reason text,
  decided_at timestamptz
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  recipient_id uuid not null,
  event_type varchar(100) not null,
  event_key varchar(150),
  title varchar(255) not null,
  body text,
  target_type varchar(50),
  target_id uuid,
  read_at timestamptz
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id uuid,
  action varchar(100) not null,
  entity_type varchar(100) not null,
  entity_id uuid not null,
  before_data jsonb,
  after_data jsonb,
  reason text,
  occurred_at timestamptz not null
);

create table public.ford_order_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  request_number varchar(100) not null unique,
  ship_to text,
  document_send_to text,
  offset_amount numeric(18,2),
  deduct_amount numeric(18,2),
  actual_paid numeric(18,2),
  bank_details text,
  request_date date not null,
  status varchar(40) not null,
  created_by uuid not null,
  exported_at timestamptz,
  note text
);

create table public.ford_order_request_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  request_id uuid not null,
  variant_id uuid not null,
  color_id uuid not null,
  model_code_snapshot varchar(80) not null,
  model_description_snapshot text not null,
  color_code_snapshot varchar(50) not null,
  color_description_snapshot text not null,
  quantity integer not null,
  ws_price numeric(18,2) not null,
  line_total numeric(18,2) not null
);

alter table public.user_roles add foreign key (user_id) references public.users(id);
alter table public.user_roles add foreign key (role_id) references public.roles(id);
alter table public.user_roles add foreign key (assigned_by) references public.users(id);
alter table public.role_permissions add foreign key (role_id) references public.roles(id);
alter table public.role_permissions add foreign key (permission_id) references public.permissions(id);
alter table public.vehicle_variants add foreign key (model_id) references public.vehicle_models(id);
alter table public.variant_colors add foreign key (variant_id) references public.vehicle_variants(id);
alter table public.variant_colors add foreign key (color_id) references public.colors(id);
alter table public.vehicles add foreign key (variant_id) references public.vehicle_variants(id);
alter table public.vehicles add foreign key (color_id) references public.colors(id);
alter table public.vehicle_batches add foreign key (variant_id) references public.vehicle_variants(id);
alter table public.vehicle_batches add foreign key (color_id) references public.colors(id);
alter table public.vehicle_status_history add foreign key (vehicle_id) references public.vehicles(id);
alter table public.vehicle_status_history add foreign key (changed_by) references public.users(id);
alter table public.customers add foreign key (created_by) references public.users(id);
alter table public.stored_files add foreign key (uploaded_by) references public.users(id);
alter table public.customer_documents add foreign key (customer_id) references public.customers(id);
alter table public.customer_documents add foreign key (file_id) references public.stored_files(id);
alter table public.deals add foreign key (customer_id) references public.customers(id);
alter table public.deals add foreign key (assigned_sale_id) references public.users(id);
alter table public.deals add foreign key (interested_variant_id) references public.vehicle_variants(id);
alter table public.deals add foreign key (created_by) references public.users(id);
alter table public.deal_histories add foreign key (deal_id) references public.deals(id);
alter table public.deal_histories add foreign key (actor_id) references public.users(id);
alter table public.sales_orders add foreign key (customer_id) references public.customers(id);
alter table public.sales_orders add foreign key (deal_id) references public.deals(id);
alter table public.sales_orders add foreign key (sale_id) references public.users(id);
alter table public.sales_orders add foreign key (variant_id) references public.vehicle_variants(id);
alter table public.sales_orders add foreign key (color_id) references public.colors(id);
alter table public.order_items add foreign key (order_id) references public.sales_orders(id);
alter table public.allocation_requests add foreign key (order_id) references public.sales_orders(id);
alter table public.allocation_requests add foreign key (requested_by) references public.users(id);
alter table public.allocation_requests add foreign key (reviewed_by) references public.users(id);
alter table public.vehicle_allocations add foreign key (request_id) references public.allocation_requests(id);
alter table public.vehicle_allocations add foreign key (order_id) references public.sales_orders(id);
alter table public.vehicle_allocations add foreign key (vehicle_id) references public.vehicles(id);
alter table public.vehicle_allocations add foreign key (allocated_by) references public.users(id);
alter table public.payment_requests add foreign key (order_id) references public.sales_orders(id);
alter table public.payment_requests add foreign key (evidence_file_id) references public.stored_files(id);
alter table public.payment_requests add foreign key (requested_by) references public.users(id);
alter table public.payment_confirmations add foreign key (payment_request_id) references public.payment_requests(id);
alter table public.payment_confirmations add foreign key (actor_id) references public.users(id);
alter table public.payment_adjustments add foreign key (payment_request_id) references public.payment_requests(id);
alter table public.payment_adjustments add foreign key (approved_by) references public.users(id);
alter table public.payment_adjustments add foreign key (accountant_id) references public.users(id);
alter table public.bank_loans add foreign key (order_id) references public.sales_orders(id);
alter table public.bank_loans add foreign key (approval_notice_file_id) references public.stored_files(id);
alter table public.invoice_requests add foreign key (order_id) references public.sales_orders(id);
alter table public.invoice_requests add foreign key (requested_by) references public.users(id);
alter table public.invoice_requests add foreign key (processed_by) references public.users(id);
alter table public.invoices add foreign key (order_id) references public.sales_orders(id);
alter table public.invoices add foreign key (request_id) references public.invoice_requests(id);
alter table public.invoices add foreign key (file_id) references public.stored_files(id);
alter table public.invoices add foreign key (confirmed_by) references public.users(id);
alter table public.documents add foreign key (order_id) references public.sales_orders(id);
alter table public.documents add foreign key (created_by) references public.users(id);
alter table public.document_versions add foreign key (document_id) references public.documents(id);
alter table public.document_versions add foreign key (file_id) references public.stored_files(id);
alter table public.document_versions add foreign key (created_by) references public.users(id);
alter table public.registration_cases add foreign key (order_id) references public.sales_orders(id);
alter table public.registration_cases add foreign key (assigned_to) references public.users(id);
alter table public.registration_cases add foreign key (result_file_id) references public.stored_files(id);
alter table public.registration_checklist_items add foreign key (case_id) references public.registration_cases(id);
alter table public.registration_checklist_items add foreign key (file_id) references public.stored_files(id);
alter table public.registration_checklist_items add foreign key (reviewed_by) references public.users(id);
alter table public.handovers add foreign key (order_id) references public.sales_orders(id);
alter table public.handovers add foreign key (vehicle_id) references public.vehicles(id);
alter table public.handovers add foreign key (sale_id) references public.users(id);
alter table public.handovers add foreign key (signed_document_id) references public.documents(id);
alter table public.handover_checklist_items add foreign key (handover_id) references public.handovers(id);
alter table public.handover_checklist_items add foreign key (confirmed_by) references public.users(id);
alter table public.approval_requests add foreign key (order_id) references public.sales_orders(id);
alter table public.approval_requests add foreign key (deal_id) references public.deals(id);
alter table public.approval_requests add foreign key (requested_by) references public.users(id);
alter table public.approval_requests add foreign key (decision_by) references public.users(id);
alter table public.notifications add foreign key (recipient_id) references public.users(id);
alter table public.audit_logs add foreign key (actor_id) references public.users(id);
alter table public.ford_order_requests add foreign key (created_by) references public.users(id);
alter table public.ford_order_request_items add foreign key (request_id) references public.ford_order_requests(id);
alter table public.ford_order_request_items add foreign key (variant_id) references public.vehicle_variants(id);
alter table public.ford_order_request_items add foreign key (color_id) references public.colors(id);
alter table public.user_roles add unique (user_id, role_id);
alter table public.role_permissions add unique (role_id, permission_id);
alter table public.variant_colors add unique (variant_id, color_id);
alter table public.stored_files add unique (bucket, object_key);
alter table public.document_versions add unique (document_id, version_number);
alter table public.notifications add unique (recipient_id, event_type, event_key);
alter table public.vehicle_batches add check (quantity_remaining >= 0);
alter table public.stored_files add check (size_bytes >= 0);
alter table public.order_items add check (quantity > 0);
alter table public.payment_requests add check (amount > 0);
alter table public.ford_order_request_items add check (quantity > 0);
alter table public.customers add check (customer_type in ('individual', 'company'));
alter table public.sales_orders add check (purchase_type in ('cash', 'bank_loan'));
alter table public.payment_confirmations add check (decision in ('confirmed', 'rejected'));
alter table public.payment_confirmations add check (decision <> 'rejected' or (reason is not null and length(trim(reason)) > 0));
alter table public.vehicles add foreign key (variant_id, color_id) references public.variant_colors (variant_id, color_id);
alter table public.sales_orders add foreign key (variant_id, color_id) references public.variant_colors (variant_id, color_id);
alter table public.vehicle_batches add foreign key (variant_id, color_id) references public.variant_colors (variant_id, color_id);
alter table public.ford_order_request_items add foreign key (variant_id, color_id) references public.variant_colors (variant_id, color_id);
create unique index vehicle_allocations_one_unreleased_vehicle on public.vehicle_allocations (vehicle_id) where released_at is null;
create function public.set_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;
revoke all on function public.set_updated_at() from public, anon, authenticated;
create function public.prevent_history_modification() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'History records cannot be updated or deleted'; end; $$;
revoke all on function public.prevent_history_modification() from public, anon, authenticated;
create function public.prevent_signed_version_modification() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.is_signed then raise exception 'Signed document versions cannot be updated or deleted'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end; $$;
revoke all on function public.prevent_signed_version_modification() from public, anon, authenticated;
alter table public.users enable row level security;
revoke all on table public.users from anon, authenticated;
create trigger set_updated_at before update on public.users for each row execute function public.set_updated_at();
alter table public.roles enable row level security;
revoke all on table public.roles from anon, authenticated;
create trigger set_updated_at before update on public.roles for each row execute function public.set_updated_at();
alter table public.user_roles enable row level security;
revoke all on table public.user_roles from anon, authenticated;
create trigger set_updated_at before update on public.user_roles for each row execute function public.set_updated_at();
alter table public.permissions enable row level security;
revoke all on table public.permissions from anon, authenticated;
create trigger set_updated_at before update on public.permissions for each row execute function public.set_updated_at();
alter table public.role_permissions enable row level security;
revoke all on table public.role_permissions from anon, authenticated;
create trigger set_updated_at before update on public.role_permissions for each row execute function public.set_updated_at();
alter table public.vehicle_models enable row level security;
revoke all on table public.vehicle_models from anon, authenticated;
create trigger set_updated_at before update on public.vehicle_models for each row execute function public.set_updated_at();
alter table public.vehicle_variants enable row level security;
revoke all on table public.vehicle_variants from anon, authenticated;
create trigger set_updated_at before update on public.vehicle_variants for each row execute function public.set_updated_at();
alter table public.colors enable row level security;
revoke all on table public.colors from anon, authenticated;
create trigger set_updated_at before update on public.colors for each row execute function public.set_updated_at();
alter table public.variant_colors enable row level security;
revoke all on table public.variant_colors from anon, authenticated;
create trigger set_updated_at before update on public.variant_colors for each row execute function public.set_updated_at();
alter table public.vehicles enable row level security;
revoke all on table public.vehicles from anon, authenticated;
create trigger set_updated_at before update on public.vehicles for each row execute function public.set_updated_at();
alter table public.vehicle_batches enable row level security;
revoke all on table public.vehicle_batches from anon, authenticated;
create trigger set_updated_at before update on public.vehicle_batches for each row execute function public.set_updated_at();
alter table public.vehicle_status_history enable row level security;
revoke all on table public.vehicle_status_history from anon, authenticated;
create trigger prevent_modification before update or delete on public.vehicle_status_history for each row execute function public.prevent_history_modification();
alter table public.customers enable row level security;
revoke all on table public.customers from anon, authenticated;
create trigger set_updated_at before update on public.customers for each row execute function public.set_updated_at();
alter table public.stored_files enable row level security;
revoke all on table public.stored_files from anon, authenticated;
create trigger set_updated_at before update on public.stored_files for each row execute function public.set_updated_at();
alter table public.customer_documents enable row level security;
revoke all on table public.customer_documents from anon, authenticated;
create trigger set_updated_at before update on public.customer_documents for each row execute function public.set_updated_at();
alter table public.deals enable row level security;
revoke all on table public.deals from anon, authenticated;
create trigger set_updated_at before update on public.deals for each row execute function public.set_updated_at();
alter table public.deal_histories enable row level security;
revoke all on table public.deal_histories from anon, authenticated;
create trigger prevent_modification before update or delete on public.deal_histories for each row execute function public.prevent_history_modification();
alter table public.sales_orders enable row level security;
revoke all on table public.sales_orders from anon, authenticated;
create trigger set_updated_at before update on public.sales_orders for each row execute function public.set_updated_at();
alter table public.order_items enable row level security;
revoke all on table public.order_items from anon, authenticated;
create trigger set_updated_at before update on public.order_items for each row execute function public.set_updated_at();
alter table public.allocation_requests enable row level security;
revoke all on table public.allocation_requests from anon, authenticated;
create trigger set_updated_at before update on public.allocation_requests for each row execute function public.set_updated_at();
alter table public.vehicle_allocations enable row level security;
revoke all on table public.vehicle_allocations from anon, authenticated;
create trigger set_updated_at before update on public.vehicle_allocations for each row execute function public.set_updated_at();
alter table public.payment_requests enable row level security;
revoke all on table public.payment_requests from anon, authenticated;
create trigger set_updated_at before update on public.payment_requests for each row execute function public.set_updated_at();
alter table public.payment_confirmations enable row level security;
revoke all on table public.payment_confirmations from anon, authenticated;
create trigger prevent_modification before update or delete on public.payment_confirmations for each row execute function public.prevent_history_modification();
alter table public.payment_adjustments enable row level security;
revoke all on table public.payment_adjustments from anon, authenticated;
create trigger set_updated_at before update on public.payment_adjustments for each row execute function public.set_updated_at();
alter table public.bank_loans enable row level security;
revoke all on table public.bank_loans from anon, authenticated;
create trigger set_updated_at before update on public.bank_loans for each row execute function public.set_updated_at();
alter table public.invoice_requests enable row level security;
revoke all on table public.invoice_requests from anon, authenticated;
create trigger set_updated_at before update on public.invoice_requests for each row execute function public.set_updated_at();
alter table public.invoices enable row level security;
revoke all on table public.invoices from anon, authenticated;
create trigger set_updated_at before update on public.invoices for each row execute function public.set_updated_at();
alter table public.documents enable row level security;
revoke all on table public.documents from anon, authenticated;
create trigger set_updated_at before update on public.documents for each row execute function public.set_updated_at();
alter table public.document_versions enable row level security;
revoke all on table public.document_versions from anon, authenticated;
create trigger set_updated_at before update on public.document_versions for each row execute function public.set_updated_at();
alter table public.registration_cases enable row level security;
revoke all on table public.registration_cases from anon, authenticated;
create trigger set_updated_at before update on public.registration_cases for each row execute function public.set_updated_at();
alter table public.registration_checklist_items enable row level security;
revoke all on table public.registration_checklist_items from anon, authenticated;
create trigger set_updated_at before update on public.registration_checklist_items for each row execute function public.set_updated_at();
alter table public.handovers enable row level security;
revoke all on table public.handovers from anon, authenticated;
create trigger set_updated_at before update on public.handovers for each row execute function public.set_updated_at();
alter table public.handover_checklist_items enable row level security;
revoke all on table public.handover_checklist_items from anon, authenticated;
create trigger set_updated_at before update on public.handover_checklist_items for each row execute function public.set_updated_at();
alter table public.approval_requests enable row level security;
revoke all on table public.approval_requests from anon, authenticated;
create trigger set_updated_at before update on public.approval_requests for each row execute function public.set_updated_at();
alter table public.notifications enable row level security;
revoke all on table public.notifications from anon, authenticated;
create trigger set_updated_at before update on public.notifications for each row execute function public.set_updated_at();
alter table public.audit_logs enable row level security;
revoke all on table public.audit_logs from anon, authenticated;
create trigger prevent_modification before update or delete on public.audit_logs for each row execute function public.prevent_history_modification();
alter table public.ford_order_requests enable row level security;
revoke all on table public.ford_order_requests from anon, authenticated;
create trigger set_updated_at before update on public.ford_order_requests for each row execute function public.set_updated_at();
alter table public.ford_order_request_items enable row level security;
revoke all on table public.ford_order_request_items from anon, authenticated;
create trigger set_updated_at before update on public.ford_order_request_items for each row execute function public.set_updated_at();
create trigger protect_signed_version before update or delete on public.document_versions for each row execute function public.prevent_signed_version_modification();
