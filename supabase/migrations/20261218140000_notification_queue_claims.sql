-- Reliable notification queue claims and retry support.
begin;

alter table public.notification_queue
  add column if not exists locked_at timestamptz;

create or replace function public.claim_notification_batch(p_limit integer default 20)
returns setof public.notification_queue
language plpgsql
security definer
set search_path = public
as $function$
begin
  return query
  with due as (
    select id
    from public.notification_queue
    where (
      status in ('pending','failed') and next_attempt_at <= now()
    ) or (
      status = 'processing' and locked_at < now() - interval '10 minutes'
    )
    order by next_attempt_at, created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  )
  update public.notification_queue q
  set status = 'processing',
      attempts = q.attempts + 1,
      locked_at = now(),
      last_error = null
  from due
  where q.id = due.id
  returning q.*;
end;
$function$;

revoke all on function public.claim_notification_batch(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_batch(integer) to service_role;

commit;
