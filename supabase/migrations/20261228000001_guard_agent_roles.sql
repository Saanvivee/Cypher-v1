-- Cloud accounts cannot grant themselves supervisor or admin access.
-- Administrators can assign roles using the Supabase SQL editor or service role.
CREATE OR REPLACE FUNCTION public.cypher_guard_agent_role()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.role := 'agent';
    ELSIF NEW.role IS DISTINCT FROM OLD.role OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Only administrators may change agent roles or ownership';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS cypher_guard_agent_role ON public.agents;
CREATE TRIGGER cypher_guard_agent_role BEFORE INSERT OR UPDATE ON public.agents
FOR EACH ROW EXECUTE FUNCTION public.cypher_guard_agent_role();
CREATE UNIQUE INDEX IF NOT EXISTS cypher_agents_user_id_unique ON public.agents(user_id) WHERE user_id IS NOT NULL;
