create table if not exists users (
  id uuid primary key,
  display_name text not null,
  role text not null check (role in ('admin', 'member')),
  status text not null check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists spaces (
  id uuid primary key,
  owner_user_id uuid not null unique references users(id),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists access_keys (
  id uuid primary key,
  space_id uuid not null references spaces(id),
  user_id uuid not null references users(id),
  label text not null,
  key_hash text not null unique,
  status text not null check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  first_redeemed_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  replaced_by_key_id uuid
);

create unique index if not exists access_keys_one_active_per_user
  on access_keys (user_id) where status = 'active';

create table if not exists sessions (
  id uuid primary key,
  token_hash text not null unique,
  user_id uuid not null references users(id),
  space_id uuid not null references spaces(id),
  access_key_id uuid not null references access_keys(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists characters (
  id uuid primary key,
  space_id uuid not null references spaces(id),
  region text not null,
  slug text not null,
  display_name text not null,
  class_id text not null,
  spec_id text not null,
  ruleset text,
  current_snapshot_id uuid,
  sort_order integer not null default 0,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (space_id, region, slug),
  unique (id, space_id)
);

create table if not exists gear_snapshots (
  id uuid primary key,
  character_id uuid not null,
  space_id uuid not null,
  source text not null,
  captured_at timestamptz not null,
  source_updated_at timestamptz,
  character_data jsonb not null,
  gear jsonb not null,
  schema_version integer not null default 1,
  foreign key (character_id, space_id) references characters(id, space_id) on delete cascade
);

create table if not exists upgrade_lists (
  id uuid primary key,
  character_id uuid not null unique,
  space_id uuid not null,
  revision integer not null default 1,
  tiers jsonb not null,
  updated_at timestamptz not null default now(),
  foreign key (character_id, space_id) references characters(id, space_id) on delete cascade,
  unique (id, space_id)
);

create table if not exists upgrade_entries (
  id uuid primary key,
  list_id uuid not null,
  space_id uuid not null,
  item_id integer not null,
  variant jsonb,
  tier_id text not null,
  rank integer not null,
  dungeon_id text,
  dungeon_name text,
  source jsonb not null,
  slot text not null,
  note text not null default '',
  obtained boolean not null default false,
  hidden boolean not null default false,
  compare_slot text,
  paired_item_id integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (list_id, space_id) references upgrade_lists(id, space_id) on delete cascade
);

create table if not exists user_settings (
  user_id uuid primary key references users(id),
  schema_version integer not null default 1,
  settings jsonb not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists character_settings (
  character_id uuid primary key,
  space_id uuid not null,
  stat_profile_id text,
  weight_overrides jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  foreign key (character_id, space_id) references characters(id, space_id) on delete cascade
);

create table if not exists shared_items (
  cache_key text primary key,
  item_id integer not null,
  game text not null,
  locale text not null,
  variant_key text,
  name text not null,
  data jsonb not null,
  provider text not null,
  fetched_at timestamptz not null,
  expires_at timestamptz not null
);

create index if not exists shared_items_item_id on shared_items (item_id);
create index if not exists shared_items_name on shared_items (lower(name));

create table if not exists shared_sets (
  set_key text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists shared_catalog (
  id text primary key,
  kind text not null check (kind in ('dungeon', 'drop')),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists site_settings (
  id integer primary key check (id = 1),
  settings jsonb not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists rate_limits (
  bucket_key text primary key,
  window_start timestamptz not null,
  count integer not null,
  expires_at timestamptz not null
);

create table if not exists audit_log (
  id uuid primary key,
  actor_user_id uuid,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists app_meta (
  key text primary key,
  value jsonb not null
);

create table if not exists item_negatives (
  cache_key text primary key,
  expires_at timestamptz not null
);

create index if not exists characters_space on characters (space_id);
create index if not exists sessions_user on sessions (user_id);
create index if not exists gear_snapshots_character on gear_snapshots (character_id);
create index if not exists upgrade_entries_list on upgrade_entries (list_id);
