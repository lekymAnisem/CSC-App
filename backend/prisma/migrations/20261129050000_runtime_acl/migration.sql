-- A dedicated runtime role exists on the K3s deployment, and is optional in development.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'examdesk_app') THEN
    REVOKE ALL ON "_prisma_migrations" FROM examdesk_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "Audit" FROM examdesk_app;
  END IF;
END $$;
