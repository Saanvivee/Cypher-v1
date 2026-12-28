-- Restrict the base policies to records belonging to the signed-in agent.
-- The function reads roles without recursively evaluating agents' RLS policies.
CREATE OR REPLACE FUNCTION public.cypher_is_supervisor()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.agents
    WHERE user_id = auth.uid() AND role IN ('supervisor', 'admin')
  );
$$;
REVOKE ALL ON FUNCTION public.cypher_is_supervisor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cypher_is_supervisor() TO authenticated;

CREATE POLICY "Agent directory restricted" ON public.agents
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.cypher_is_supervisor());

CREATE POLICY "Claims restricted to assignee" ON public.claims
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    public.cypher_is_supervisor() OR assigned_agent_id IN
      (SELECT id FROM public.agents WHERE user_id = auth.uid())
  )
  WITH CHECK (
    public.cypher_is_supervisor() OR assigned_agent_id IN
      (SELECT id FROM public.agents WHERE user_id = auth.uid())
  );

CREATE POLICY "Calls restricted to accessible claims" ON public.calls
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    public.cypher_is_supervisor() OR agent_id IN
      (SELECT id FROM public.agents WHERE user_id = auth.uid())
  )
  WITH CHECK (
    (public.cypher_is_supervisor() OR agent_id IN
      (SELECT id FROM public.agents WHERE user_id = auth.uid()))
    AND (claim_id IS NULL OR EXISTS (SELECT 1 FROM public.claims WHERE id = claim_id))
  );

-- Child records inherit the caller's access to the parent call.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['transcripts', 'stress_metrics', 'suggested_questions',
                            'queue_priority', 'consent_records']
  LOOP
    EXECUTE format(
      'CREATE POLICY "Call records restricted" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
       USING (EXISTS (SELECT 1 FROM public.calls c WHERE c.id = call_id))
       WITH CHECK (EXISTS (SELECT 1 FROM public.calls c WHERE c.id = call_id))', t
    );
  END LOOP;
END $$;

CREATE POLICY "Analytics restricted" ON public.analytics_events
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    public.cypher_is_supervisor()
    OR (call_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.calls c WHERE c.id = call_id))
    OR (call_id IS NULL AND agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()))
  )
  WITH CHECK (
    public.cypher_is_supervisor()
    OR (call_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.calls c WHERE c.id = call_id))
    OR (call_id IS NULL AND agent_id IN (SELECT id FROM public.agents WHERE user_id = auth.uid()))
  );

CREATE POLICY "Audit inserts tied to actor" ON public.audit_logs
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    actor_id = auth.uid()::text
    AND (call_id IS NULL OR EXISTS (SELECT 1 FROM public.calls c WHERE c.id = call_id))
  );
