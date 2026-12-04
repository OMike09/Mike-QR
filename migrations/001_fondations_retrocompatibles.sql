-- Migration de base idempotente (001..036 rétrocompatible).
-- Utilise exclusivement CREATE TABLE IF NOT EXISTS et ADD COLUMN IF NOT EXISTS :
-- sur une base Render existante (déjà à la migration 36), AUCUNE table ni ligne existante n'est altérée.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE,
  email TEXT,
  phone TEXT,
  whatsapp TEXT,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'merchant',
  is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active',
  status_reason TEXT,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  employee_code TEXT,
  venue_id TEXT,
  managed_by_user_id TEXT,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'merchant';
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_reason TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS venue_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS managed_by_user_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id TEXT NOT NULL,
  permission_code TEXT NOT NULL,
  granted BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, permission_code)
);

CREATE TABLE IF NOT EXISTS manager_venues (
  manager_user_id TEXT NOT NULL,
  venue_id TEXT NOT NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  assigned_by TEXT,
  PRIMARY KEY (manager_user_id, venue_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS venues (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE,
  name TEXT NOT NULL,
  venue_type TEXT NOT NULL DEFAULT 'restaurant',
  city TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  description TEXT,
  logo_url TEXT,
  cover_url TEXT,
  theme TEXT NOT NULL DEFAULT 'vert_blanc',
  status TEXT NOT NULL DEFAULT 'active',
  status_reason TEXT,
  owner_user_id TEXT,
  manager_user_id TEXT,
  ordering_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  stock_display TEXT NOT NULL DEFAULT 'disponible',
  stock_visible BOOLEAN NOT NULL DEFAULT TRUE,
  stock_visible_default BOOLEAN NOT NULL DEFAULT TRUE,
  phone_required BOOLEAN NOT NULL DEFAULT TRUE,
  sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  realtime_orders BOOLEAN NOT NULL DEFAULT TRUE,
  allow_berth_table BOOLEAN NOT NULL DEFAULT TRUE,
  shared_table_mode BOOLEAN NOT NULL DEFAULT FALSE,
  staff_quota INTEGER NOT NULL DEFAULT 15,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE venues ADD COLUMN IF NOT EXISTS venue_type TEXT DEFAULT 'restaurant';
ALTER TABLE venues ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS logo_url TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS cover_url TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS theme TEXT DEFAULT 'vert_blanc';
ALTER TABLE venues ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';
ALTER TABLE venues ADD COLUMN IF NOT EXISTS status_reason TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS manager_user_id TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS ordering_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS stock_display TEXT DEFAULT 'disponible';
ALTER TABLE venues ADD COLUMN IF NOT EXISTS stock_visible BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS stock_visible_default BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS phone_required BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS sound_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS realtime_orders BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS allow_berth_table BOOLEAN DEFAULT TRUE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS shared_table_mode BOOLEAN DEFAULT FALSE;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS staff_quota INTEGER DEFAULT 15;

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE categories ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  category_id TEXT,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  price_xof INTEGER NOT NULL DEFAULT 0,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  track_stock BOOLEAN NOT NULL DEFAULT FALSE,
  stock_quantity INTEGER NOT NULL DEFAULT 0,
  reserve_quantity INTEGER NOT NULL DEFAULT 0,
  unit_label TEXT NOT NULL DEFAULT 'unité',
  stock_visible BOOLEAN NOT NULL DEFAULT TRUE,
  stock_low_threshold INTEGER NOT NULL DEFAULT 5,
  stock_warning_threshold INTEGER NOT NULL DEFAULT 2,
  stock_low_message TEXT,
  stock_warning_message TEXT,
  stock_out_message TEXT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_xof INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_available BOOLEAN DEFAULT TRUE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS track_stock BOOLEAN DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_quantity INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS reserve_quantity INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit_label TEXT DEFAULT 'unité';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_visible BOOLEAN DEFAULT TRUE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_low_threshold INTEGER DEFAULT 5;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_warning_threshold INTEGER DEFAULT 2;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_low_message TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_warning_message TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_out_message TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS service_points (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  table_number INTEGER,
  label TEXT NOT NULL,
  zone TEXT,
  capacity INTEGER DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'free',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_user_id TEXT,
  opened_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE service_points ADD COLUMN IF NOT EXISTS table_number INTEGER;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS label TEXT;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS zone TEXT;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS capacity INTEGER DEFAULT 4;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'free';
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS assigned_user_id TEXT;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS qr_codes (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  service_point_id TEXT,
  kind TEXT NOT NULL DEFAULT 'table',
  public_code TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  scans_count INTEGER NOT NULL DEFAULT 0,
  last_scan_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT,
  revoke_reason TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS service_point_id TEXT;
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'table';
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS scans_count INTEGER DEFAULT 0;
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS last_scan_at TIMESTAMPTZ;
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS revoked_by TEXT;
ALTER TABLE qr_codes ADD COLUMN IF NOT EXISTS revoke_reason TEXT;

CREATE TABLE IF NOT EXISTS qr_scans (
  id TEXT PRIMARY KEY,
  qr_code_id TEXT NOT NULL,
  venue_id TEXT NOT NULL,
  service_point_id TEXT,
  visitor_hash TEXT NOT NULL,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  service_point_id TEXT,
  table_number INTEGER,
  table_label TEXT,
  order_code TEXT,
  order_number INTEGER,
  reference TEXT,
  tracking_token TEXT UNIQUE,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  subtotal_xof INTEGER NOT NULL DEFAULT 0,
  total_xof INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT,
  customer_phone TEXT,
  customer_note TEXT,
  accepted_by_user_id TEXT,
  acceptee_par TEXT,
  accepted_at TIMESTAMPTZ,
  served_by_user_id TEXT,
  servie_par TEXT,
  served_at TIMESTAMPTZ,
  cancelled_by_user_id TEXT,
  cancel_reason TEXT,
  cancelled_at TIMESTAMPTZ,
  refusal_reason TEXT,
  stock_deducted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_point_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS table_number INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS table_label TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_code TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_number INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS reference TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_token TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'unpaid';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS subtotal_xof INTEGER DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_xof INTEGER DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_note TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS accepted_by_user_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS acceptee_par TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS served_by_user_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS servie_par TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS served_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_by_user_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refusal_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_deducted BOOLEAN DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  product_id TEXT,
  product_name TEXT NOT NULL,
  unit_price_xof INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  line_total_xof INTEGER NOT NULL,
  is_unavailable BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  venue_id TEXT NOT NULL,
  status TEXT NOT NULL,
  actor_user_id TEXT,
  actor_label TEXT,
  source TEXT NOT NULL DEFAULT 'staff',
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_code TEXT,
  amount_xof INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash',
  status TEXT NOT NULL DEFAULT 'confirmed',
  confirmed_by_user_id TEXT,
  confirme_par TEXT,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reference TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS order_code TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS confirmed_by_user_id TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS confirme_par TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reference TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS note TEXT;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS venue_notifications (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'stock',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  read_by JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  campaign_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'merchants',
  target_venue_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  content_format TEXT NOT NULL DEFAULT 'text',
  image_url TEXT,
  video_url TEXT,
  link_url TEXT,
  cta_label TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  published_at TIMESTAMPTZ DEFAULT NOW(),
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id TEXT NOT NULL,
  reader_key TEXT NOT NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (announcement_id, reader_key)
);

CREATE TABLE IF NOT EXISTS announcement_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maintenance_windows (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_functions JSONB NOT NULL DEFAULT '["all"]'::jsonb,
  blocking BOOLEAN NOT NULL DEFAULT FALSE,
  panel JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'scheduled',
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maintenance_exemptions (
  maintenance_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  added_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (maintenance_id, user_id)
);

CREATE TABLE IF NOT EXISTS registration_requests (
  id TEXT PRIMARY KEY,
  venue_id TEXT,
  user_id TEXT,
  username TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  venue_type TEXT NOT NULL DEFAULT 'restaurant',
  city TEXT NOT NULL,
  address TEXT,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  logo_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  status_reason TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  venue_id TEXT,
  actor_user_id TEXT,
  actor_label TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
