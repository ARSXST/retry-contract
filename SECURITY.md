# Security Policy

## Safe usage

Retry Contract deliberately issues write requests. Run it only against an isolated test system you control, with disposable data and no external side effects (emails, webhooks, billing, or notifications).

Never supply production API keys, Supabase `service_role`/secret keys in client code, customer records, payment credentials, or private source code to examples, tests, or bug reports.

## Reporting a vulnerability

Report sensitive vulnerabilities using **GitHub Private Vulnerability Reporting** on this repository if enabled. Otherwise open a minimal issue asking for a private contact channel without posting exploit details or secrets.

## Supported versions

| Version | Supported |
| --- | --- |
| `0.2.x` | Yes |
| `0.1.x` | Security fixes only |
