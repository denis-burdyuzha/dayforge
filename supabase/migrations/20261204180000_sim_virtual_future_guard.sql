-- The virtual future never leaks into real data (docs/ai-context/simulator.md, «Виртуальное время»).
-- 1. _is_sim_user(user): bot-%@sim.dayforge.test or owner-test@sim.dayforge.test.
--    _league_week_ahead(week): the week starts after the real current week (only the simulator gets there).
-- 2. League guards by the REAL clock (now()) — whatever the virtual time, and also for sim:finalize, which closes the
--    week before it moves the clock (the leak of 03.12.2026: real users' week closed early):
--    _assign_league_member / _league_week_open — a week after the real one takes simulator accounts only;
--    _league_week_finalize — before the week's real results moment only groups of simulator accounts close.
--    The cron and the catch-up on the real clock never get there — real play is unchanged.
-- 3. _sim_purge_future(): with the virtual time off — the simulator accounts' data dated after their real today goes
--    (plans/quests, reports, states, snapshots, relics, XP transactions created after now, challenges and alliances
--    from the future); then XP and level from the remaining xp_transactions, attributes −1 per removed completed
--    quest (the +1 rule), skill hours − removed hours and skill XP in proportion (exact at form 100%). The league:
--    weeks after the real one go for everyone (real users' rows in them included); weeks closed before their real
--    results moment are opened again (awards go, divisions back to old_division). Real users' own data is untouched.
--    Bots registered in the virtual future are returned (future_bot_ids) — sim:time --real deletes them.
-- 4. sim_set_virtual_now(null) and sim_reset / sim_disable when they drop a virtual time (last: 20261203140000) call
--    it; the summary → app_settings.sim_last_purge.

-- ── 1. helpers ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._is_sim_user(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM auth.users u
        WHERE u.id = p_user_id
          AND (lower(u.email) LIKE 'bot-%@sim.dayforge.test' OR lower(u.email) = 'owner-test@sim.dayforge.test'));
$$;

REVOKE ALL ON FUNCTION public._is_sim_user(UUID) FROM PUBLIC, anon, authenticated;

-- the real clock (now(), not _now()) is the point: «after the real current week»
CREATE OR REPLACE FUNCTION public._league_week_ahead(p_week_start DATE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT p_week_start > public._league_week_start(now());
$$;

REVOKE ALL ON FUNCTION public._league_week_ahead(DATE) FROM PUBLIC, anon, authenticated;

-- ── 2. league guards ─────────────────────────────────────────────────────────
-- _assign_league_member (last: 20261204120000) + a week ahead takes simulator accounts only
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
    -- (20261204180000) a week after the real one (only the simulator gets there): simulator accounts only
    IF public._league_week_ahead(p_week_start) AND NOT public._is_sim_user(p_user_id) THEN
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
        SELECT COALESCE(league_division, 1) INTO v_division FROM public.profiles WHERE id = p_user_id;
        v_division := COALESCE(v_division, 1);

        -- the least filled non-full group of my division (its label, or a member of my division in a merged group)
        SELECT g.id INTO v_group
        FROM public.league_groups g
        LEFT JOIN public.league_memberships m ON m.group_id = g.id
        WHERE g.week_start = p_week_start AND NOT g.is_shadow
          AND (g.division = v_division
               OR EXISTS (SELECT 1 FROM public.league_memberships m2
                          JOIN public.profiles p2 ON p2.id = m2.user_id
                          WHERE m2.group_id = g.id AND p2.league_division = v_division))
        GROUP BY g.id, g.created_at
        HAVING count(m.user_id) < c_group_max
        ORDER BY count(m.user_id), g.created_at, g.id
        LIMIT 1;

        -- else the least filled non-full group of the week
        IF v_group IS NULL THEN
            SELECT g.id INTO v_group
            FROM public.league_groups g
            LEFT JOIN public.league_memberships m ON m.group_id = g.id
            WHERE g.week_start = p_week_start AND NOT g.is_shadow
            GROUP BY g.id, g.created_at
            HAVING count(m.user_id) < c_group_max
            ORDER BY count(m.user_id), g.created_at, g.id
            LIMIT 1;
        END IF;

        IF v_group IS NULL THEN
            INSERT INTO public.league_groups (week_start, division, is_newcomer)
            VALUES (p_week_start, v_division, false)
            RETURNING id INTO v_group;
        END IF;
    END IF;

    INSERT INTO public.league_memberships (group_id, user_id, week_start)
    VALUES (v_group, p_user_id, p_week_start);
    RETURN v_group;
END;
$$;

REVOKE ALL ON FUNCTION public._assign_league_member(UUID, DATE, INT) FROM PUBLIC, anon, authenticated;

-- _league_week_open (last: 20261204120000) + a week ahead opens for simulator accounts only
CREATE OR REPLACE FUNCTION public._league_week_open(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_group_max CONSTANT INT := 30;
    v_users UUID[];
    v_user  UUID;
    v_start TIMESTAMPTZ := p_week_start::TIMESTAMP AT TIME ZONE 'Europe/Chisinau';
    v_sim_only BOOLEAN := public._league_week_ahead(p_week_start);
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    -- the active players + whoever was already assigned lazily (not finalized)
    SELECT COALESCE(array_agg(u ORDER BY u), '{}') INTO v_users
    FROM (
        SELECT p.id AS u
        FROM public.profiles p
        JOIN public.characters c ON c.profile_id = p.id
        WHERE NOT public._is_test_account(p.id)
          AND (NOT v_sim_only OR public._is_sim_user(p.id))
          AND (p.created_at >= v_start - INTERVAL '14 days'
           OR EXISTS (
                SELECT 1 FROM public.daily_reports r
                WHERE r.character_id = c.id AND r.date >= p_week_start - 14 AND r.date < p_week_start
           ))
        UNION
        SELECT m.user_id FROM public.league_memberships m
        WHERE m.week_start = p_week_start AND m.final_rank IS NULL
          AND NOT public._is_test_account(m.user_id)
          AND (NOT v_sim_only OR public._is_sim_user(m.user_id))
    ) x;

    IF cardinality(v_users) < c_group_max THEN
        FOREACH v_user IN ARRAY v_users LOOP
            PERFORM public._assign_league_member(v_user, p_week_start, cardinality(v_users));
        END LOOP;
        RETURN cardinality(v_users);
    END IF;

    -- a big week: regroup everybody of the week in one pass
    DELETE FROM public.league_memberships WHERE week_start = p_week_start AND final_rank IS NULL;
    DELETE FROM public.league_groups g
    WHERE g.week_start = p_week_start AND NOT g.is_shadow
      AND NOT EXISTS (SELECT 1 FROM public.league_memberships m WHERE m.group_id = g.id);
    PERFORM public._league_form_groups(p_week_start, v_users);
    RETURN cardinality(v_users);
END;
$$;

REVOKE ALL ON FUNCTION public._league_week_open(DATE) FROM PUBLIC, anon, authenticated;

-- _league_week_finalize (last: 20261201140000) + before the real results moment only simulator groups close
CREATE OR REPLACE FUNCTION public._league_week_finalize(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_zone       CONSTANT INT := 5;
    c_zones_from CONSTANT INT := 10;
    v_group      UUID;
    v_size       INT;
    v_row        RECORD;
    v_old        SMALLINT;
    v_new        SMALLINT;
    v_groups     INT := 0;
    -- (20261204180000) before the week's real results moment (the simulator: sim:finalize, the virtual time) only
    -- groups of simulator accounts close (the real clock — now(), not _now() — is the point here)
    v_sim_only   BOOLEAN := public._league_finalize_at(p_week_start) > now();
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    FOR v_group IN
        SELECT g.id FROM public.league_groups g
        WHERE g.week_start = p_week_start
          AND NOT EXISTS (SELECT 1 FROM public.league_memberships m
                          WHERE m.group_id = g.id AND m.final_rank IS NOT NULL)
          AND (NOT v_sim_only
               OR NOT EXISTS (SELECT 1 FROM public.league_memberships m
                              WHERE m.group_id = g.id AND NOT public._is_sim_user(m.user_id)))
        ORDER BY g.created_at, g.id
    LOOP
        SELECT count(*) INTO v_size FROM public.league_memberships WHERE group_id = v_group;

        FOR v_row IN SELECT * FROM public._league_group_standings(v_group) LOOP
            SELECT league_division INTO v_old FROM public.profiles WHERE id = v_row.user_id;
            v_old := COALESCE(v_old, 1);
            v_new := v_old;
            IF v_size >= c_zones_from THEN
                IF v_row.rank <= c_zone AND v_row.points > 0 THEN
                    v_new := LEAST(5, v_old + 1);
                ELSIF v_row.rank > v_size - c_zone THEN
                    v_new := GREATEST(1, v_old - 1);
                END IF;
            END IF;

            UPDATE public.league_memberships
            SET final_points = v_row.points,
                final_rank   = v_row.rank,
                result       = CASE WHEN v_new > v_old THEN 'promoted'
                                    WHEN v_new < v_old THEN 'demoted'
                                    ELSE 'stayed' END,
                old_division = v_old,
                new_division = v_new
            WHERE group_id = v_group AND user_id = v_row.user_id;

            IF v_new <> v_old THEN
                UPDATE public.profiles SET league_division = v_new WHERE id = v_row.user_id;
            END IF;

            IF v_row.rank <= 3 AND v_row.points > 0 THEN
                INSERT INTO public.league_awards (user_id, week_start, place)
                VALUES (v_row.user_id, p_week_start, v_row.rank)
                ON CONFLICT (user_id, week_start) DO NOTHING;
            END IF;
        END LOOP;

        -- members without a character (deleted) get no rank: close them as 'stayed'
        UPDATE public.league_memberships
        SET final_points = 0, final_rank = v_size, result = 'stayed'
        WHERE group_id = v_group AND final_rank IS NULL;

        v_groups := v_groups + 1;
    END LOOP;
    RETURN v_groups;
END;
$$;

REVOKE ALL ON FUNCTION public._league_week_finalize(DATE) FROM PUBLIC, anon, authenticated;

-- ── 3. _sim_purge_future ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._sim_purge_future()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now    TIMESTAMPTZ := now();
    v_week   DATE := public._league_week_start(now());
    v_res    JSONB := '{}'::jsonb;
    v_n      INT;
    v_row    RECORD;
BEGIN
    IF public._sim_virtual_time_active() THEN
        RAISE EXCEPTION USING MESSAGE = 'SIM_VIRTUAL_TIME_ON';
    END IF;

    DROP TABLE IF EXISTS pg_temp._sim_chars, pg_temp._sim_gone;
    -- the simulator's characters and their real «today»
    CREATE TEMP TABLE _sim_chars ON COMMIT DROP AS
    SELECT c.id AS character_id, c.profile_id AS user_id, public._user_today(c.profile_id, v_now) AS today
    FROM public.characters c
    WHERE public._is_sim_user(c.profile_id);

    -- completed quests from the future: what they gave
    CREATE TEMP TABLE _sim_gone ON COMMIT DROP AS
    SELECT q.id, p.character_id, q.skill_id, COALESCE(q.hours, 0) AS hours
    FROM public.quests q
    JOIN public.daily_plans p ON p.id = q.daily_plan_id
    JOIN _sim_chars s ON s.character_id = p.character_id
    WHERE p.date > s.today AND q.status = 'completed';

    -- attributes: −1 per removed completed quest for the skill's primary and secondary (the +1 rule), never below 1
    UPDATE public.character_attributes a
    SET value = GREATEST(1, a.value - x.n)
    FROM (
        SELECT g.character_id, t.attribute_id, count(*) AS n
        FROM _sim_gone g
        JOIN public.character_skills cs ON cs.id = g.skill_id
        CROSS JOIN LATERAL (
            SELECT cs.primary_attribute_id AS attribute_id WHERE cs.primary_attribute_id IS NOT NULL
            UNION
            SELECT cs.secondary_attribute_id WHERE cs.secondary_attribute_id IS NOT NULL
        ) t
        GROUP BY 1, 2
    ) x
    WHERE a.character_id = x.character_id AND a.attribute_id = x.attribute_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('attributes_recomputed', v_n);

    -- skills: hours − removed hours, XP in proportion (the form multiplier of a quest is not stored)
    UPDATE public.character_skills cs
    SET total_xp    = CASE WHEN cs.total_hours > 0
                           THEN GREATEST(0, round(cs.total_xp * GREATEST(0, cs.total_hours - x.hours)
                                                  / cs.total_hours))::INT
                           ELSE 0 END,
        total_hours = GREATEST(0, cs.total_hours - x.hours)
    FROM (SELECT skill_id, sum(hours) AS hours FROM _sim_gone WHERE skill_id IS NOT NULL GROUP BY 1) x
    WHERE cs.id = x.skill_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('skills_recomputed', v_n);

    -- the rows dated after today
    DELETE FROM public.daily_plans p USING _sim_chars s WHERE p.character_id = s.character_id AND p.date > s.today;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('daily_plans', v_n, 'completed_quests', (SELECT count(*) FROM _sim_gone));
    DELETE FROM public.daily_reports r USING _sim_chars s WHERE r.character_id = s.character_id AND r.date > s.today;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('daily_reports', v_n);
    DELETE FROM public.daily_states d USING _sim_chars s WHERE d.character_id = s.character_id AND d.date > s.today;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('daily_states', v_n);
    DELETE FROM public.character_snapshots x USING _sim_chars s
    WHERE x.character_id = s.character_id AND x.snapshot_date > s.today;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('character_snapshots', v_n);
    DELETE FROM public.skill_relics x USING _sim_chars s
    WHERE x.character_id = s.character_id AND x.earned_date > s.today;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('skill_relics', v_n);
    DELETE FROM public.xp_transactions t USING _sim_chars s WHERE t.character_id = s.character_id AND t.created_at > v_now;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('xp_transactions', v_n);

    -- the last practice is never in the future
    UPDATE public.character_skills cs
    SET last_practiced_at = (
        SELECT LEAST(v_now, max((p.date + TIME '20:00') AT TIME ZONE 'Europe/Chisinau'))
        FROM public.quests q JOIN public.daily_plans p ON p.id = q.daily_plan_id
        WHERE q.skill_id = cs.id AND q.status = 'completed')
    FROM _sim_chars s
    WHERE cs.character_id = s.character_id AND cs.last_practiced_at > v_now;

    -- XP and level from the remaining transactions (level L from 10·L·(L−1) XP)
    UPDATE public.characters c
    SET total_xp = x.xp,
        level    = (SELECT max(l) FROM generate_series(1, 1000) l WHERE 10 * l * (l - 1) <= x.xp)
    FROM (
        SELECT s.character_id, COALESCE((SELECT sum(t.amount) FROM public.xp_transactions t
                                         WHERE t.character_id = s.character_id), 0)::INT AS xp
        FROM _sim_chars s
    ) x
    WHERE c.id = x.character_id AND (c.total_xp <> x.xp);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('characters_recomputed', v_n);

    -- challenges and alliances of the simulator from the future
    DELETE FROM public.challenges c
    WHERE (public._is_sim_user(c.creator_id) OR (c.opponent_id IS NOT NULL AND public._is_sim_user(c.opponent_id)))
      AND (c.start_date > public._user_today(c.creator_id, v_now) OR c.created_at > v_now OR c.finished_at > v_now);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('challenges', v_n);
    DELETE FROM public.alliances a
    WHERE public._is_sim_user(a.creator_id)
      AND (a.start_date > public._user_today(a.creator_id, v_now) OR a.created_at > v_now OR a.finished_at > v_now);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('alliances', v_n);
    DELETE FROM public.challenge_seals x WHERE x.created_at > v_now AND public._is_sim_user(x.user_id);

    -- the league: weeks after the real one go for everyone
    DELETE FROM public.league_reports WHERE week_start > v_week;
    DELETE FROM public.league_awards WHERE week_start > v_week;
    DELETE FROM public.league_memberships WHERE week_start > v_week;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('league_memberships_future', v_n);
    DELETE FROM public.league_groups WHERE week_start > v_week;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('league_groups_future', v_n);
    DELETE FROM public.app_settings WHERE key = 'league_week_opened' AND value > v_week::TEXT;

    -- weeks closed before their real results moment: divisions back, awards go, open again
    FOR v_row IN
        SELECT DISTINCT ON (m.user_id) m.user_id, m.old_division
        FROM public.league_memberships m
        WHERE m.final_rank IS NOT NULL AND m.old_division IS NOT NULL
          AND public._league_finalize_at(m.week_start) > v_now
        ORDER BY m.user_id, m.week_start
    LOOP
        UPDATE public.profiles SET league_division = v_row.old_division
        WHERE id = v_row.user_id AND league_division IS DISTINCT FROM v_row.old_division;
    END LOOP;
    DELETE FROM public.league_awards a WHERE public._league_finalize_at(a.week_start) > v_now;
    UPDATE public.league_memberships
    SET final_points = NULL, final_rank = NULL, result = NULL, old_division = NULL, new_division = NULL,
        result_seen = false
    WHERE final_rank IS NOT NULL AND public._league_finalize_at(week_start) > v_now;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := v_res || jsonb_build_object('league_reopened', v_n);

    RETURN v_res || jsonb_build_object(
        'future_bot_ids', (SELECT COALESCE(jsonb_agg(p.id), '[]') FROM public.profiles p
                           WHERE p.created_at > v_now AND public._is_sim_user(p.id)
                             AND NOT EXISTS (SELECT 1 FROM auth.users u
                                             WHERE u.id = p.id AND u.email = 'owner-test@sim.dayforge.test')));
END;
$$;

REVOKE ALL ON FUNCTION public._sim_purge_future() FROM PUBLIC, anon, authenticated;

-- ── 4. sim_set_virtual_now (last: 20261203140000) + the purge on the way back ──
CREATE OR REPLACE FUNCTION public.sim_set_virtual_now(p_at TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public._sim_assert_enabled();
    IF p_at IS NULL THEN
        DELETE FROM public.app_settings WHERE key = 'sim_virtual_now';
        -- (20261204180000) back to the real time: the simulator's future goes (the summary — sim_last_purge)
        INSERT INTO public.app_settings (key, value)
        VALUES ('sim_last_purge', public._sim_purge_future()::TEXT)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    ELSE
        INSERT INTO public.app_settings (key, value) VALUES ('sim_virtual_now', p_at::TEXT)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;
    -- the next get_my_league catches up at once
    DELETE FROM public.app_settings WHERE key = 'league_catch_up_at';
    RETURN public._now();
END;
$$;

REVOKE ALL ON FUNCTION public.sim_set_virtual_now(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sim_set_virtual_now(TIMESTAMPTZ) TO service_role;

-- sim_reset (last: 20261203140000) + the purge when it drops a virtual time (sim_disable calls it)
CREATE OR REPLACE FUNCTION public.sim_reset()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ids     UUID[];
    v_virtual BOOLEAN := EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'sim_virtual_now');
BEGIN
    SELECT COALESCE(array_agg(id), '{}') INTO v_ids
    FROM auth.users WHERE email LIKE 'bot-%@sim.dayforge.test';
    DELETE FROM public.league_reports
    WHERE reporter_id = ANY (v_ids) OR reported_user_id = ANY (v_ids);
    DELETE FROM public.league_awards WHERE user_id = ANY (v_ids);
    DELETE FROM public.league_memberships WHERE user_id = ANY (v_ids);
    DELETE FROM public.league_groups g
    WHERE NOT EXISTS (SELECT 1 FROM public.league_memberships m WHERE m.group_id = g.id);
    DELETE FROM public.app_settings WHERE key IN ('sim_virtual_now', 'league_catch_up_at', 'league_week_opened');
    -- (20261204180000) the virtual time goes here too: its future goes with it (owner-test's included)
    IF v_virtual THEN
        INSERT INTO public.app_settings (key, value)
        VALUES ('sim_last_purge', public._sim_purge_future()::TEXT)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;
    RETURN jsonb_build_object('bot_ids', to_jsonb(v_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.sim_reset() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sim_reset() TO service_role;
