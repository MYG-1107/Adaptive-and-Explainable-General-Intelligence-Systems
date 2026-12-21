-- AEGIS workflow hardening migration: two-reviewer decisions, atomic workflow
-- transitions, conflict declarations and safe manuscript-version registration.
begin;
alter table public.reviews add column if not exists conflict_free_confirmed boolean;
do $migration$
begin
  if not exists(select 1 from pg_constraint where conname='reviews_conflict_free_confirmed_check') then
    alter table public.reviews add constraint reviews_conflict_free_confirmed_check
      check (conflict_free_confirmed is null or conflict_free_confirmed is true);
  end if;
end;
$migration$;

-- Normalise historical current-version flags before enforcing the one-current-version invariant.
with ranked_versions as (
  select id,
         row_number() over (
           partition by manuscript_id
           order by is_current desc, version_number desc, created_at desc, id desc
         ) as version_rank
  from public.manuscript_versions
)
update public.manuscript_versions mv
set is_current = (ranked_versions.version_rank = 1)
from ranked_versions
where mv.id = ranked_versions.id
  and mv.is_current is distinct from (ranked_versions.version_rank = 1);
create unique index if not exists manuscript_versions_one_current_idx
  on public.manuscript_versions(manuscript_id) where is_current = true;

-- Authors may clean up only unregistered orphan uploads; a recorded manuscript
-- version cannot be deleted by its owner, preserving reviewer access and audit history.
drop policy if exists "manuscript_pdf_owner_delete" on storage.objects;
create policy "manuscript_pdf_owner_delete" on storage.objects for delete to authenticated
using (
  bucket_id='manuscripts'
  and (storage.foldername(name))[1]=auth.uid()::text
  and public.owns_manuscript(((storage.foldername(name))[2])::uuid)
  and not exists(select 1 from public.manuscript_versions v where v.storage_path=name)
);

-- Keep author declarations in the private editorial record, separate from the
-- reviewer-facing manuscript table used for double-blind assessment.
alter table public.manuscript_private_details
  add column if not exists funding_statement text not null default 'Not supplied in legacy submission',
  add column if not exists competing_interests text not null default 'Not supplied in legacy submission',
  add column if not exists ethics_statement text not null default 'Not supplied in legacy submission',
  add column if not exists data_availability text not null default 'Not supplied in legacy submission',
  add column if not exists ai_use_statement text not null default 'Not supplied in legacy submission',
  add column if not exists author_contributions text not null default 'Not supplied in legacy submission';

-- Replace the earlier six-argument submission RPC. New submissions must include
-- all six declarations; legacy rows remain explicitly marked as not supplied.
drop function if exists public.submit_manuscript(text,text,text[],text,text,text);
create or replace function public.submit_manuscript(
  p_title text,
  p_abstract text,
  p_keywords text[],
  p_coauthors text default null,
  p_author_orcid text default null,
  p_author_affiliation text default null,
  p_declarations jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path = public
as $function$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if length(trim(coalesce(p_title,''))) < 8 then raise exception 'Please provide a descriptive manuscript title'; end if;
  if length(trim(coalesce(p_abstract,''))) < 80 then raise exception 'Abstract must contain at least 80 characters'; end if;
  if jsonb_typeof(coalesce(p_declarations,'{}'::jsonb)) <> 'object' then
    raise exception 'Editorial declarations must be supplied as an object';
  end if;
  if length(trim(coalesce(p_declarations->>'funding_statement',''))) < 5
     or length(trim(coalesce(p_declarations->>'competing_interests',''))) < 5
     or length(trim(coalesce(p_declarations->>'ethics_statement',''))) < 5
     or length(trim(coalesce(p_declarations->>'data_availability',''))) < 5
     or length(trim(coalesce(p_declarations->>'ai_use_statement',''))) < 5
     or length(trim(coalesce(p_declarations->>'author_contributions',''))) < 5 then
    raise exception 'Complete every funding, conflict, ethics, data, AI-use and author-contribution declaration';
  end if;
  if not exists(select 1 from public.profiles where id=auth.uid() and role='author') then
    raise exception 'Only author accounts can submit manuscripts';
  end if;
  insert into public.manuscripts(title,abstract,keywords,status)
  values(trim(p_title),trim(p_abstract),coalesce(p_keywords,'{}'),'Submitted') returning id into new_id;
  insert into public.manuscript_private_details(
    manuscript_id,author_id,coauthors,author_orcid,author_affiliation,corresponding_email,
    funding_statement,competing_interests,ethics_statement,data_availability,ai_use_statement,author_contributions
  )
  select new_id,auth.uid(),p_coauthors,p_author_orcid,p_author_affiliation,email,
    trim(p_declarations->>'funding_statement'),
    trim(p_declarations->>'competing_interests'),
    trim(p_declarations->>'ethics_statement'),
    trim(p_declarations->>'data_availability'),
    trim(p_declarations->>'ai_use_statement'),
    trim(p_declarations->>'author_contributions')
  from public.profiles where id=auth.uid();
  return new_id;
end;
$function$;
revoke all on function public.submit_manuscript(text,text,text[],text,text,text,jsonb) from public,anon;
grant execute on function public.submit_manuscript(text,text,text[],text,text,text,jsonb) to authenticated;

-- Preserve legacy publication rows with explicit declarations-not-recorded markers.
alter table public.published_articles
  add column if not exists funding_statement text not null default 'Not supplied in legacy publication record',
  add column if not exists competing_interests text not null default 'Not supplied in legacy publication record',
  add column if not exists ethics_statement text not null default 'Not supplied in legacy publication record',
  add column if not exists data_availability text not null default 'Not supplied in legacy publication record',
  add column if not exists ai_use_statement text not null default 'Not supplied in legacy publication record',
  add column if not exists author_contributions text not null default 'Not supplied in legacy publication record';

drop policy if exists "reviews_insert_assigned_reviewer" on public.reviews;
create policy "reviews_insert_assigned_reviewer" on public.reviews for insert to authenticated
with check (
  reviewer_id=auth.uid()
  and conflict_free_confirmed is true
  and exists(
    select 1 from public.reviewer_assignments a
    where a.manuscript_id=reviews.manuscript_id
      and a.reviewer_id=auth.uid()
      and a.round_number=reviews.round_number
      and a.round_number=(
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id=reviews.manuscript_id
      )
  )
  and exists(select 1 from public.manuscripts m where m.id=reviews.manuscript_id and m.status='Under Review')
  and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='reviewer' and p.approval_status='approved')
);

-- Transactional editorial workflow RPCs. Administrative actions are invoked only
-- by authenticated Edge Functions using the service_role connection after the
-- caller's session and administrative profile have been verified.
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
  v_author_id uuid;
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

  select d.author_id into v_author_id
  from public.manuscript_private_details d
  where d.manuscript_id=p_manuscript_id;
  if v_author_id is null then raise exception 'Manuscript author record not found'; end if;

  insert into public.editorial_decisions(
    manuscript_id,editor_id,decision,author_message,internal_notes
  ) values (
    p_manuscript_id,p_admin_id,p_decision::public.editorial_decision_type,
    trim(p_author_message),nullif(trim(coalesce(p_internal_notes,'')),'')
  );

  update public.manuscripts
  set status=p_decision::public.manuscript_status,updated_at=now()
  where id=p_manuscript_id;
  return v_author_id;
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
     or lower(right(p_storage_path,4)) <> '.pdf' then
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
  private_row public.manuscript_private_details%rowtype;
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
    where id=p_version_id and manuscript_id=p_manuscript_id and is_current = true
  ) then raise exception 'Selected manuscript version not found'; end if;
  select * into issue_row from public.issues where id=p_issue_id for update;
  if not found then raise exception 'Publication issue not found'; end if;
  select * into private_row from public.manuscript_private_details where manuscript_id=p_manuscript_id;
  if not found then raise exception 'Private author disclosure record not found'; end if;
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
    landing_path,pdf_path,funding_statement,competing_interests,ethics_statement,
    data_availability,ai_use_statement,author_contributions,first_page,last_page,publication_date
  ) values (
    p_manuscript_id,p_issue_id,manuscript_row.title,trim(p_authors_display),
    manuscript_row.abstract,manuscript_row.keywords,
    trim(p_landing_path),trim(p_pdf_path),private_row.funding_statement,
    private_row.competing_interests,private_row.ethics_statement,private_row.data_availability,
    private_row.ai_use_statement,private_row.author_contributions,
    nullif(trim(coalesce(p_first_page,'')),''),nullif(trim(coalesce(p_last_page,'')),''),publication_day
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
revoke all on function public.register_manuscript_version_as_author(uuid,integer,text) from public,anon;
revoke all on function public.cancel_unfiled_submission_as_author(uuid) from public,anon;
grant execute on function public.register_manuscript_version_as_author(uuid,integer,text) to authenticated;
grant execute on function public.cancel_unfiled_submission_as_author(uuid) to authenticated;


-- Recreate the public archive view with the approved article-level declarations.
create or replace view public.published_issues_public
with (security_barrier = true)
as
select i.id as issue_id,i.issue_number,i.issue_title,i.publication_date,
       v.volume_number,v.volume_title,
       coalesce(jsonb_agg(jsonb_build_object(
         'id',pa.id,'title',pa.title,'authors',pa.authors_display,'abstract',pa.abstract,
         'landing_url',pa.landing_path,'pdf_path',pa.pdf_path,
         'funding_statement',pa.funding_statement,'competing_interests',pa.competing_interests,
         'ethics_statement',pa.ethics_statement,'data_availability',pa.data_availability,
         'ai_use_statement',pa.ai_use_statement,'author_contributions',pa.author_contributions,
         'pages',case when pa.first_page is not null and pa.last_page is not null then pa.first_page || '–' || pa.last_page else null end,
         'publication_date',pa.publication_date
       ) order by pa.publication_date desc) filter(where pa.id is not null),'[]'::jsonb) as articles
from public.issues i
join public.volumes v on v.id=i.volume_id
left join public.published_articles pa on pa.issue_id=i.id
where i.is_published=true and v.is_published=true
group by i.id,v.id;

commit;
