-- Test accounts out of the league.
--
-- _is_test_account(user) — the email ends with @example.com (one-off accounts of the live checks). Simulator bots
-- (@sim.dayforge.test) are NOT test accounts: they play in the league.
-- _assign_league_member: a test account is never assigned (NULL) and is not counted among the week's participants;
-- _league_week_open skips them. The league rows of test accounts already assigned to the current week are deleted.

CREATE OR REPLACE FUNCTION public._is_test_account(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM auth.users u WHERE u.id = p_user_id AND lower(u.email) LIKE '%@example.com'
    );
$$;

REVOKE ALL ON FUNCTION public._is_test_account(UUID) FROM PUBLIC, anon, authenticated;

-- ── _assign_league_member (last: 20261201140000) + test accounts ────────────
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
        v_newcomer := v_created IS NOT NULL AND v_created > now() - INTERVAL '14 days';

        SELECT g.id INTO v_group
        FROM public.league_groups g
        LEFT JOIN public.league_memberships m ON m.group_id = g.id
        WHERE g.week_start = p_week_start AND g.division = v_division AND g.is_newcomer = v_newcomer
          AND NOT g.is_shadow
        GROUP BY g.id, g.created_at
        HAVING count(m.user_id) < c_group_max
        ORDER BY count(m.user_id), g.created_at, g.id
        LIMIT 1;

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

-- ── _league_week_open (last: 20261201140000) + test accounts ────────────────
CREATE OR REPLACE FUNCTION public._league_week_open(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_users UUID[];
    v_user  UUID;
    v_start TIMESTAMPTZ := p_week_start::TIMESTAMP AT TIME ZONE 'Europe/Chisinau';
BEGIN
    SELECT COALESCE(array_agg(p.id ORDER BY p.created_at, p.id), '{}') INTO v_users
    FROM public.profiles p
    JOIN public.characters c ON c.profile_id = p.id
    WHERE NOT public._is_test_account(p.id)
      AND (p.created_at >= v_start - INTERVAL '14 days'
       OR EXISTS (
            SELECT 1 FROM public.daily_reports r
            WHERE r.character_id = c.id AND r.date >= p_week_start - 14 AND r.date < p_week_start
       ));

    FOREACH v_user IN ARRAY v_users LOOP
        PERFORM public._assign_league_member(v_user, p_week_start, cardinality(v_users));
    END LOOP;
    RETURN cardinality(v_users);
END;
$$;

REVOKE ALL ON FUNCTION public._league_week_open(DATE) FROM PUBLIC, anon, authenticated;

-- ── test accounts already in the current week ───────────────────────────────
DELETE FROM public.league_reports r
WHERE r.week_start = public._league_week_start(now())
  AND (public._is_test_account(r.reporter_id) OR public._is_test_account(r.reported_user_id));

DELETE FROM public.league_memberships m
WHERE m.week_start = public._league_week_start(now())
  AND m.final_rank IS NULL
  AND public._is_test_account(m.user_id);
