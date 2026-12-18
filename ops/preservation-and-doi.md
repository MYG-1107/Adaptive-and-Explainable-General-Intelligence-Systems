# AEGIS digital preservation and DOI operations

## Offline preservation snapshot

Run:

```bash
python scripts/build-preservation-package.py --output dist/aegis-preservation.zip
```

To include published PDFs already exported by the publisher:

```bash
python scripts/build-preservation-package.py \
  --pdf-directory ./approved-published-pdfs \
  --output dist/aegis-preservation.zip
```

The package includes public pages, article landing pages, site assets, package metadata and SHA-256 checksums. It deliberately excludes Supabase data, private manuscripts, reviewer reports, credentials and unpublished files.

**This is an offline export only.** It is not evidence of enrolment in PKP Preservation Network, CLOCKSS, LOCKSS, Portico or another independent archive. The publisher must select and contract/enrol with a preservation provider, confirm the provider's coverage and deposit process, and periodically test retrieval.

## ISSN and DOI prerequisites

The publisher must obtain and verify at least one ISSN and display it consistently on the journal website. Do not use generated or provisional numbers as if they were registered.

To register article DOIs, SITER Academy must become a Crossref member or arrange registration through an authorised sponsoring member. Crossref states that organisations must be members to create DOI records. Membership, the DOI prefix, the depositor credentials, any annual/record fees and the responsible metadata steward must be confirmed by the publisher first.

The article landing-page generator supports an approved DOI value in the article metadata. It does not mint or register a DOI. Never place a DOI on a public article page unless the identifier has been successfully registered and resolves to that article's active landing page.

For Crossref, use the official [Journals and Articles Markup Guide](https://www.crossref.org/documentation/schema-library/markup-guide-record-types/journals-and-articles/) and [membership information](https://www.crossref.org/membership/). Check the current deposit schema and account requirements before sending production XML.
