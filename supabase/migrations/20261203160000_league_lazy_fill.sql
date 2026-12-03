-- _assign_league_member (last: 20261203140000): a late joiner (lazy assignment, min_total = 0) with no group of
-- its own kind (division + newcomer) joins the least filled non-full group of its division before a new group is
-- created. Found on the live check: the 30th participant of a week (a new account) got a newcomer group of one
-- while the common group had room. The Monday opening (min_total = all active) still splits by division and newcomer.

CREATE OR REPLACE FUNCTION public._assign_league_member(
    p_user_id    UUID,
    p_week_start DATE,
    p_min_total  INT DEFAULT 0
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_group_max  CONSTANT INT := 30;
    v_group      UUID;
    v_count      INT;
    v_division   SMALLINT;
    v_created    TIMESTAMPTZ;
    v_newcomer   BOOLEAN;
BEGIN
    IF p_user_id IS NULL OR p_week_start IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT group_id INTO v_group
    FROM public.league_memberships WHERE user_id = p_user_id AND week_start = p_week_start;
    IF v_group IS NOT NULL THEN
        RETURN v_group;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.characters WHERE profile_id = p_user_id)
       OR public._is_test_account(p_user_id) THEN
        RETURN NULL;
    END IF;

    -- one assignment of a week at a time (the counts below must not race)
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    SELECT group_id INTO v_group
    FROM public.league_memberships WHERE user_id = p_user_id AND week_start = p_week_start;
    IF v_group IS NOT NULL THEN
        RETURN v_group;
    END IF;

    SELECT count(*) INTO v_count FROM public.league_memberships m
    WHERE m.week_start = p_week_start AND NOT public._is_test_account(m.user_id);

    IF GREATEST(v_count + 1, COALESCE(p_min_total, 0)) < c_group_max THEN
        -- a small week: everybody in one group
        SELECT id INTO v_group
        FROM public.league_groups
        WHERE week_start = p_week_start
        ORDER BY created_at, id
        LIMIT 1;
        IF v_group IS NULL THEN
            INSERT INTO public.league_groups (week_start, division, is_newcomer)
            VALUES (p_week_start, 1, false)
            RETURNING id INTO v_group;
        END IF;
    ELSE
        SELECT league_division, created_at INTO v_division, v_created
        FROM public.profiles WHERE id = p_user_id;
        v_division := COALESCE(v_division, 1);
        v_newcomer := v_created IS NOT NULL AND v_created > public._now() - INTERVAL '14 days';

        SELECT g.id INTO v_group
        FROM public.league_groups g
        LEFT JOIN public.league_memberships m ON m.group_id = g.id
        WHERE g.week_start = p_week_start AND g.division = v_division AND g.is_newcomer = v_newcomer
          AND NOT g.is_shadow
        GROUP BY g.id, g.created_at
        HAVING count(m.user_id) < c_group_max
        ORDER BY count(m.user_id), g.created_at, g.id
        LIMIT 1;

        -- a late joiner (lazy assignment, not the Monday opening): rather a non-full group of the same division
        -- than a group of one
        IF v_group IS NULL AND COALESCE(p_min_total, 0) = 0 THEN
            SELECT g.id INTO v_group
            FROM public.league_groups g
            LEFT JOIN public.league_memberships m ON m.group_id = g.id
            WHERE g.week_start = p_week_start AND g.division = v_division AND NOT g.is_shadow
            GROUP BY g.id, g.created_at
            HAVING count(m.user_id) < c_group_max
            ORDER BY count(m.user_id), g.created_at, g.id
            LIMIT 1;
        END IF;

        IF v_group IS NULL THEN
            INSERT INTO public.league_groups (week_start, division, is_newcomer)
            VALUES (p_week_start, v_division, v_newcomer)
            RETURNING id INTO v_group;
        END IF;
    END IF;

    INSERT INTO public.league_memberships (group_id, user_id, week_start)
    VALUES (v_group, p_user_id, p_week_start);
    RETURN v_group;
END;
$$;

REVOKE ALL ON FUNCTION public._assign_league_member(UUID, DATE, INT) FROM PUBLIC, anon, authenticated;
