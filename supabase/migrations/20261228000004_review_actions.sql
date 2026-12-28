-- Durable supervisor decisions for conversation review. Apply before enabling actions.
CREATE TABLE public.cypher_review_cases (
  call_id text PRIMARY KEY CHECK (char_length(call_id) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'escalated')),
  assigned_to uuid REFERENCES public.agents(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.agents(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.cypher_review_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_id text NOT NULL REFERENCES public.cypher_review_cases(call_id),
  action text NOT NULL CHECK (action IN ('assign', 'review', 'escalate')),
  actor_id uuid REFERENCES public.agents(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cypher_review_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cypher_review_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cypher_review_cases, public.cypher_review_events FROM anon, authenticated;
GRANT SELECT ON public.cypher_review_cases, public.cypher_review_events TO authenticated;
CREATE POLICY supervisor_read_cases ON public.cypher_review_cases
  FOR SELECT TO authenticated USING (public.cypher_is_supervisor());
CREATE POLICY supervisor_read_events ON public.cypher_review_events
  FOR SELECT TO authenticated USING (public.cypher_is_supervisor());

CREATE FUNCTION public.cypher_apply_review_action(p_call_id text, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  result public.cypher_review_cases;
BEGIN
  IF NOT public.cypher_is_supervisor() THEN
    RAISE EXCEPTION 'Supervisor access required' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('assign', 'review', 'escalate') OR p_action IS NULL
     OR p_call_id IS NULL OR char_length(p_call_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid review action' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO actor FROM public.agents WHERE user_id = auth.uid();
  IF actor IS NULL THEN RAISE EXCEPTION 'Agent profile required'; END IF;
  INSERT INTO public.cypher_review_cases(call_id) VALUES (p_call_id) ON CONFLICT DO NOTHING;
  SELECT * INTO result FROM public.cypher_review_cases WHERE call_id = p_call_id FOR UPDATE;
  UPDATE public.cypher_review_cases SET
    assigned_to = CASE WHEN p_action = 'assign' THEN actor ELSE assigned_to END,
    status = CASE WHEN p_action = 'review' THEN 'reviewed' WHEN p_action = 'escalate' THEN 'escalated' ELSE status END,
    updated_by = actor, updated_at = now()
    WHERE call_id = p_call_id RETURNING * INTO result;
  INSERT INTO public.cypher_review_events(call_id, action, actor_id) VALUES (p_call_id, p_action, actor);
  RETURN to_jsonb(result);
END;
$$;
REVOKE ALL ON FUNCTION public.cypher_apply_review_action(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cypher_apply_review_action(text, text) TO authenticated;
