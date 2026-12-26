-- =============================================================================
-- Sage Connect — Production Supabase (PostgreSQL) Schema + Strict Multi-Tenant RLS
-- =============================================================================
-- Recommended region for Uganda / East Africa + global reach:
--   eu-west-2 (London), eu-central-1 (Frankfurt), or af-south-1 (Cape Town)
--
-- How to apply:
--   1. Open your Supabase Dashboard -> SQL Editor -> New Query.
--   2. Paste this entire file and click Run.
--   3. Add SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VITE_SUPABASE_URL,
--      and VITE_SUPABASE_ANON_KEY to your AI Studio Secrets / .env file.
-- =============================================================================

create extension if not exists "pgcrypto";

-- Helper: auto-update updated_at columns
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. PROFILES
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text not null default 'Member',
  initials text not null default 'MB',
  color text not null default '#3b82f6',
  phone text,
  bio text,
  photo_url text,
  presence text not null default 'online' check (presence in ('online', 'away', 'busy', 'offline')),
  system_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. ORGANIZATIONS & MEMBERSHIPS (Strict Company Isolation Boundary)
-- -----------------------------------------------------------------------------
create table if not exists public.organizations (
  id text primary key default ('org_' || replace(gen_random_uuid()::text, '-', '')),
  name text not null,
  industry text not null default 'Business',
  description text not null default '',
  invite_code text unique not null,
  owner_uid uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_orgs_updated_at on public.organizations;
create trigger trg_orgs_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

create table if not exists public.org_members (
  org_id text not null references public.organizations(id) on delete cascade,
  user_uid uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'secretary', 'manager', 'member')),
  position text not null default 'Team Member',
  department text,
  joined_at timestamptz not null default now(),
  primary key (org_id, user_uid)
);

create index if not exists idx_org_members_user on public.org_members(user_uid);
create index if not exists idx_org_members_org_role on public.org_members(org_id, role);

-- Security-definer helpers to prevent recursive RLS lookups
create or replace function public.is_org_member(p_org_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.org_members
    where org_id = p_org_id and user_uid = auth.uid()
  );
$$;

create or replace function public.is_org_admin(p_org_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.org_members
    where org_id = p_org_id
      and user_uid = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

-- -----------------------------------------------------------------------------
-- 3. COMPANY WORKSPACE SNAPSHOT (Docs, Slides, Workbooks, Boards)
-- -----------------------------------------------------------------------------
create table if not exists public.company_workspaces (
  org_id text primary key references public.organizations(id) on delete cascade,
  documents jsonb not null default '[]'::jsonb,
  workbooks jsonb not null default '[]'::jsonb,
  boards jsonb not null default '[]'::jsonb,
  habits jsonb not null default '[]'::jsonb,
  learn_modules jsonb not null default '[]'::jsonb,
  quizzes jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_workspaces_updated_at on public.company_workspaces;
create trigger trg_workspaces_updated_at
  before update on public.company_workspaces
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. TASKS, EVENTS, ANNOUNCEMENTS, FINANCE
-- -----------------------------------------------------------------------------
create table if not exists public.org_tasks (
  id text primary key default ('tsk_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text not null references public.organizations(id) on delete cascade,
  board_id text,
  column_key text not null default 'todo' check (column_key in ('todo', 'in_progress', 'review', 'done')),
  title text not null,
  description text default '',
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  done boolean not null default false,
  progress integer not null default 0 check (progress between 0 and 100),
  due text not null default '',
  reminder_minutes integer,
  assignee_uid uuid references auth.users(id) on delete set null,
  assignee_name text not null default 'Unassigned',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_org_tasks_org_done on public.org_tasks(org_id, done);
create index if not exists idx_org_tasks_org_assignee on public.org_tasks(org_id, assignee_uid);

drop trigger if exists trg_tasks_updated_at on public.org_tasks;
create trigger trg_tasks_updated_at
  before update on public.org_tasks
  for each row execute function public.set_updated_at();

create table if not exists public.org_events (
  id text primary key default ('evt_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text not null references public.organizations(id) on delete cascade,
  title text not null,
  event_date text not null,
  start_time text,
  location text,
  description text default '',
  rsvp_member_ids jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_org_events_org_date on public.org_events(org_id, event_date);

create table if not exists public.org_announcements (
  id text primary key default ('ann_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text not null references public.organizations(id) on delete cascade,
  title text not null,
  message text not null,
  audience text default 'all',
  pinned boolean not null default false,
  author text not null,
  author_uid uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_org_announcements_org_created on public.org_announcements(org_id, created_at desc);

create table if not exists public.org_finance_entries (
  id text primary key default ('fin_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text not null references public.organizations(id) on delete cascade,
  label text not null,
  amount numeric(16, 2) not null check (amount >= 0),
  kind text not null check (kind in ('income', 'expense')),
  category text not null default 'General',
  client_name text,
  entry_date text not null,
  currency text not null default 'UGX',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_org_finance_org_date on public.org_finance_entries(org_id, entry_date desc);

-- -----------------------------------------------------------------------------
-- 5. COMPANY GROUPS & GROUP MESSAGES
-- -----------------------------------------------------------------------------
create table if not exists public.org_groups (
  id text primary key default ('grp_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text not null references public.organizations(id) on delete cascade,
  name text not null,
  topic text not null default '',
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  can_post text not null default 'all' check (can_post in ('all', 'admins_only')),
  can_invite text not null default 'all' check (can_invite in ('all', 'admins_only')),
  allow_media boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_org_groups_org on public.org_groups(org_id);

create table if not exists public.org_group_members (
  group_id text not null references public.org_groups(id) on delete cascade,
  org_id text not null references public.organizations(id) on delete cascade,
  user_uid uuid not null references auth.users(id) on delete cascade,
  is_admin boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_uid)
);

create table if not exists public.org_group_messages (
  id text primary key default ('gmsg_' || replace(gen_random_uuid()::text, '-', '')),
  group_id text not null references public.org_groups(id) on delete cascade,
  org_id text not null references public.organizations(id) on delete cascade,
  author_uid uuid references auth.users(id) on delete set null,
  author_name text not null,
  body text not null default '',
  attachment jsonb,
  reply_to_id text,
  reactions jsonb not null default '{}'::jsonb,
  pinned boolean not null default false,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);

create index if not exists idx_group_messages_group_time on public.org_group_messages(group_id, created_at asc);

-- -----------------------------------------------------------------------------
-- 6. PRIVATE 1-TO-1 DIRECT MESSAGES (Participant-Only Privacy)
-- -----------------------------------------------------------------------------
create table if not exists public.dm_threads (
  id text primary key,
  participant_a uuid not null references auth.users(id) on delete cascade,
  participant_b uuid not null references auth.users(id) on delete cascade,
  last_message_preview text not null default '',
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_dm_threads_participants on public.dm_threads(participant_a, participant_b);

create table if not exists public.dm_messages (
  id text primary key default ('dm_' || replace(gen_random_uuid()::text, '-', '')),
  thread_id text not null references public.dm_threads(id) on delete cascade,
  sender_uid uuid not null references auth.users(id) on delete cascade,
  recipient_uid uuid not null references auth.users(id) on delete cascade,
  body text not null default '',
  attachment jsonb,
  reply_to_id text,
  reactions jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);

create index if not exists idx_dm_messages_thread_time on public.dm_messages(thread_id, created_at asc);

-- -----------------------------------------------------------------------------
-- 7. CALL SESSIONS, ATTENDANCE & WEBRTC SIGNALING
-- -----------------------------------------------------------------------------
create table if not exists public.call_sessions (
  id text primary key default ('call_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text references public.organizations(id) on delete set null,
  caller_uid uuid not null references auth.users(id) on delete cascade,
  caller_name text not null,
  callee_uid uuid not null references auth.users(id) on delete cascade,
  callee_name text not null,
  mode text not null check (mode in ('audio', 'video')),
  status text not null check (status in ('ringing', 'active', 'ended', 'declined', 'missed')),
  was_answered boolean not null default false,
  offer jsonb,
  answer jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_call_sessions_org_time on public.call_sessions(org_id, started_at desc);
create index if not exists idx_call_sessions_caller on public.call_sessions(caller_uid, started_at desc);
create index if not exists idx_call_sessions_callee on public.call_sessions(callee_uid, started_at desc);

create table if not exists public.call_ice_candidates (
  id uuid primary key default gen_random_uuid(),
  call_id text not null references public.call_sessions(id) on delete cascade,
  sender_uid uuid not null references auth.users(id) on delete cascade,
  candidate jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_call_ice_call_id on public.call_ice_candidates(call_id, created_at asc);

-- -----------------------------------------------------------------------------
-- 8. SAVED CONTACTS, LIVE LOCATIONS, NOTIFICATIONS & REPORTS
-- -----------------------------------------------------------------------------
create table if not exists public.saved_contacts (
  id text primary key default ('ct_' || replace(gen_random_uuid()::text, '-', '')),
  owner_uid uuid not null references auth.users(id) on delete cascade,
  name text not null,
  phone text,
  email text,
  notes text,
  linked_uid uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_saved_contacts_owner on public.saved_contacts(owner_uid);

create table if not exists public.live_locations (
  user_uid uuid primary key references auth.users(id) on delete cascade,
  org_id text references public.organizations(id) on delete set null,
  display_name text not null,
  initials text not null,
  color text not null default '#3b82f6',
  lat double precision not null,
  lng double precision not null,
  accuracy double precision,
  system_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id text primary key default ('ntf_' || replace(gen_random_uuid()::text, '-', '')),
  user_uid uuid not null references auth.users(id) on delete cascade,
  org_id text references public.organizations(id) on delete cascade,
  title text not null,
  body text not null,
  read boolean not null default false,
  target_modal text,
  peer_id text,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_read on public.notifications(user_uid, read, created_at desc);

create table if not exists public.message_reports (
  id text primary key default ('rep_' || replace(gen_random_uuid()::text, '-', '')),
  org_id text not null references public.organizations(id) on delete cascade,
  context_type text not null check (context_type in ('dm', 'group')),
  context_id text not null,
  message_id text not null,
  excerpt text not null default '',
  reported_member_id text,
  reporter_uid uuid not null references auth.users(id) on delete cascade,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);

-- =============================================================================
-- ROW LEVEL SECURITY (STRICT SINGLE-COMPANY & PRIVATE DATA ISOLATION)
-- =============================================================================
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.org_members enable row level security;
alter table public.company_workspaces enable row level security;
alter table public.org_tasks enable row level security;
alter table public.org_events enable row level security;
alter table public.org_announcements enable row level security;
alter table public.org_finance_entries enable row level security;
alter table public.org_groups enable row level security;
alter table public.org_group_members enable row level security;
alter table public.org_group_messages enable row level security;
alter table public.dm_threads enable row level security;
alter table public.dm_messages enable row level security;
alter table public.call_sessions enable row level security;
alter table public.call_ice_candidates enable row level security;
alter table public.saved_contacts enable row level security;
alter table public.live_locations enable row level security;
alter table public.notifications enable row level security;
alter table public.message_reports enable row level security;

-- Profiles: read self or teammates in shared orgs; edit self only
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.org_members m1
    join public.org_members m2 on m1.org_id = m2.org_id
    where m1.user_uid = auth.uid() and m2.user_uid = profiles.id
  )
);
drop policy if exists profiles_upsert_self on public.profiles;
create policy profiles_upsert_self on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());

-- Organizations: visible only to members or owner
drop policy if exists orgs_select on public.organizations;
create policy orgs_select on public.organizations for select using (public.is_org_member(id) or owner_uid = auth.uid());
drop policy if exists orgs_insert on public.organizations;
create policy orgs_insert on public.organizations for insert with check (owner_uid = auth.uid());
drop policy if exists orgs_update on public.organizations;
create policy orgs_update on public.organizations for update using (public.is_org_admin(id));

-- Org members: strictly within the same company
drop policy if exists org_members_select on public.org_members;
create policy org_members_select on public.org_members for select using (public.is_org_member(org_id));
drop policy if exists org_members_insert_self_or_admin on public.org_members;
create policy org_members_insert_self_or_admin on public.org_members for insert with check (user_uid = auth.uid() or public.is_org_admin(org_id));
drop policy if exists org_members_update_admin on public.org_members;
create policy org_members_update_admin on public.org_members for update using (public.is_org_admin(org_id));
drop policy if exists org_members_delete_admin_or_self on public.org_members;
create policy org_members_delete_admin_or_self on public.org_members for delete using (user_uid = auth.uid() or public.is_org_admin(org_id));

-- Company workspaces, tasks, events, announcements, finance: strictly same company only
drop policy if exists workspaces_org_all on public.company_workspaces;
create policy workspaces_org_all on public.company_workspaces for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists tasks_org_all on public.org_tasks;
create policy tasks_org_all on public.org_tasks for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists events_org_all on public.org_events;
create policy events_org_all on public.org_events for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists announcements_org_all on public.org_announcements;
create policy announcements_org_all on public.org_announcements for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists finance_org_all on public.org_finance_entries;
create policy finance_org_all on public.org_finance_entries for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

-- Groups & group messages: strictly same company only
drop policy if exists groups_org_all on public.org_groups;
create policy groups_org_all on public.org_groups for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists group_members_org_all on public.org_group_members;
create policy group_members_org_all on public.org_group_members for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists group_messages_org_all on public.org_group_messages;
create policy group_messages_org_all on public.org_group_messages for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

-- Private DMs: strictly participant A or participant B only
drop policy if exists dm_threads_participants on public.dm_threads;
create policy dm_threads_participants on public.dm_threads for all
  using (auth.uid() in (participant_a, participant_b))
  with check (auth.uid() in (participant_a, participant_b));

drop policy if exists dm_messages_participants on public.dm_messages;
create policy dm_messages_participants on public.dm_messages for all
  using (auth.uid() in (sender_uid, recipient_uid))
  with check (auth.uid() = sender_uid);

-- Calls & WebRTC ICE: strictly caller or callee
drop policy if exists calls_participants on public.call_sessions;
create policy calls_participants on public.call_sessions for all
  using (auth.uid() in (caller_uid, callee_uid))
  with check (auth.uid() in (caller_uid, callee_uid));

drop policy if exists call_ice_participants on public.call_ice_candidates;
create policy call_ice_participants on public.call_ice_candidates for all
  using (exists (
    select 1 from public.call_sessions c
    where c.id = call_ice_candidates.call_id
      and auth.uid() in (c.caller_uid, c.callee_uid)
  ))
  with check (sender_uid = auth.uid());

-- Contacts: strictly owner only
drop policy if exists contacts_owner on public.saved_contacts;
create policy contacts_owner on public.saved_contacts for all
  using (owner_uid = auth.uid())
  with check (owner_uid = auth.uid());

-- Live locations: visible only within the same company
drop policy if exists live_loc_select on public.live_locations;
create policy live_loc_select on public.live_locations for select using (
  user_uid = auth.uid() or (org_id is not null and public.is_org_member(org_id))
);
drop policy if exists live_loc_write_self on public.live_locations;
create policy live_loc_write_self on public.live_locations for all
  using (user_uid = auth.uid())
  with check (user_uid = auth.uid());

-- Notifications: strictly owner only
drop policy if exists notifications_owner on public.notifications;
create policy notifications_owner on public.notifications for all
  using (user_uid = auth.uid())
  with check (user_uid = auth.uid());

-- Reports: members can file, admins can view & resolve inside their company
drop policy if exists reports_insert on public.message_reports;
create policy reports_insert on public.message_reports for insert
  with check (public.is_org_member(org_id) and reporter_uid = auth.uid());
drop policy if exists reports_admin_manage on public.message_reports;
create policy reports_admin_manage on public.message_reports for select using (public.is_org_admin(org_id));
create policy reports_admin_update on public.message_reports for update using (public.is_org_admin(org_id));

-- -----------------------------------------------------------------------------
-- 9. SECRET ACCOUNT ID CREDENTIALS & VACANCY APPLICATIONS (BACKEND-ONLY)
-- -----------------------------------------------------------------------------
-- Allows password login using a secret Account ID (e.g., SC-2026-483921) with
-- NO mandatory email or phone number. RLS is enabled with NO client policies
-- so ONLY the trusted backend server (service role) can verify or create hashes.
create table if not exists public.account_credentials (
  account_id text primary key,
  user_uid uuid not null references public.profiles(id) on delete cascade,
  org_id text not null references public.organizations(id) on delete cascade,
  password_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_account_creds_org on public.account_credentials(org_id);
alter table public.account_credentials enable row level security;
-- Intentionally zero anon/authenticated policies: strictly server service-role only.

drop trigger if exists trg_account_creds_updated_at on public.account_credentials;
create trigger trg_account_creds_updated_at
  before update on public.account_credentials
  for each row execute function public.set_updated_at();

create table if not exists public.company_applications (
  id text primary key default ('APP-' || to_char(now(), 'YYYY') || '-' || lpad((floor(random() * 9000 + 1000))::text, 4, '0')),
  org_id text not null references public.organizations(id) on delete cascade,
  applicant_uid uuid references public.profiles(id) on delete set null,
  applicant_account_id text,
  full_name text not null,
  position_applied text not null,
  phone text,
  email text,
  cover_letter text default '',
  status text not null default 'pending' check (status in ('pending', 'reviewing', 'accepted', 'declined')),
  created_at timestamptz not null default now()
);

create index if not exists idx_company_apps_org on public.company_applications(org_id, created_at desc);
alter table public.company_applications enable row level security;

drop policy if exists apps_admin_select on public.company_applications;
create policy apps_admin_select on public.company_applications for select using (public.is_org_admin(org_id));
drop policy if exists apps_admin_update on public.company_applications;
create policy apps_admin_update on public.company_applications for update using (public.is_org_admin(org_id));

-- =============================================================================
-- ENABLE SUPABASE REALTIME (Chats, Calls, Tasks, Finance, Live Locations)
-- =============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'org_tasks',
    'org_events',
    'org_announcements',
    'org_finance_entries',
    'org_group_messages',
    'dm_messages',
    'call_sessions',
    'call_ice_candidates',
    'live_locations',
    'notifications'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;
