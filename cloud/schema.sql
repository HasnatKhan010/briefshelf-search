create table if not exists spaces (
 id uuid primary key, owner uuid not null references accounts(id) on delete cascade,
 name text not null, created timestamptz not null default now()
);
create index if not exists spaces_owner on spaces(owner);
create table if not exists editors (
 space uuid references spaces(id) on delete cascade,
 member uuid references accounts(id) on delete cascade, primary key(space,member)
);
create index if not exists memberships on editors(member);
create table if not exists links (
 digest text primary key, space uuid references spaces(id) on delete cascade,
 expires timestamptz not null default now()+interval '24 hours', unique(space)
);
create table if not exists documents (
 space uuid references spaces(id) on delete cascade,
 app text not null, version integer not null, snapshot jsonb not null,
 author uuid references accounts(id) on delete set null,
 modified timestamptz not null default now(), primary key(space,app)
);
