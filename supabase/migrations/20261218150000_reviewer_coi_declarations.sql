-- Every assigned reviewer must explicitly declare no conflict or disclose a conflict
-- before the manuscript content is displayed or a review report can be submitted.
begin;

create table if not exists public.reviewer_coi_declarations (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references public.manuscripts(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete restrict,
  round_number smallint not null check (round_number > 0),
  outcome text not null check (outcome in ('no_conflict','conflict')),
  reason text,
  declared_at timestamptz not null default now(),
  unique(manuscript_id, reviewer_id, round_number),
  check (
    (outcome = 'no_conflict' and reason is null)
    or (outcome = 'conflict' and length(trim(coalesce(reason,''))) between 30 and 5000)
  )
);

alter table public.reviewer_coi_declarations enable row level security;

create policy "reviewer_coi_declarations_read_self_admin" on public.reviewer_coi_declarations
for select to authenticated
using (reviewer_id = auth.uid() or public.is_admin());

revoke all on public.reviewer_coi_declarations from anon, authenticated;
revoke insert on public.reviewer_conflicts from anon, authenticated;
grant select on public.reviewer_coi_declarations, public.reviewer_conflicts to authenticated;

create or replace function public.declare_reviewer_conflict(
  p_manuscript_id uuid,
  p_round_number smallint,
  p_outcome text,
  p_reason text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $function$
declare
  declaration_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  if p_outcome not in ('no_conflict','conflict') then
    raise exception 'Select either no conflict or disclose a conflict.';
  end if;
  if not exists(
    select 1
    from public.profiles p
    join public.reviewer_assignments a on a.reviewer_id = p.id
    join public.manuscripts m on m.id = a.manuscript_id
    where p.id = auth.uid()
      and p.role = 'reviewer'
      and p.approval_status = 'approved'
      and a.manuscript_id = p_manuscript_id
      and a.round_number = p_round_number
      and a.round_number = (
        select max(current_round.round_number)
        from public.reviewer_assignments current_round
        where current_round.manuscript_id = p_manuscript_id
      )
      and m.status = 'Under Review'
  ) then
    raise exception 'You are not an active reviewer for this manuscript round.';
  end if;
  if exists(
    select 1 from public.reviews
    where manuscript_id = p_manuscript_id
      and reviewer_id = auth.uid()
      and round_number = p_round_number
  ) then
    raise exception 'A conflict declaration cannot be changed after a review has been submitted.';
  end if;

  insert into public.reviewer_coi_declarations(
    manuscript_id, reviewer_id, round_number, outcome, reason
  ) values (
    p_manuscript_id, auth.uid(), p_round_number, p_outcome,
    case when p_outcome = 'conflict' then trim(p_reason) else null end
  ) returning id into declaration_id;

  if p_outcome = 'conflict' then
    insert into public.reviewer_conflicts(manuscript_id, reviewer_id, round_number, reason)
    values (p_manuscript_id, auth.uid(), p_round_number, trim(p_reason));
  end if;

  insert into public.manuscript_events(manuscript_id, actor_id, event_type, details)
  values (
    p_manuscript_id, auth.uid(), 'reviewer_coi_declared',
    jsonb_build_object('round_number', p_round_number, 'outcome', p_outcome)
  );
  return declaration_id;
end;
$function$;

revoke all on function public.declare_reviewer_conflict(uuid, smallint, text, text) from public, anon;
grant execute on function public.declare_reviewer_conflict(uuid, smallint, text, text) to authenticated;

-- Reviews are accepted only after a recorded no-conflict declaration for the same round.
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
  and exists (
    select 1 from public.reviewer_coi_declarations d
    where d.manuscript_id = reviews.manuscript_id
      and d.reviewer_id = auth.uid()
      and d.round_number = reviews.round_number
      and d.outcome = 'no_conflict'
  )
  and not exists (
    select 1 from public.reviewer_conflicts c
    where c.manuscript_id = reviews.manuscript_id
      and c.reviewer_id = auth.uid()
  )
);
commit;
