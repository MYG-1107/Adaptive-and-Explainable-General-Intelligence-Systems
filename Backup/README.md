# AEGIS full repository backup

This folder contains a full point-in-time snapshot of the repository's tracked files.

## Snapshot details

- Source repository: https://github.com/MYG-1107/Adaptive-and-Explainable-General-Intelligence-Systems
- Source branch: `main`
- Source commit: `d52294f3ad32e6246cdfe058884cd060e12c3ea3`
- Snapshot date: 21 December 2026
- Copied source files: 125 tracked files
- Snapshot location: `Backup/repository/`

## What's included

Every tracked file present in the source repository at the snapshot commit is copied into `Backup/repository/`, preserving its original relative path. This includes hidden repository configuration files, GitHub Actions workflows, all website pages and assets, images, documentation, Firebase and Supabase configuration/schema/rules/functions, the acknowledgement document, tests, and deployment files.

The `Backup/` directory itself is excluded from the source copy to prevent recursive backups. Git's internal `.git` database and untracked/local-only files are not part of the repository's tracked file tree and are therefore not copied.

## Original files

The active project files remain in their original locations. The backup is an additional archived copy; the website and application continue to use the original paths.

## Deployment

The GitHub Pages workflow excludes `Backup/` from its published site output. The archive is retained in the Git repository and is not intended to be served as public website content.
