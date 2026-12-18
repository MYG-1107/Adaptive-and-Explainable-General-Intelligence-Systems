-- Baseline migration for a new AEGIS Supabase project.
-- Existing projects that already ran supabase/schema.sql must reconcile migration history before applying later migrations.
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
  and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='reviewer')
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
grant select,insert on public.manuscript_versions to authenticated;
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
