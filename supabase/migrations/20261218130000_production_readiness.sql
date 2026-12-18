-- AEGIS production-readiness migration.
-- Apply AFTER the existing supabase/schema.sql baseline using Supabase CLI:
--   supabase db push
-- This migration deliberately does not invent credentials, ISSN, DOI prefix, or board appointments.

begin;

-- 1. Immutable version history, explicit scan state, COI, history and audit records.
alter table public.manuscript_versions
  add column if not exists scan_status text not null default 'pending'
  check (scan_status in ('pending','clean','rejected','scan_unavailable'));

with ranked as (
  select id, row_number() over (
    partition by manuscript_id order by version_number desc, created_at desc, id desc
  ) as position
  from public.manuscript_versions
)
update public.manuscript_versions v
set is_current = (ranked.position = 1)
from ranked
where ranked.id = v.id;

create unique index if not exists manuscript_versions_one_current_per_manuscript
  on public.manuscript_versions(manuscript_id)
  where is_current;

alter table public.published_articles
  add column if not exists is_published boolean not null default true;
-- Existing published article rows remain visible; new records are always created explicitly
-- with is_published=true only by the publication transaction below.

create table if not exists public.reviewer_conflicts (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete restrict,
  round_number smallint not null check (round_number > 0),
  reason text not null check (length(trim(reason)) between 30 and 5000),
  declared_at timestamptz not null default now(),
  unique (manuscript_id, reviewer_id, round_number)
);
create index if not exists reviewer_conflicts_manuscript_idx
  on public.reviewer_conflicts(manuscript_id, round_number);

create table if not exists public.manuscript_status_history (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  from_status public.manuscript_status,
  to_status public.manuscript_status not null,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists manuscript_status_history_idx
  on public.manuscript_status_history(manuscript_id, changed_at desc);

create table if not exists public.manuscript_events (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists manuscript_events_idx
  on public.manuscript_events(manuscript_id, created_at desc);

create table if not exists public.manuscript_revision_responses (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  manuscript_version_id uuid not null unique references public.manuscript_versions(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete restrict,
  response_text text not null check (length(trim(response_text)) between 50 and 20000),
  created_at timestamptz not null default now()
);

create table if not exists public.manuscript_file_scans (
  storage_path text primary key,
  uploaded_by uuid not null references public.profiles(id) on delete cascade,
  scan_status text not null check (scan_status in ('clean','rejected','scan_unavailable')),
  scanner_name text not null,
  scanner_version text,
  sha256 text not null,
  metadata_sanitized boolean not null default false,
  findings jsonb not null default '[]'::jsonb,
  scanned_at timestamptz not null default now()
);

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_table text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log(created_at desc);
create index if not exists admin_audit_log_actor_idx
  on public.admin_audit_log(actor_id, created_at desc);

create table if not exists public.notification_queue (
  id uuid primary key default gen_random_uuid(),
  notification_type text not null,
  recipient_email text not null,
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending','processing','sent','failed','dead_letter')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 6 check (max_attempts > 0),
  next_attempt_at timestamptz not null default now(),
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists notification_queue_due_idx
  on public.notification_queue(status, next_attempt_at)
  where status in ('pending','failed');

-- 2. Audit manuscript status changes centrally, including changes made by service-role functions.
create or replace function public.record_manuscript_status_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if tg_op = 'INSERT' then
    insert into public.manuscript_status_history(manuscript_id, from_status, to_status, changed_by)
    values (new.id, null, new.status, auth.uid());
  elsif old.status is distinct from new.status then
    insert into public.manuscript_status_history(manuscript_id, from_status, to_status, changed_by)
    values (new.id, old.status, new.status, auth.uid());
    new.updated_at := now();
  end if;
  return new;
end;
$function$;

drop trigger if exists manuscripts_status_history_aegis on public.manuscripts;
create trigger manuscripts_status_history_aegis
  before insert or update of status on public.manuscripts
  for each row execute function public.record_manuscript_status_history();

-- Existing records need an initial visible history entry.
insert into public.manuscript_status_history(manuscript_id, from_status, to_status, changed_at)
select m.id, null, m.status, m.submitted_at
from public.manuscripts m
where not exists (
  select 1 from public.manuscript_status_history h where h.manuscript_id = m.id
);

-- 3. A reviewer who declared a COI is no longer treated as having an active assignment.
create or replace function public.has_assignment(target_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select exists (
    select 1
    from public.reviewer_assignments a
    where a.manuscript_id = target_id
      and a.reviewer_id = auth.uid()
      and a.round_number = (
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id = target_id
      )
      and not exists (
        select 1 from public.reviewer_conflicts c
        where c.manuscript_id = target_id
          and c.reviewer_id = auth.uid()
      )
  );
$function$;

alter table public.reviewer_conflicts enable row level security;
alter table public.manuscript_status_history enable row level security;
alter table public.manuscript_events enable row level security;
alter table public.manuscript_revision_responses enable row level security;
alter table public.manuscript_file_scans enable row level security;
alter table public.admin_audit_log enable row level security;
alter table public.notification_queue enable row level security;

drop policy if exists "reviews_insert_assigned_reviewer" on public.reviews;
create policy "reviews_insert_assigned_reviewer" on public.reviews
for insert to authenticated
with check (
  reviewer_id = auth.uid()
  and public.has_assignment(manuscript_id)
  and exists (
    select 1 from public.reviewer_assignments a
    where a.manuscript_id = reviews.manuscript_id
      and a.reviewer_id = auth.uid()
      and a.round_number = reviews.round_number
      and a.round_number = (
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id = reviews.manuscript_id
      )
  )
  and exists (
    select 1 from public.manuscripts m
    where m.id = reviews.manuscript_id and m.status = 'Under Review'
  )
  and not exists (
    select 1 from public.reviewer_conflicts c
    where c.manuscript_id = reviews.manuscript_id
      and c.reviewer_id = auth.uid()
  )
  and exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'reviewer' and p.approval_status = 'approved'
  )
);

create policy "reviewer_conflicts_read_self_or_admin" on public.reviewer_conflicts
for select to authenticated
using (reviewer_id = auth.uid() or public.is_admin());

create policy "reviewer_conflicts_insert_current_assignment" on public.reviewer_conflicts
for insert to authenticated
with check (
  reviewer_id = auth.uid()
  and length(trim(reason)) >= 30
  and exists (
    select 1 from public.reviewer_assignments a
    join public.manuscripts m on m.id = a.manuscript_id
    where a.manuscript_id = reviewer_conflicts.manuscript_id
      and a.reviewer_id = auth.uid()
      and a.round_number = reviewer_conflicts.round_number
      and a.round_number = (
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id = reviewer_conflicts.manuscript_id
      )
      and m.status = 'Under Review'
  )
  and not exists (
    select 1 from public.reviews r
    where r.manuscript_id = reviewer_conflicts.manuscript_id
      and r.reviewer_id = auth.uid()
      and r.round_number = reviewer_conflicts.round_number
  )
);

create policy "manuscript_status_history_read_owner_editor" on public.manuscript_status_history
for select to authenticated
using (public.is_admin() or public.owns_manuscript(manuscript_id));

create policy "manuscript_events_read_owner_editor" on public.manuscript_events
for select to authenticated
using (
  public.is_admin()
  or public.owns_manuscript(manuscript_id)
  or public.has_assignment(manuscript_id)
);

create policy "revision_responses_read_owner_editor" on public.manuscript_revision_responses
for select to authenticated
using (
  public.is_admin()
  or author_id = auth.uid()
  or public.has_assignment(manuscript_id)
);

create policy "revision_responses_insert_author" on public.manuscript_revision_responses
for insert to authenticated
with check (author_id = auth.uid() and public.owns_manuscript(manuscript_id));

create policy "admin_audit_log_read_admin" on public.admin_audit_log
for select to authenticated using (public.is_admin());

create policy "notification_queue_read_admin" on public.notification_queue
for select to authenticated using (public.is_admin());

-- File-scan decisions, audit rows and queue updates are service-role-only.
revoke all on public.manuscript_file_scans from anon, authenticated;
revoke insert, update, delete on public.admin_audit_log from anon, authenticated;
revoke insert, update, delete on public.notification_queue from anon, authenticated;
revoke insert, update, delete on public.manuscript_status_history from anon, authenticated;
revoke insert, update, delete on public.manuscript_events from anon, authenticated;
revoke update, delete on public.reviewer_conflicts from anon, authenticated;
revoke update, delete on public.manuscript_revision_responses from anon, authenticated;

grant select on public.reviewer_conflicts, public.manuscript_status_history,
  public.manuscript_events, public.manuscript_revision_responses,
  public.admin_audit_log, public.notification_queue to authenticated;
grant insert on public.reviewer_conflicts, public.manuscript_revision_responses to authenticated;
grant all on public.manuscript_file_scans to service_role;
grant insert, select on public.admin_audit_log, public.manuscript_events to service_role;
grant select, insert, update on public.notification_queue to service_role;
grant usage, select on sequence public.admin_audit_log_id_seq to service_role;

-- 4. Storage accepts a user-owned UUID path before the relational record exists.
-- This removes the old orphan-record-first submission ordering. The scanner function
-- writes a clean scan receipt before either relational submission RPC can succeed.
drop policy if exists "manuscript_pdf_author_upload" on storage.objects;
create policy "manuscript_pdf_author_upload" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'manuscripts'
  and (storage.foldername(name))[1] = auth.uid()::text
  and name ~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$')
  and (
    public.owns_manuscript(((storage.foldername(name))[2])::uuid)
    or not exists (
      select 1 from public.manuscripts m
      where m.id = ((storage.foldername(name))[2])::uuid
    )
  )
);

-- 5. Atomically create an initial manuscript only after its scanned PDF is in private storage.
create or replace function public.submit_manuscript_with_version(
  p_author_id uuid,
  p_manuscript_id uuid,
  p_version_id uuid,
  p_storage_path text,
  p_title text,
  p_abstract text,
  p_keywords text[],
  p_coauthors text default null,
  p_author_orcid text default null,
  p_author_affiliation text default null
) returns uuid
language plpgsql
security definer
set search_path = public, storage
as $function$
declare
  author_email text;
begin
  if auth.uid() is not null and auth.uid() <> p_author_id then
    raise exception 'Authenticated account does not match the manuscript author.';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_author_id and role = 'author' and approval_status = 'not_required'
  ) then
    raise exception 'An active author account is required.';
  end if;
  if length(trim(coalesce(p_title, ''))) < 8 or length(trim(coalesce(p_title, ''))) > 500 then
    raise exception 'Manuscript title must contain 8 to 500 characters.';
  end if;
  if length(trim(coalesce(p_abstract, ''))) < 80 or length(trim(coalesce(p_abstract, ''))) > 10000 then
    raise exception 'Abstract must contain 80 to 10,000 characters.';
  end if;
  if coalesce(cardinality(p_keywords), 0) = 0 or cardinality(p_keywords) > 20 then
    raise exception 'Provide between 1 and 20 keywords.';
  end if;
  if p_storage_path <> (p_author_id::text || '/' || p_manuscript_id::text || '/' || p_version_id::text || '.pdf') then
    raise exception 'Manuscript storage path does not match the authenticated owner and version.';
  end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id = 'manuscripts' and name = p_storage_path
  ) then
    raise exception 'Uploaded manuscript PDF was not found in private storage.';
  end if;
  if not exists (
    select 1 from public.manuscript_file_scans
    where storage_path = p_storage_path and uploaded_by = p_author_id and scan_status = 'clean'
      and metadata_sanitized = true
  ) then
    raise exception 'The manuscript PDF has not passed malware scanning and metadata sanitisation.';
  end if;
  if exists(select 1 from public.manuscripts where id = p_manuscript_id) then
    raise exception 'This manuscript identifier is already in use.';
  end if;

  select email into author_email from public.profiles where id = p_author_id;
  insert into public.manuscripts(id, title, abstract, keywords, status)
  values (p_manuscript_id, trim(p_title), trim(p_abstract), p_keywords, 'Submitted');

  insert into public.manuscript_private_details(
    manuscript_id, author_id, coauthors, author_orcid, author_affiliation, corresponding_email
  ) values (
    p_manuscript_id, p_author_id, nullif(trim(p_coauthors), ''),
    nullif(trim(p_author_orcid), ''), nullif(trim(p_author_affiliation), ''), author_email
  );

  insert into public.manuscript_versions(
    id, manuscript_id, version_number, storage_path, uploaded_by, is_current, scan_status
  ) values (p_version_id, p_manuscript_id, 1, p_storage_path, p_author_id, true, 'clean');

  insert into public.manuscript_events(manuscript_id, actor_id, event_type, details)
  values (p_manuscript_id, p_author_id, 'submission_created',
          jsonb_build_object('version_id', p_version_id, 'version_number', 1));

  return p_manuscript_id;
end;
$function$;

create or replace function public.submit_manuscript_revision(
  p_author_id uuid,
  p_manuscript_id uuid,
  p_version_id uuid,
  p_storage_path text,
  p_response_text text
) returns integer
language plpgsql
security definer
set search_path = public, storage
as $function$
declare
  next_version integer;
  current_status public.manuscript_status;
begin
  if auth.uid() is not null and auth.uid() <> p_author_id then
    raise exception 'Authenticated account does not match the manuscript author.';
  end if;
  if not public.owns_manuscript(p_manuscript_id)
    and not exists (
      select 1 from public.manuscript_private_details d
      where d.manuscript_id = p_manuscript_id and d.author_id = p_author_id
    ) then
    raise exception 'You do not own this manuscript.';
  end if;
  if not exists(select 1 from public.profiles where id = p_author_id and role = 'author') then
    raise exception 'An author account is required.';
  end if;
  if length(trim(coalesce(p_response_text, ''))) < 50 then
    raise exception 'Provide a point-by-point response of at least 50 characters.';
  end if;
  select status into current_status
  from public.manuscripts
  where id = p_manuscript_id
  for update;
  if not found or current_status <> 'Revisions Required' then
    raise exception 'This manuscript is not currently awaiting a revision.';
  end if;
  if p_storage_path <> (p_author_id::text || '/' || p_manuscript_id::text || '/' || p_version_id::text || '.pdf') then
    raise exception 'Revision storage path does not match the author, manuscript and version.';
  end if;
  if not exists(select 1 from storage.objects where bucket_id = 'manuscripts' and name = p_storage_path) then
    raise exception 'Uploaded revision PDF was not found.';
  end if;
  if not exists(select 1 from public.manuscript_file_scans where storage_path = p_storage_path
                and uploaded_by = p_author_id and scan_status = 'clean' and metadata_sanitized = true) then
    raise exception 'The revision PDF has not passed malware scanning and metadata sanitisation.';
  end if;

  select coalesce(max(version_number), 0) + 1 into next_version
  from public.manuscript_versions where manuscript_id = p_manuscript_id;

  update public.manuscript_versions
  set is_current = false
  where manuscript_id = p_manuscript_id and is_current;

  insert into public.manuscript_versions(
    id, manuscript_id, version_number, storage_path, uploaded_by, is_current, scan_status
  ) values (p_version_id, p_manuscript_id, next_version, p_storage_path, p_author_id, true, 'clean');

  insert into public.manuscript_revision_responses(
    manuscript_id, manuscript_version_id, author_id, response_text
  ) values (p_manuscript_id, p_version_id, p_author_id, trim(p_response_text));

  insert into public.manuscript_events(manuscript_id, actor_id, event_type, details)
  values (p_manuscript_id, p_author_id, 'revision_submitted',
          jsonb_build_object('version_id', p_version_id, 'version_number', next_version));

  return next_version;
end;
$function$;

-- 6. Assignment rounds are atomic and require two distinct, approved, non-conflicted reviewers.
create or replace function public.assign_reviewers_atomic(
  p_admin_id uuid,
  p_manuscript_id uuid,
  p_reviewer_ids uuid[]
) returns smallint
language plpgsql
security definer
set search_path = public
as $function$
declare
  next_round smallint;
  reviewer_count integer;
begin
  if not exists(select 1 from public.profiles where id = p_admin_id and role = 'admin') then
    raise exception 'Administrator access required.';
  end if;
  if coalesce(cardinality(p_reviewer_ids), 0) <> 2
    or p_reviewer_ids[1] = p_reviewer_ids[2] then
    raise exception 'Exactly two different independent reviewers must be selected.';
  end if;

  select count(*) into reviewer_count
  from public.profiles p
  where p.id = any(p_reviewer_ids)
    and p.role = 'reviewer'
    and p.approval_status = 'approved';
  if reviewer_count <> 2 then
    raise exception 'Both selected accounts must be active, approved reviewer accounts.';
  end if;

  if exists(
    select 1 from public.reviewer_conflicts c
    where c.manuscript_id = p_manuscript_id and c.reviewer_id = any(p_reviewer_ids)
  ) then
    raise exception 'A reviewer who has declared a conflict cannot be assigned to this manuscript.';
  end if;

  if not exists(
    select 1 from public.manuscripts m
    where m.id = p_manuscript_id
      and (
        m.status in ('Submitted', 'Revisions Required')
        or (
          m.status = 'Under Review'
          and exists (
            select 1 from public.reviewer_conflicts c
            where c.manuscript_id = m.id
              and c.round_number = (
                select max(a.round_number) from public.reviewer_assignments a
                where a.manuscript_id = m.id
              )
          )
        )
      )
    for update
  ) then
    raise exception 'A new review round can be opened only for a submitted or revised manuscript, or to replace a reviewer who declared a conflict.';
  end if;

  select (coalesce(max(round_number), 0) + 1)::smallint into next_round
  from public.reviewer_assignments where manuscript_id = p_manuscript_id;

  insert into public.reviewer_assignments(manuscript_id, reviewer_id, assigned_by, round_number)
  select p_manuscript_id, reviewer_id, p_admin_id, next_round
  from unnest(p_reviewer_ids) as reviewer_id;

  update public.manuscripts set status = 'Under Review' where id = p_manuscript_id;

  insert into public.manuscript_events(manuscript_id, actor_id, event_type, details)
  values (p_manuscript_id, p_admin_id, 'reviewers_assigned',
          jsonb_build_object('round_number', next_round, 'reviewer_count', 2));

  insert into public.admin_audit_log(actor_id, action, target_table, target_id, details)
  values (p_admin_id, 'assign_reviewers', 'manuscripts', p_manuscript_id::text,
          jsonb_build_object('round_number', next_round, 'reviewer_ids', p_reviewer_ids));

  return next_round;
end;
$function$;

-- 7. Editorial decision, status transition, audit record and notification enqueue are one transaction.
create or replace function public.record_editorial_decision_atomic(
  p_admin_id uuid,
  p_manuscript_id uuid,
  p_decision public.editorial_decision_type,
  p_author_message text,
  p_internal_notes text
) returns table(decision_id uuid, notification_id uuid)
language plpgsql
security definer
set search_path = public
as $function$
declare
  current_round smallint;
  current_reviewer_count integer;
  submitted_count integer;
  author_email text;
  author_name text;
begin
  if not exists(select 1 from public.profiles where id = p_admin_id and role = 'admin') then
    raise exception 'Administrator access required.';
  end if;
  if length(trim(coalesce(p_author_message, ''))) < 30 then
    raise exception 'The decision letter must contain at least 30 characters.';
  end if;
  if not exists(select 1 from public.manuscripts where id = p_manuscript_id and status = 'Under Review') then
    raise exception 'A final decision can be recorded only for a manuscript under review.';
  end if;

  select max(round_number) into current_round
  from public.reviewer_assignments where manuscript_id = p_manuscript_id;
  if current_round is null then raise exception 'No reviewer round exists for this manuscript.'; end if;

  select count(*) into current_reviewer_count
  from public.reviewer_assignments a
  where a.manuscript_id = p_manuscript_id and a.round_number = current_round
    and not exists (
      select 1 from public.reviewer_conflicts c
      where c.manuscript_id = a.manuscript_id
        and c.reviewer_id = a.reviewer_id
        and c.round_number = a.round_number
    );
  if current_reviewer_count < 2 then
    raise exception 'At least two independent, non-conflicted reviewers must be assigned in the current round.';
  end if;

  select count(*) into submitted_count
  from public.reviews r
  join public.reviewer_assignments a
    on a.manuscript_id = r.manuscript_id
   and a.reviewer_id = r.reviewer_id
   and a.round_number = r.round_number
  where r.manuscript_id = p_manuscript_id and r.round_number = current_round;
  if submitted_count <> current_reviewer_count then
    raise exception 'Every non-conflicted reviewer assigned in the current round must submit a review.';
  end if;

  select p.email, p.full_name into author_email, author_name
  from public.manuscript_private_details d
  join public.profiles p on p.id = d.author_id
  where d.manuscript_id = p_manuscript_id;
  if author_email is null then raise exception 'The corresponding author email is unavailable.'; end if;

  insert into public.editorial_decisions(
    manuscript_id, editor_id, decision, author_message, internal_notes
  ) values (
    p_manuscript_id, p_admin_id, p_decision, trim(p_author_message), nullif(trim(p_internal_notes), '')
  ) returning id into decision_id;

  update public.manuscripts set status = p_decision::text::public.manuscript_status where id = p_manuscript_id;

  insert into public.notification_queue(
    notification_type, recipient_email, payload
  ) values (
    'editorial_decision',
    author_email,
    jsonb_build_object(
      'decision_id', decision_id,
      'manuscript_id', p_manuscript_id,
      'author_name', coalesce(author_name, 'Author'),
      'decision', p_decision,
      'author_message', trim(p_author_message),
      'portal_url', 'https://aegis.siteracademynorge.no/portal/'
    )
  ) returning id into notification_id;

  insert into public.manuscript_events(manuscript_id, actor_id, event_type, details)
  values (p_manuscript_id, p_admin_id, 'editorial_decision_recorded',
          jsonb_build_object('decision_id', decision_id, 'decision', p_decision, 'round_number', current_round));

  insert into public.admin_audit_log(actor_id, action, target_table, target_id, details)
  values (p_admin_id, 'record_editorial_decision', 'manuscripts', p_manuscript_id::text,
          jsonb_build_object('decision_id', decision_id, 'decision', p_decision, 'notification_id', notification_id));

  return next;
end;
$function$;

-- 8. A publication is committed only after a no-overwrite public PDF and verified article page exist.
create or replace function public.publish_accepted_manuscript_atomic(
  p_admin_id uuid,
  p_manuscript_id uuid,
  p_version_id uuid,
  p_issue_id uuid,
  p_authors_display text,
  p_first_page text,
  p_last_page text,
  p_landing_path text,
  p_pdf_path text
) returns uuid
language plpgsql
security definer
set search_path = public, storage
as $function$
declare
  manuscript_row public.manuscripts%rowtype;
  issue_row public.issues%rowtype;
  volume_row public.volumes%rowtype;
  article_id uuid;
begin
  if not exists(select 1 from public.profiles where id = p_admin_id and role = 'admin') then
    raise exception 'Administrator access required.';
  end if;
  if p_landing_path !~ '^volumes/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/$' then
    raise exception 'Article landing path must be a clean directory URL under volumes/.';
  end if;
  if length(trim(coalesce(p_authors_display, ''))) = 0 then
    raise exception 'Published author names are required.';
  end if;
  select * into manuscript_row from public.manuscripts
  where id = p_manuscript_id and status = 'Accepted'
  for update;
  if not found then raise exception 'Only accepted manuscripts can be published.'; end if;

  select * into issue_row from public.issues where id = p_issue_id for update;
  if not found then raise exception 'Publication issue does not exist.'; end if;
  select * into volume_row from public.volumes where id = issue_row.volume_id for update;
  if not found then raise exception 'Publication volume does not exist.'; end if;

  if not exists(
    select 1 from public.manuscript_versions v
    where v.id = p_version_id and v.manuscript_id = p_manuscript_id
      and v.is_current = true and v.scan_status = 'clean'
  ) then
    raise exception 'Select the current, scanned-clean manuscript version.';
  end if;
  if not exists(
    select 1 from storage.objects
    where bucket_id = 'published-papers' and name = p_pdf_path
  ) then
    raise exception 'The final PDF must be uploaded before the publication transaction.';
  end if;
  if exists(
    select 1 from public.published_articles
    where manuscript_id = p_manuscript_id or landing_path = p_landing_path or pdf_path = p_pdf_path
  ) then
    raise exception 'A publication record already uses this manuscript, landing page or PDF path.';
  end if;

  insert into public.published_articles(
    manuscript_id, issue_id, title, authors_display, abstract, keywords,
    landing_path, pdf_path, first_page, last_page, publication_date, is_published
  ) values (
    p_manuscript_id, p_issue_id, manuscript_row.title, trim(p_authors_display),
    manuscript_row.abstract, manuscript_row.keywords, p_landing_path, p_pdf_path,
    p_first_page, p_last_page, current_date, true
  ) returning id into article_id;

  update public.issues set is_published = true, publication_date = current_date where id = p_issue_id;
  update public.volumes set is_published = true, publication_year = extract(year from current_date)::integer
  where id = issue_row.volume_id;
  update public.manuscripts set status = 'Published' where id = p_manuscript_id;

  insert into public.manuscript_events(manuscript_id, actor_id, event_type, details)
  values (p_manuscript_id, p_admin_id, 'article_published',
          jsonb_build_object('article_id', article_id, 'issue_id', p_issue_id,
                             'landing_path', p_landing_path, 'pdf_path', p_pdf_path));
  insert into public.admin_audit_log(actor_id, action, target_table, target_id, details)
  values (p_admin_id, 'publish_manuscript', 'published_articles', article_id::text,
          jsonb_build_object('manuscript_id', p_manuscript_id, 'issue_id', p_issue_id,
                             'landing_path', p_landing_path, 'pdf_path', p_pdf_path));

  return article_id;
end;
$function$;

-- 9. Correct public view: unpublished article rows must never leak through an issue that is already live.
create or replace view public.published_issues_public
with (security_barrier = true)
as
select i.id as issue_id, i.issue_number, i.issue_title, i.publication_date,
       v.volume_number, v.volume_title,
       coalesce(jsonb_agg(jsonb_build_object(
         'id', pa.id, 'title', pa.title, 'authors', pa.authors_display, 'abstract', pa.abstract,
         'landing_url', pa.landing_path, 'pdf_path', pa.pdf_path, 'doi', pa.doi, 'pages',
         case when pa.first_page is not null and pa.last_page is not null
              then pa.first_page || '–' || pa.last_page else null end,
         'publication_date', pa.publication_date
       ) order by pa.publication_date desc) filter (where pa.id is not null and pa.is_published), '[]'::jsonb) as articles
from public.issues i
join public.volumes v on v.id = i.volume_id
left join public.published_articles pa on pa.issue_id = i.id and pa.is_published = true
where i.is_published = true and v.is_published = true
group by i.id, v.id;

drop policy if exists "published_articles_public_read" on public.published_articles;
create policy "published_articles_public_read" on public.published_articles
for select to anon, authenticated
using (
  is_published = true
  and exists (
    select 1 from public.issues i join public.volumes v on v.id = i.volume_id
    where i.id = issue_id and i.is_published = true and v.is_published = true
  )
  or public.is_admin()
);

-- 10. Remove browser-side bypass paths; all state changes go through service RPCs.
revoke execute on function public.submit_manuscript(text,text,text[],text,text,text) from public, anon, authenticated;
revoke insert on public.manuscript_versions from authenticated;
revoke update on public.manuscript_versions from authenticated;
grant select on public.manuscript_versions to authenticated;

revoke all on function public.submit_manuscript_with_version(uuid,uuid,uuid,text,text,text,text[],text,text,text) from public, anon, authenticated;
revoke all on function public.submit_manuscript_revision(uuid,uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.assign_reviewers_atomic(uuid,uuid,uuid[]) from public, anon, authenticated;
revoke all on function public.record_editorial_decision_atomic(uuid,uuid,public.editorial_decision_type,text,text) from public, anon, authenticated;
revoke all on function public.publish_accepted_manuscript_atomic(uuid,uuid,uuid,uuid,text,text,text,text,text) from public, anon, authenticated;

grant execute on function public.submit_manuscript_with_version(uuid,uuid,uuid,text,text,text,text[],text,text,text) to service_role, authenticated;
grant execute on function public.submit_manuscript_revision(uuid,uuid,uuid,text,text) to service_role, authenticated;
grant execute on function public.assign_reviewers_atomic(uuid,uuid,uuid[]) to service_role;
grant execute on function public.record_editorial_decision_atomic(uuid,uuid,public.editorial_decision_type,text,text) to service_role;
grant execute on function public.publish_accepted_manuscript_atomic(uuid,uuid,uuid,uuid,text,text,text,text,text) to service_role;

-- Public PDFs are immutable from client sessions. Service-role publication code uses upload(upsert=false).
drop policy if exists "published_pdf_admin_update_delete" on storage.objects;
drop policy if exists "published_pdf_admin_upload" on storage.objects;
create policy "published_pdf_admin_upload_immutable" on storage.objects
for insert to authenticated
with check (bucket_id = 'published-papers' and public.is_admin());

-- Keep only service-role write access to manuscript scan receipts, workflow and audit records.
revoke insert, update, delete on public.reviewer_assignments from anon, authenticated;
revoke insert, update, delete on public.editorial_decisions from anon, authenticated;
revoke update, delete on public.manuscripts from anon, authenticated;
grant select on public.manuscripts, public.reviewer_assignments, public.reviews to authenticated;
grant select on public.admin_audit_log, public.notification_queue to authenticated;

commit;
