create table if not exists shared_settings (
  id integer primary key check (id = 1),
  schema_version integer not null default 1,
  settings jsonb not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);

alter table characters drop constraint if exists characters_space_id_region_slug_key;

create index if not exists characters_region_slug on characters (region, slug);
