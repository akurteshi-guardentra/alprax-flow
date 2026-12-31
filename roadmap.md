# Agent integrations
- [x] Repair the existing OAuth MCP tools and consent return flow.
- [x] Add read-only browser tools for the Contacts page.
- [x] Extract the catalog and run checks: 10 focused tests passed; existing LoginForm suite has 2 unrelated failures.
- [x] Give assistants keys of their own that only read, instead of Supabase's OAuth server.
- [ ] Activate on the dev site: merging to develop deploys it (dev-backend.yml).
- [ ] Verify authenticated consent and real account reads: external Supabase has no managed browser test session; complete after deployment.