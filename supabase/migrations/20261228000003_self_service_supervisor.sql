-- Temporary self-service supervisor access for authenticated users.
-- Supervisors can access all records allowed by the existing supervisor policies.
CREATE OR REPLACE FUNCTION public.cypher_guard_agent_role()
RETURNS trigger LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.user_id IS DISTINCT FROM auth.uid()
         OR NEW.role NOT IN ('agent', 'supervisor') THEN
        RAISE EXCEPTION 'Invalid self-service profile';
      END IF;
    ELSE
      IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'Profile ownership cannot be changed';
      END IF;
      IF NEW.role IS DISTINCT FROM OLD.role AND NOT (
        OLD.user_id = auth.uid() AND OLD.role = 'agent' AND NEW.role = 'supervisor'
      ) THEN
        RAISE EXCEPTION 'Only self-service supervisor access is permitted';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
