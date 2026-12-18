-- DOI registration is recorded only after an external Crossref deposit has succeeded.
begin;

create unique index if not exists published_articles_doi_unique
  on public.published_articles(doi)
  where doi is not null and length(trim(doi)) > 0;

insert into public.admin_audit_log(actor_id, action, target_table, target_id, details)
select null, 'doi_migration_installed', 'published_articles', null,
       jsonb_build_object('doi_uniqueness_enforced', true, 'external_registration_required', true)
where not exists (
  select 1 from public.admin_audit_log
  where action = 'doi_migration_installed'
);

commit;
