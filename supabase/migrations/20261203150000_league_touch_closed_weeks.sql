-- _league_touch (last: 20261203140000): the week of «now» is skipped too when it is already closed. With the
-- simulator acting in past weeks (sim:me after sim:seed) a user would otherwise join a ranked group unranked.

CREATE OR REPLACE FUNCTION public._league_touch(p_user_id UUID, p_date DATE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_current DATE := public._league_week_start(public._now());
    v_week    DATE;
BEGIN
    -- a week already closed (the simulator acting in the past) takes nobody new
    IF NOT public._league_week_finalized(v_current) THEN
        PERFORM public._assign_league_member(p_user_id, v_current);
    END IF;
    IF p_date IS NULL THEN
        RETURN;
    END IF;
    v_week := date_trunc('week', p_date)::DATE;
    IF v_week <> v_current AND v_week >= v_current - 7 AND v_week < v_current
       AND NOT public._league_week_finalized(v_week) THEN
        PERFORM public._assign_league_member(p_user_id, v_week);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._league_touch(UUID, DATE) FROM PUBLIC, anon, authenticated;
