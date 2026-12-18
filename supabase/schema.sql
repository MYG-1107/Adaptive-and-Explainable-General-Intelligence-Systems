-- AEGIS journal database schema
-- Run once in Supabase SQL Editor. Review the security notes in README.md before production launch.
begin;

create extension if not exists pgcrypto;

do $$ begin create type public.app_role as enum ('author','reviewer','editorial_applicant','editorial_board','admin'); exception when duplicate_object then null; end $$;
do $$ begin create type public.approval_status as enum ('not_required','pending_approval','approved','rejected'); exception when duplicate_object then null; end $$;
do $$ begin create type public.manuscript_status as enum ('Submitted','Under Review','Revisions Required','Accepted','Rejected','Published'); exception when duplicate_object then null; end $$;
do $$ begin create type public.review_recommendation as enum ('Accept','Minor Revisions','Major Revisions','Reject'); exception when duplicate_object then null; end $$;
do $$ begin create type public.editorial_decision_type as enum ('Accepted','Revisions Required','Rejected'); exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  academic_title text,
  affiliation text,
  country text,
  orcid text,
  research_specialization text,
  expertise_keywords text,
  role public.app_role not null default 'author',
  approval_status public.approval_status not null default 'not_required',
  public_profile boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  assigned_role public.app_role;
  assigned_approval public.approval_status;
begin
  if coalesce(new.raw_user_meta_data->>'application_type','') = 'editorial_applicant' then
    assigned_role := 'editorial_applicant';
    assigned_approval := 'pending_approval';
  elsif coalesce(new.raw_app_meta_data->>'role','') = 'reviewer' then
    assigned_role := 'reviewer';
    assigned_approval := 'approved';
  elsif coalesce(new.raw_app_meta_data->>'role','') = 'admin' then
    assigned_role := 'admin';
    assigned_approval := 'approved';
  elsif coalesce(new.raw_app_meta_data->>'role','') = 'editorial_board' then
    assigned_role := 'editorial_board';
    assigned_approval := 'approved';
  else
    assigned_role := 'author';
    assigned_approval := 'not_required';
  end if;

  insert into public.profiles (
    id,email,full_name,academic_title,affiliation,country,orcid,
    research_specialization,role,approval_status,public_profile
  ) values (
    new.id, coalesce(new.email,''), coalesce(new.raw_user_meta_data->>'full_name',''),
    new.raw_user_meta_data->>'academic_title', new.raw_user_meta_data->>'affiliation',
    new.raw_user_meta_data->>'country', new.raw_user_meta_data->>'orcid',
    new.raw_user_meta_data->>'research_specialization', assigned_role, assigned_approval, false
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_aegis on auth.users;
create trigger on_auth_user_created_aegis
after insert on auth.users for each row execute procedure public.handle_new_auth_user();

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public
as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
for each row execute procedure public.set_updated_at();

create table if not exists public.manuscripts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 8 and 500),
  abstract text not null check (length(abstract) between 80 and 10000),
  keywords text[] not null default '{}',
  status public.manuscript_status not null default 'Submitted',
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.manuscript_private_details (
  manuscript_id uuid primary key references public.manuscripts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete restrict,
  coauthors text,
  author_orcid text,
  author_affiliation text,
  corresponding_email text,
  created_at timestamptz not null default now()
);
create index if not exists manuscript_private_author_idx on public.manuscript_private_details(author_id);

create table if not exists public.manuscript_versions (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  version_number integer not null check (version_number > 0),
  storage_path text not null unique,
  uploaded_by uuid not null references public.profiles(id),
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  unique(manuscript_id,version_number)
);
create index if not exists manuscript_versions_manuscript_idx on public.manuscript_versions(manuscript_id,version_number desc);

create table if not exists public.reviewer_assignments (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete restrict,
  assigned_by uuid references public.profiles(id),
  assigned_at timestamptz not null default now(),
  due_at timestamptz,
  round_number smallint not null default 1 check (round_number > 0),
  unique(manuscript_id,reviewer_id,round_number)
);
create index if not exists reviewer_assignments_reviewer_idx on public.reviewer_assignments(reviewer_id);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete restrict,
  round_number smallint not null default 1 check (round_number > 0),
  recommendation public.review_recommendation not null,
  conflict_free_confirmed boolean check (conflict_free_confirmed is null or conflict_free_confirmed is true),
  confidential_comments text not null,
  author_comments text not null,
  score_originality smallint check (score_originality between 1 and 5),
  score_methodology smallint check (score_methodology between 1 and 5),
  score_clarity smallint check (score_clarity between 1 and 5),
  score_significance smallint check (score_significance between 1 and 5),
  submitted_at timestamptz not null default now(),
  unique(manuscript_id,reviewer_id,round_number)
);

create table if not exists public.editorial_decisions (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  editor_id uuid not null references public.profiles(id),
  decision public.editorial_decision_type not null,
  author_message text not null,
  internal_notes text,
  notified_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists editorial_decisions_manuscript_idx on public.editorial_decisions(manuscript_id,created_at desc);

create table if not exists public.volumes (
  id uuid primary key default gen_random_uuid(),
  volume_number integer not null unique check (volume_number > 0),
  volume_title text,
  publication_year integer,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.issues (
  id uuid primary key default gen_random_uuid(),
  volume_id uuid not null references public.volumes(id) on delete restrict,
  issue_number integer not null check (issue_number > 0),
  issue_title text,
  publication_date date,
  is_published boolean not null default false,
  unique(volume_id,issue_number)
);
create table if not exists public.published_articles (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid unique references public.manuscripts(id) on delete set null,
  issue_id uuid not null references public.issues(id) on delete restrict,
  title text not null,
  authors_display text not null,
  abstract text not null,
  keywords text[] not null default '{}',
  landing_path text not null unique,
  pdf_path text not null unique,
  first_page text,
  last_page text,
  doi text,
  publication_date date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists published_articles_issue_idx on public.published_articles(issue_id,publication_date desc);

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'::public.app_role); $$;

create or replace function public.owns_manuscript(target_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.manuscript_private_details d where d.manuscript_id = target_id and d.author_id = auth.uid()); $$;

create or replace function public.has_assignment(target_id uuid)
returns boolean language sql stable security definer set search_path = public
as $function$
select exists(
  select 1
  from public.reviewer_assignments a
  where a.manuscript_id = target_id
    and a.reviewer_id = auth.uid()
    and a.round_number = (
      select max(current_round.round_number)
      from public.reviewer_assignments current_round
      where current_round.manuscript_id = target_id
    )
);
$function$;

create or replace function public.submit_manuscript(
  p_title text, p_abstract text, p_keywords text[], p_coauthors text default null,
  p_author_orcid text default null, p_author_affiliation text default null
) returns uuid language plpgsql security definer set search_path = public
as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if length(trim(coalesce(p_title,''))) < 8 then raise exception 'Please provide a descriptive manuscript title'; end if;
  if length(trim(coalesce(p_abstract,''))) < 80 then raise exception 'Abstract must contain at least 80 characters'; end if;
  if not exists(select 1 from public.profiles where id=auth.uid() and role='author') then
    raise exception 'Only author accounts can submit manuscripts';
  end if;
  insert into public.manuscripts(title,abstract,keywords,status)
  values(trim(p_title),trim(p_abstract),coalesce(p_keywords,'{}'),'Submitted') returning id into new_id;
  insert into public.manuscript_private_details(manuscript_id,author_id,coauthors,author_orcid,author_affiliation,corresponding_email)
  select new_id, auth.uid(), p_coauthors, p_author_orcid, p_author_affiliation, email from public.profiles where id=auth.uid();
  return new_id;
end;
$$;

create or replace function public.assign_reviewers_as_admin(
  p_admin_id uuid, p_manuscript_id uuid, p_reviewer_ids uuid[]
) returns integer
language plpgsql security definer set search_path = public
as $function$
declare
  current_status public.manuscript_status;
  next_round integer;
begin
  if not exists(select 1 from public.profiles where id=p_admin_id and role='admin') then
    raise exception 'Administrator access required';
  end if;
  if coalesce(cardinality(p_reviewer_ids),0) <> 2
     or (select count(distinct reviewer_id) from unnest(p_reviewer_ids) as r(reviewer_id)) <> 2 then
    raise exception 'Exactly two different independent reviewers are required';
  end if;
  if exists(
    select 1 from unnest(p_reviewer_ids) as r(reviewer_id)
    left join public.profiles p on p.id=r.reviewer_id
    where p.id is null or p.role <> 'reviewer' or p.approval_status <> 'approved'
  ) then
    raise exception 'Both reviewers must be approved reviewer accounts';
  end if;

  select status into current_status
  from public.manuscripts where id=p_manuscript_id for update;
  if not found then raise exception 'Manuscript not found'; end if;
  if current_status not in ('Submitted','Revisions Required') then
    raise exception 'Reviewers can be assigned only to submitted or revised manuscripts';
  end if;

  select coalesce(max(round_number),0)+1 into next_round
  from public.reviewer_assignments where manuscript_id=p_manuscript_id;

  insert into public.reviewer_assignments(
    manuscript_id,reviewer_id,assigned_by,round_number
  )
  select p_manuscript_id,r.reviewer_id,p_admin_id,next_round
  from unnest(p_reviewer_ids) as r(reviewer_id);

  update public.manuscripts
  set status='Under Review',updated_at=now()
  where id=p_manuscript_id;
  return next_round;
end;
$function$;

create or replace function public.record_editorial_decision_as_admin(
  p_admin_id uuid,
  p_manuscript_id uuid,
  p_decision text,
  p_author_message text,
  p_internal_notes text default null
) returns uuid
language plpgsql security definer set search_path = public
as $function$
declare
  current_status public.manuscript_status;
  latest_round integer;
  reviewer_total integer;
  author_id uuid;
begin
  if not exists(select 1 from public.profiles where id=p_admin_id and role='admin') then
    raise exception 'Administrator access required';
  end if;
  if p_decision not in ('Accepted','Revisions Required','Rejected') then
    raise exception 'Invalid editorial decision';
  end if;
  if length(trim(coalesce(p_author_message,''))) < 30 then
    raise exception 'The decision letter must contain at least 30 characters';
  end if;

  select status into current_status
  from public.manuscripts where id=p_manuscript_id for update;
  if not found then raise exception 'Manuscript not found'; end if;
  if current_status <> 'Under Review' then
    raise exception 'A decision can be recorded only for a manuscript under review';
  end if;

  select max(round_number) into latest_round
  from public.reviewer_assignments where manuscript_id=p_manuscript_id;
  if latest_round is null then
    raise exception 'No reviewer round exists for this manuscript';
  end if;

  select count(distinct reviewer_id) into reviewer_total
  from public.reviewer_assignments
  where manuscript_id=p_manuscript_id and round_number=latest_round;
  if reviewer_total < 2 then
    raise exception 'At least two independent reviewers must be assigned in the current round';
  end if;

  if exists(
    select 1
    from public.reviewer_assignments a
    where a.manuscript_id=p_manuscript_id and a.round_number=latest_round
      and not exists(
        select 1 from public.reviews r
        where r.manuscript_id=a.manuscript_id
          and r.reviewer_id=a.reviewer_id
          and r.round_number=a.round_number
          and r.conflict_free_confirmed is true
      )
  ) then
    raise exception 'Every reviewer in the current round must submit a review and conflict declaration';
  end if;

  select author_id into author_id
  from public.manuscript_private_details
  where manuscript_id=p_manuscript_id;
  if author_id is null then raise exception 'Manuscript author record not found'; end if;

  insert into public.editorial_decisions(
    manuscript_id,editor_id,decision,author_message,internal_notes
  ) values (
    p_manuscript_id,p_admin_id,p_decision::public.editorial_decision_type,
    trim(p_author_message),nullif(trim(coalesce(p_internal_notes,'')),'')
  );

  update public.manuscripts
  set status=p_decision::public.manuscript_status,updated_at=now()
  where id=p_manuscript_id;
  return author_id;
end;
$function$;

create or replace function public.register_manuscript_version_as_author(
  p_manuscript_id uuid, p_version_number integer, p_storage_path text
) returns uuid
language plpgsql security definer set search_path = public
as $function$
declare
  current_status public.manuscript_status;
  expected_version integer;
  new_version_id uuid;
begin
  if auth.uid() is null or not public.owns_manuscript(p_manuscript_id) then
    raise exception 'You are not authorised to add a version to this manuscript';
  end if;
  if p_version_number is null or p_version_number < 1
     or p_storage_path is null
     or split_part(p_storage_path,'/',1) <> auth.uid()::text
     or split_part(p_storage_path,'/',2) <> p_manuscript_id::text
     or p_storage_path !~ '\\.pdf
with (security_barrier = true)
as select id,full_name,academic_title,affiliation,country,orcid,research_specialization
from public.profiles
where role='editorial_board' and approval_status='approved' and public_profile=true;

create or replace view public.author_review_feedback
with (security_barrier = true)
as
select r.id,r.manuscript_id,r.round_number,r.recommendation,r.author_comments,r.submitted_at
from public.reviews r
join public.manuscript_private_details d on d.manuscript_id=r.manuscript_id
where d.author_id=auth.uid()
  and exists(select 1 from public.editorial_decisions ed where ed.manuscript_id=r.manuscript_id);

create or replace view public.author_decisions
with (security_barrier = true)
as
select ed.id,ed.manuscript_id,ed.decision,ed.author_message,ed.created_at
from public.editorial_decisions ed
join public.manuscript_private_details d on d.manuscript_id=ed.manuscript_id
where d.author_id=auth.uid();

create or replace view public.published_issues_public
with (security_barrier = true)
as
select i.id as issue_id,i.issue_number,i.issue_title,i.publication_date,
       v.volume_number,v.volume_title,
       coalesce(jsonb_agg(jsonb_build_object(
         'id',pa.id,'title',pa.title,'authors',pa.authors_display,'abstract',pa.abstract,
         'landing_url',pa.landing_path,'pdf_path',pa.pdf_path,'pages',
         case when pa.first_page is not null and pa.last_page is not null then pa.first_page || '–' || pa.last_page else null end,
         'publication_date',pa.publication_date
       ) order by pa.publication_date desc) filter(where pa.id is not null),'[]'::jsonb) as articles
from public.issues i
join public.volumes v on v.id=i.volume_id
left join public.published_articles pa on pa.issue_id=i.id
where i.is_published=true and v.is_published=true
group by i.id,v.id;

alter table public.profiles enable row level security;
alter table public.manuscripts enable row level security;
alter table public.manuscript_private_details enable row level security;
alter table public.manuscript_versions enable row level security;
alter table public.reviewer_assignments enable row level security;
alter table public.reviews enable row level security;
alter table public.editorial_decisions enable row level security;
alter table public.volumes enable row level security;
alter table public.issues enable row level security;
alter table public.published_articles enable row level security;

create policy "profiles_read_self_or_admin" on public.profiles for select to authenticated using (id=auth.uid() or public.is_admin());
create policy "profiles_update_self_basic" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());

create policy "manuscripts_read_author_reviewer_admin" on public.manuscripts for select to authenticated
using (public.is_admin() or public.owns_manuscript(id) or public.has_assignment(id));
create policy "manuscripts_admin_update" on public.manuscripts for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "private_details_author_admin_read" on public.manuscript_private_details for select to authenticated
using (author_id=auth.uid() or public.is_admin());

create policy "versions_read_owner_reviewer_admin" on public.manuscript_versions for select to authenticated
using (public.is_admin() or public.owns_manuscript(manuscript_id) or public.has_assignment(manuscript_id));
create policy "versions_insert_author" on public.manuscript_versions for insert to authenticated
with check (uploaded_by=auth.uid() and public.owns_manuscript(manuscript_id));
create policy "versions_admin_update" on public.manuscript_versions for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "assignments_read_reviewer_admin" on public.reviewer_assignments for select to authenticated
using (reviewer_id=auth.uid() or public.is_admin());

create policy "reviews_read_reviewer_admin" on public.reviews for select to authenticated
using (reviewer_id=auth.uid() or public.is_admin());
create policy "reviews_insert_assigned_reviewer" on public.reviews for insert to authenticated
with check (
  reviewer_id=auth.uid()
  and conflict_free_confirmed is true
  and exists(
    select 1
    from public.reviewer_assignments a
    where a.manuscript_id=reviews.manuscript_id
      and a.reviewer_id=auth.uid()
      and a.round_number=reviews.round_number
      and a.round_number = (
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id=reviews.manuscript_id
      )
  )
  and exists(
    select 1 from public.manuscripts m
    where m.id=reviews.manuscript_id and m.status='Under Review'
  )
  and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='reviewer' and p.approval_status='approved')
);
create policy "reviews_admin_update" on public.reviews for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "decisions_admin_only" on public.editorial_decisions for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "volumes_public_read" on public.volumes for select to anon,authenticated using (is_published or public.is_admin());
create policy "volumes_admin_all" on public.volumes for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "issues_public_read" on public.issues for select to anon,authenticated using (is_published or public.is_admin());
create policy "issues_admin_all" on public.issues for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "published_articles_public_read" on public.published_articles for select to anon,authenticated
using (exists(select 1 from public.issues i join public.volumes v on v.id=i.volume_id where i.id=issue_id and i.is_published and v.is_published) or public.is_admin());
create policy "published_articles_admin_all" on public.published_articles for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- The portal may read only public board and author-safe feedback views. Private reviewer notes
-- are never exposed through the author feedback view.
grant usage on schema public to anon,authenticated;
grant select on public.editorial_board_public,public.published_issues_public to anon,authenticated;
grant select on public.author_review_feedback,public.author_decisions to authenticated;
grant select on public.profiles,public.manuscripts,public.manuscript_private_details,
  public.manuscript_versions,public.reviewer_assignments,public.reviews,public.volumes,
  public.issues,public.published_articles to authenticated;
revoke update on public.profiles from authenticated;
grant update(full_name,academic_title,affiliation,country,orcid,research_specialization,expertise_keywords) on public.profiles to authenticated;
grant select on public.manuscript_versions to authenticated;
grant select on public.manuscripts,public.manuscript_private_details,public.reviewer_assignments,public.reviews to authenticated;
-- INSERT privileges are paired with the RLS policies above: reviewers may insert only their assigned review,
-- while volume and issue creation is available only to profiles with the admin role.
grant insert on public.reviews to authenticated;
grant insert on public.volumes,public.issues to authenticated;
grant execute on function public.submit_manuscript(text,text,text[],text,text,text) to authenticated;
grant execute on function public.is_admin() to anon,authenticated;
grant execute on function public.owns_manuscript(uuid) to authenticated;
grant execute on function public.has_assignment(uuid) to authenticated;

-- Private manuscript PDFs are uploaded at {user_uuid}/{manuscript_uuid}/{version_uuid}.pdf.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('manuscripts','manuscripts',false,15728640,array['application/pdf'])
on conflict(id) do update set public=false,file_size_limit=15728640,allowed_mime_types=array['application/pdf'];
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('published-papers','published-papers',true,26214400,array['application/pdf'])
on conflict(id) do update set public=true,file_size_limit=26214400,allowed_mime_types=array['application/pdf'];

create policy "manuscript_pdf_author_upload" on storage.objects for insert to authenticated
with check (
  bucket_id='manuscripts'
  and (storage.foldername(name))[1]=auth.uid()::text
  and public.owns_manuscript(((storage.foldername(name))[2])::uuid)
);
create policy "manuscript_pdf_owner_reviewer_admin_read" on storage.objects for select to authenticated
using (
  bucket_id='manuscripts'
  and (
    public.is_admin()
    or ((storage.foldername(name))[1]=auth.uid()::text and public.owns_manuscript(((storage.foldername(name))[2])::uuid))
    or public.has_assignment(((storage.foldername(name))[2])::uuid)
  )
);
create policy "manuscript_pdf_owner_delete" on storage.objects for delete to authenticated
using (bucket_id='manuscripts' and (storage.foldername(name))[1]=auth.uid()::text and public.owns_manuscript(((storage.foldername(name))[2])::uuid));
create policy "published_pdf_public_read" on storage.objects for select to anon,authenticated
using (bucket_id='published-papers');
create policy "published_pdf_admin_upload" on storage.objects for insert to authenticated
with check (bucket_id='published-papers' and public.is_admin());
create policy "published_pdf_admin_update_delete" on storage.objects for all to authenticated
using (bucket_id='published-papers' and public.is_admin())
with check (bucket_id='published-papers' and public.is_admin());

commit;

-- FIRST ADMIN BOOTSTRAP (run manually after the initial admin has registered and verified their email):
-- update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data,'{}'::jsonb) || '{"role":"admin"}'::jsonb
-- where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL' limit 1);
-- update public.profiles set role='admin', approval_status='approved'
-- where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL' limit 1);
-- Keep the admin bootstrap SQL private; do not put credentials or service-role keys in the repository.
 then
    raise exception 'Invalid manuscript version details';
  end if;

  select status into current_status
  from public.manuscripts where id=p_manuscript_id for update;
  if not found or current_status not in ('Submitted','Revisions Required') then
    raise exception 'This manuscript is not open for a new file version';
  end if;
  select coalesce(max(version_number),0)+1 into expected_version
  from public.manuscript_versions where manuscript_id=p_manuscript_id;
  if p_version_number <> expected_version then
    raise exception 'The version number has changed. Refresh the manuscript and try again';
  end if;

  update public.manuscript_versions set is_current=false
  where manuscript_id=p_manuscript_id;
  insert into public.manuscript_versions(
    manuscript_id,version_number,storage_path,uploaded_by,is_current
  ) values (
    p_manuscript_id,p_version_number,p_storage_path,auth.uid(),true
  ) returning id into new_version_id;
  update public.manuscripts set updated_at=now() where id=p_manuscript_id;
  return new_version_id;
end;
$function$;

create or replace function public.cancel_unfiled_submission_as_author(p_manuscript_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $function$
declare removed integer;
begin
  if auth.uid() is null or not public.owns_manuscript(p_manuscript_id) then
    raise exception 'You are not authorised to cancel this submission';
  end if;
  delete from public.manuscripts m
  where m.id=p_manuscript_id
    and m.status='Submitted'
    and not exists(select 1 from public.manuscript_versions v where v.manuscript_id=m.id)
    and not exists(select 1 from public.reviewer_assignments a where a.manuscript_id=m.id);
  get diagnostics removed = row_count;
  return removed = 1;
end;
$function$;

create or replace function public.finalize_published_article_as_admin(
  p_admin_id uuid,
  p_manuscript_id uuid,
  p_version_id uuid,
  p_issue_id uuid,
  p_authors_display text,
  p_landing_path text,
  p_pdf_path text,
  p_first_page text default null,
  p_last_page text default null
) returns uuid
language plpgsql security definer set search_path = public
as $function$
declare
  manuscript_row public.manuscripts%rowtype;
  issue_row public.issues%rowtype;
  new_article_id uuid;
  publication_day date := current_date;
begin
  if not exists(select 1 from public.profiles where id=p_admin_id and role='admin') then
    raise exception 'Administrator access required';
  end if;
  select * into manuscript_row from public.manuscripts
  where id=p_manuscript_id for update;
  if not found or manuscript_row.status <> 'Accepted' then
    raise exception 'Only accepted manuscripts can be published';
  end if;
  if not exists(
    select 1 from public.manuscript_versions
    where id=p_version_id and manuscript_id=p_manuscript_id
  ) then raise exception 'Selected manuscript version not found'; end if;
  select * into issue_row from public.issues where id=p_issue_id for update;
  if not found then raise exception 'Publication issue not found'; end if;
  if nullif(trim(coalesce(p_authors_display,'')),'') is null
     or nullif(trim(coalesce(p_landing_path,'')),'') is null
     or nullif(trim(coalesce(p_pdf_path,'')),'') is null then
    raise exception 'Publication metadata is incomplete';
  end if;
  if exists(
    select 1 from public.published_articles
    where manuscript_id=p_manuscript_id
       or landing_path=p_landing_path
       or pdf_path=p_pdf_path
  ) then raise exception 'An article or publication path already exists'; end if;

  insert into public.published_articles(
    manuscript_id,issue_id,title,authors_display,abstract,keywords,
    landing_path,pdf_path,first_page,last_page,publication_date
  ) values (
    p_manuscript_id,p_issue_id,manuscript_row.title,trim(p_authors_display),
    manuscript_row.abstract,manuscript_row.keywords,
    trim(p_landing_path),trim(p_pdf_path),nullif(trim(coalesce(p_first_page,'')),''),
    nullif(trim(coalesce(p_last_page,'')),''),publication_day
  ) returning id into new_article_id;

  update public.manuscript_versions set is_current=false
  where manuscript_id=p_manuscript_id;
  update public.manuscript_versions set is_current=true
  where id=p_version_id;
  update public.issues set is_published=true,publication_date=publication_day
  where id=p_issue_id;
  update public.volumes set is_published=true,publication_year=extract(year from publication_day)::integer
  where id=issue_row.volume_id;
  update public.manuscripts set status='Published',updated_at=now()
  where id=p_manuscript_id;
  return new_article_id;
end;
$function$;

revoke all on function public.assign_reviewers_as_admin(uuid,uuid,uuid[]) from public,anon,authenticated;
revoke all on function public.record_editorial_decision_as_admin(uuid,uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.finalize_published_article_as_admin(uuid,uuid,uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.assign_reviewers_as_admin(uuid,uuid,uuid[]) to service_role;
grant execute on function public.record_editorial_decision_as_admin(uuid,uuid,text,text,text) to service_role;
grant execute on function public.finalize_published_article_as_admin(uuid,uuid,uuid,uuid,text,text,text,text,text) to service_role;
revoke insert on public.manuscript_versions from authenticated;
grant execute on function public.register_manuscript_version_as_author(uuid,integer,text) to authenticated;
grant execute on function public.cancel_unfiled_submission_as_author(uuid) to authenticated;

create or replace view public.editorial_board_public
with (security_barrier = true)
as select id,full_name,academic_title,affiliation,country,orcid,research_specialization
from public.profiles
where role='editorial_board' and approval_status='approved' and public_profile=true;

create or replace view public.author_review_feedback
with (security_barrier = true)
as
select r.id,r.manuscript_id,r.round_number,r.recommendation,r.author_comments,r.submitted_at
from public.reviews r
join public.manuscript_private_details d on d.manuscript_id=r.manuscript_id
where d.author_id=auth.uid()
  and exists(select 1 from public.editorial_decisions ed where ed.manuscript_id=r.manuscript_id);

create or replace view public.author_decisions
with (security_barrier = true)
as
select ed.id,ed.manuscript_id,ed.decision,ed.author_message,ed.created_at
from public.editorial_decisions ed
join public.manuscript_private_details d on d.manuscript_id=ed.manuscript_id
where d.author_id=auth.uid();

create or replace view public.published_issues_public
with (security_barrier = true)
as
select i.id as issue_id,i.issue_number,i.issue_title,i.publication_date,
       v.volume_number,v.volume_title,
       coalesce(jsonb_agg(jsonb_build_object(
         'id',pa.id,'title',pa.title,'authors',pa.authors_display,'abstract',pa.abstract,
         'landing_url',pa.landing_path,'pdf_path',pa.pdf_path,'pages',
         case when pa.first_page is not null and pa.last_page is not null then pa.first_page || '–' || pa.last_page else null end,
         'publication_date',pa.publication_date
       ) order by pa.publication_date desc) filter(where pa.id is not null),'[]'::jsonb) as articles
from public.issues i
join public.volumes v on v.id=i.volume_id
left join public.published_articles pa on pa.issue_id=i.id
where i.is_published=true and v.is_published=true
group by i.id,v.id;

alter table public.profiles enable row level security;
alter table public.manuscripts enable row level security;
alter table public.manuscript_private_details enable row level security;
alter table public.manuscript_versions enable row level security;
alter table public.reviewer_assignments enable row level security;
alter table public.reviews enable row level security;
alter table public.editorial_decisions enable row level security;
alter table public.volumes enable row level security;
alter table public.issues enable row level security;
alter table public.published_articles enable row level security;

create policy "profiles_read_self_or_admin" on public.profiles for select to authenticated using (id=auth.uid() or public.is_admin());
create policy "profiles_update_self_basic" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());

create policy "manuscripts_read_author_reviewer_admin" on public.manuscripts for select to authenticated
using (public.is_admin() or public.owns_manuscript(id) or public.has_assignment(id));
create policy "manuscripts_admin_update" on public.manuscripts for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "private_details_author_admin_read" on public.manuscript_private_details for select to authenticated
using (author_id=auth.uid() or public.is_admin());

create policy "versions_read_owner_reviewer_admin" on public.manuscript_versions for select to authenticated
using (public.is_admin() or public.owns_manuscript(manuscript_id) or public.has_assignment(manuscript_id));
create policy "versions_insert_author" on public.manuscript_versions for insert to authenticated
with check (uploaded_by=auth.uid() and public.owns_manuscript(manuscript_id));
create policy "versions_admin_update" on public.manuscript_versions for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "assignments_read_reviewer_admin" on public.reviewer_assignments for select to authenticated
using (reviewer_id=auth.uid() or public.is_admin());

create policy "reviews_read_reviewer_admin" on public.reviews for select to authenticated
using (reviewer_id=auth.uid() or public.is_admin());
create policy "reviews_insert_assigned_reviewer" on public.reviews for insert to authenticated
with check (
  reviewer_id=auth.uid()
  and conflict_free_confirmed is true
  and exists(
    select 1
    from public.reviewer_assignments a
    where a.manuscript_id=reviews.manuscript_id
      and a.reviewer_id=auth.uid()
      and a.round_number=reviews.round_number
      and a.round_number = (
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id=reviews.manuscript_id
      )
  )
  and exists(
    select 1 from public.manuscripts m
    where m.id=reviews.manuscript_id and m.status='Under Review'
  )
  and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='reviewer' and p.approval_status='approved')
);
create policy "reviews_admin_update" on public.reviews for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "decisions_admin_only" on public.editorial_decisions for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "volumes_public_read" on public.volumes for select to anon,authenticated using (is_published or public.is_admin());
create policy "volumes_admin_all" on public.volumes for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "issues_public_read" on public.issues for select to anon,authenticated using (is_published or public.is_admin());
create policy "issues_admin_all" on public.issues for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "published_articles_public_read" on public.published_articles for select to anon,authenticated
using (exists(select 1 from public.issues i join public.volumes v on v.id=i.volume_id where i.id=issue_id and i.is_published and v.is_published) or public.is_admin());
create policy "published_articles_admin_all" on public.published_articles for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- The portal may read only public board and author-safe feedback views. Private reviewer notes
-- are never exposed through the author feedback view.
grant usage on schema public to anon,authenticated;
grant select on public.editorial_board_public,public.published_issues_public to anon,authenticated;
grant select on public.author_review_feedback,public.author_decisions to authenticated;
grant select on public.profiles,public.manuscripts,public.manuscript_private_details,
  public.manuscript_versions,public.reviewer_assignments,public.reviews,public.volumes,
  public.issues,public.published_articles to authenticated;
revoke update on public.profiles from authenticated;
grant update(full_name,academic_title,affiliation,country,orcid,research_specialization,expertise_keywords) on public.profiles to authenticated;
grant select on public.manuscript_versions to authenticated;
grant select on public.manuscripts,public.manuscript_private_details,public.reviewer_assignments,public.reviews to authenticated;
-- INSERT privileges are paired with the RLS policies above: reviewers may insert only their assigned review,
-- while volume and issue creation is available only to profiles with the admin role.
grant insert on public.reviews to authenticated;
grant insert on public.volumes,public.issues to authenticated;
grant execute on function public.submit_manuscript(text,text,text[],text,text,text) to authenticated;
grant execute on function public.is_admin() to anon,authenticated;
grant execute on function public.owns_manuscript(uuid) to authenticated;
grant execute on function public.has_assignment(uuid) to authenticated;

-- Private manuscript PDFs are uploaded at {user_uuid}/{manuscript_uuid}/{version_uuid}.pdf.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('manuscripts','manuscripts',false,15728640,array['application/pdf'])
on conflict(id) do update set public=false,file_size_limit=15728640,allowed_mime_types=array['application/pdf'];
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('published-papers','published-papers',true,26214400,array['application/pdf'])
on conflict(id) do update set public=true,file_size_limit=26214400,allowed_mime_types=array['application/pdf'];

create policy "manuscript_pdf_author_upload" on storage.objects for insert to authenticated
with check (
  bucket_id='manuscripts'
  and (storage.foldername(name))[1]=auth.uid()::text
  and public.owns_manuscript(((storage.foldername(name))[2])::uuid)
);
create policy "manuscript_pdf_owner_reviewer_admin_read" on storage.objects for select to authenticated
using (
  bucket_id='manuscripts'
  and (
    public.is_admin()
    or ((storage.foldername(name))[1]=auth.uid()::text and public.owns_manuscript(((storage.foldername(name))[2])::uuid))
    or public.has_assignment(((storage.foldername(name))[2])::uuid)
  )
);
create policy "manuscript_pdf_owner_delete" on storage.objects for delete to authenticated
using (bucket_id='manuscripts' and (storage.foldername(name))[1]=auth.uid()::text and public.owns_manuscript(((storage.foldername(name))[2])::uuid));
create policy "published_pdf_public_read" on storage.objects for select to anon,authenticated
using (bucket_id='published-papers');
create policy "published_pdf_admin_upload" on storage.objects for insert to authenticated
with check (bucket_id='published-papers' and public.is_admin());
create policy "published_pdf_admin_update_delete" on storage.objects for all to authenticated
using (bucket_id='published-papers' and public.is_admin())
with check (bucket_id='published-papers' and public.is_admin());

commit;

-- FIRST ADMIN BOOTSTRAP (run manually after the initial admin has registered and verified their email):
-- update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data,'{}'::jsonb) || '{"role":"admin"}'::jsonb
-- where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL' limit 1);
-- update public.profiles set role='admin', approval_status='approved'
-- where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL' limit 1);
-- Keep the admin bootstrap SQL private; do not put credentials or service-role keys in the repository.
