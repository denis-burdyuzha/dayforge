-- One-off cleanup after the live check of 03.12.2026 (docs/ai-context/simulator.md): the virtual time ran to
-- 08.01.2027 and the base kept data «from the future». sim_cleanup_future(p_execute) — service_role only, the
-- simulator on and the virtual time OFF (SIM_VIRTUAL_TIME_ON otherwise). Returns the plan (counts per table);
-- with p_execute = true does it, in one transaction:
-- 1. bots (bot-%@sim.dayforge.test): their league rows go (as sim_reset); bot_ids are returned — the script
--    (sim:cleanup-future) deletes the auth users through the admin API and the rest cascades;
-- 2. owner-test@sim.dayforge.test: all game data goes (plans/quests, reports, states, XP, skills, relics,
--    snapshots, AI parses, challenges, alliances, seals, league); attributes back to 1, level 1 / 0 XP, division 1;
--    the account and the character stay;
-- 3. everyone: league rows of weeks after the current real week go; the current week is un-finalized (its early
--    results and awards go); challenges/alliances that start after today, were created or finished after now, or
--    were created by bots go;
-- 4. other users' future quests / reports / snapshots are NOT deleted — only listed (real_future);
-- 5. other users' profiles.league_division is restored to the division they had before the first week closed
--    ahead of time (or after the last legitimately closed week) and listed (divisions).

CREATE OR REPLACE FUNCTION public.sim_cleanup_future(p_execute BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now        TIMESTAMPTZ;
    v_week       DATE;
    v_bots       UUID[];
    v_owner      UUID;
    v_owner_char UUID;
    v_special    UUID[];
    v_bot_chars  UUID[];
    v_plan       JSONB;
    v_div        JSONB;
    v_row        RECORD;
BEGIN
    PERFORM public._sim_assert_enabled();
    IF public._sim_virtual_time_active() THEN
        RAISE EXCEPTION USING MESSAGE = 'SIM_VIRTUAL_TIME_ON';
    END IF;
    v_now  := public._now();
    v_week := public._league_week_start(v_now);

    SELECT COALESCE(array_agg(id), '{}') INTO v_bots
    FROM auth.users WHERE email LIKE 'bot-%@sim.dayforge.test';
    SELECT id INTO v_owner FROM auth.users WHERE email = 'owner-test@sim.dayforge.test';
    SELECT id INTO v_owner_char FROM public.characters WHERE profile_id = v_owner;
    v_special := v_bots || COALESCE(ARRAY[v_owner], '{}');
    SELECT COALESCE(array_agg(id), '{}') INTO v_bot_chars FROM public.characters WHERE profile_id = ANY (v_bots);

    -- the division each other user should have: before the first week closed in the current or a later week
    -- (old_division), else after the last week closed before it (new_division), else as is
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'user_id', d.id, 'name', d.name, 'before', d.cur, 'after', d.expected)), '[]')
    INTO v_div
    FROM (
        SELECT p.id, c.name, p.league_division AS cur,
               COALESCE(
                   (SELECT m.old_division FROM public.league_memberships m
                    WHERE m.user_id = p.id AND m.week_start >= v_week AND m.final_rank IS NOT NULL
                      AND m.old_division IS NOT NULL
                    ORDER BY m.week_start LIMIT 1),
                   (SELECT m.new_division FROM public.league_memberships m
                    WHERE m.user_id = p.id AND m.week_start < v_week AND m.final_rank IS NOT NULL
                      AND m.new_division IS NOT NULL
                    ORDER BY m.week_start DESC LIMIT 1),
                   p.league_division) AS expected
        FROM public.profiles p
        LEFT JOIN public.characters c ON c.profile_id = p.id
        WHERE NOT (p.id = ANY (v_special))
    ) d
    WHERE d.cur IS DISTINCT FROM d.expected;

    v_plan := jsonb_build_object(
        'now', v_now,
        'current_week', v_week,
        'bots', jsonb_build_object(
            'users',               cardinality(v_bots),
            'daily_plans',         (SELECT count(*) FROM public.daily_plans WHERE character_id = ANY (v_bot_chars)),
            'quests',              (SELECT count(*) FROM public.quests q JOIN public.daily_plans p ON p.id = q.daily_plan_id
                                    WHERE p.character_id = ANY (v_bot_chars)),
            'daily_reports',       (SELECT count(*) FROM public.daily_reports WHERE character_id = ANY (v_bot_chars)),
            'xp_transactions',     (SELECT count(*) FROM public.xp_transactions WHERE character_id = ANY (v_bot_chars)),
            'character_skills',    (SELECT count(*) FROM public.character_skills WHERE character_id = ANY (v_bot_chars)),
            'skill_relics',        (SELECT count(*) FROM public.skill_relics WHERE character_id = ANY (v_bot_chars)),
            'character_snapshots', (SELECT count(*) FROM public.character_snapshots WHERE character_id = ANY (v_bot_chars)),
            'league_memberships',  (SELECT count(*) FROM public.league_memberships WHERE user_id = ANY (v_bots)),
            'league_awards',       (SELECT count(*) FROM public.league_awards WHERE user_id = ANY (v_bots)),
            'challenges',          (SELECT count(*) FROM public.challenges
                                    WHERE creator_id = ANY (v_bots) OR opponent_id = ANY (v_bots)),
            'alliances',           (SELECT count(*) FROM public.alliances WHERE creator_id = ANY (v_bots)),
            'alliance_members',    (SELECT count(*) FROM public.alliance_members WHERE user_id = ANY (v_bots)),
            'challenge_seals',     (SELECT count(*) FROM public.challenge_seals WHERE user_id = ANY (v_bots)),
            'friendships',         (SELECT count(*) FROM public.friendships
                                    WHERE user_low = ANY (v_bots) OR user_high = ANY (v_bots))),
        'owner', CASE WHEN v_owner IS NULL THEN NULL ELSE jsonb_build_object(
            'level',               (SELECT level FROM public.characters WHERE id = v_owner_char),
            'total_xp',            (SELECT total_xp FROM public.characters WHERE id = v_owner_char),
            'daily_plans',         (SELECT count(*) FROM public.daily_plans WHERE character_id = v_owner_char),
            'quests',              (SELECT count(*) FROM public.quests q JOIN public.daily_plans p ON p.id = q.daily_plan_id
                                    WHERE p.character_id = v_owner_char),
            'daily_reports',       (SELECT count(*) FROM public.daily_reports WHERE character_id = v_owner_char),
            'daily_states',        (SELECT count(*) FROM public.daily_states WHERE character_id = v_owner_char),
            'xp_transactions',     (SELECT count(*) FROM public.xp_transactions WHERE character_id = v_owner_char),
            'character_skills',    (SELECT count(*) FROM public.character_skills WHERE character_id = v_owner_char),
            'skill_relics',        (SELECT count(*) FROM public.skill_relics WHERE character_id = v_owner_char),
            'character_snapshots', (SELECT count(*) FROM public.character_snapshots WHERE character_id = v_owner_char),
            'ai_parses',           (SELECT count(*) FROM public.day_plan_parses WHERE user_id = v_owner)
                                 + (SELECT count(*) FROM public.day_report_parses WHERE user_id = v_owner),
            'challenges',          (SELECT count(*) FROM public.challenges
                                    WHERE creator_id = v_owner OR opponent_id = v_owner),
            'alliances',           (SELECT count(*) FROM public.alliances WHERE creator_id = v_owner),
            'alliance_members',    (SELECT count(*) FROM public.alliance_members WHERE user_id = v_owner),
            'challenge_seals',     (SELECT count(*) FROM public.challenge_seals WHERE user_id = v_owner),
            'league_memberships',  (SELECT count(*) FROM public.league_memberships WHERE user_id = v_owner),
            'league_awards',       (SELECT count(*) FROM public.league_awards WHERE user_id = v_owner)) END,
        'others', jsonb_build_object(
            'future_league_memberships', (SELECT count(*) FROM public.league_memberships
                                          WHERE week_start > v_week AND NOT (user_id = ANY (v_special))),
            'current_week_unfinalize',   (SELECT count(*) FROM public.league_memberships
                                          WHERE week_start = v_week AND final_rank IS NOT NULL
                                            AND NOT (user_id = ANY (v_special))),
            'league_awards',             (SELECT count(*) FROM public.league_awards
                                          WHERE week_start >= v_week AND NOT (user_id = ANY (v_special))),
            'league_reports',            (SELECT count(*) FROM public.league_reports WHERE week_start > v_week),
            'affected_users',            (SELECT COALESCE(jsonb_agg(DISTINCT m.user_id), '[]')
                                          FROM public.league_memberships m
                                          WHERE NOT (m.user_id = ANY (v_special))
                                            AND (m.week_start > v_week
                                                 OR (m.week_start = v_week AND m.final_rank IS NOT NULL)))),
        'league_groups_future', (SELECT count(*) FROM public.league_groups WHERE week_start > v_week),
        'challenges_future', (SELECT count(*) FROM public.challenges c
                              WHERE NOT (c.creator_id = ANY (v_special)) AND NOT (c.opponent_id IS NOT NULL AND c.opponent_id = ANY (v_special))
                                AND (c.start_date > public._user_today(c.creator_id, v_now)
                                     OR c.created_at > v_now OR c.finished_at > v_now)),
        'alliances_future', (SELECT count(*) FROM public.alliances a
                             WHERE NOT (a.creator_id = ANY (v_special))
                               AND (a.start_date > public._user_today(a.creator_id, v_now)
                                    OR a.created_at > v_now OR a.finished_at > v_now)),
        'real_future', (
            SELECT COALESCE(jsonb_agg(x), '[]') FROM (
                SELECT c.profile_id AS user_id, c.name,
                       (SELECT count(*) FROM public.daily_plans p
                        WHERE p.character_id = c.id AND p.date > public._user_today(c.profile_id, v_now)) AS plans,
                       (SELECT count(*) FROM public.quests q JOIN public.daily_plans p ON p.id = q.daily_plan_id
                        WHERE p.character_id = c.id AND p.date > public._user_today(c.profile_id, v_now)) AS quests,
                       (SELECT count(*) FROM public.daily_reports r
                        WHERE r.character_id = c.id AND r.date > public._user_today(c.profile_id, v_now)) AS reports,
                       (SELECT count(*) FROM public.character_snapshots s
                        WHERE s.character_id = c.id AND s.snapshot_date > public._user_today(c.profile_id, v_now)) AS snapshots,
                       (SELECT count(*) FROM public.xp_transactions t
                        WHERE t.character_id = c.id AND t.created_at > v_now) AS xp_transactions
                FROM public.characters c
                WHERE NOT (c.profile_id = ANY (v_special))
            ) x
            WHERE x.plans + x.reports + x.snapshots + x.xp_transactions > 0),
        'divisions', v_div
    );

    IF NOT p_execute THEN
        RETURN v_plan || jsonb_build_object('executed', false);
    END IF;

    -- 1. bots: league rows (the auth users go through the admin API — the rest cascades)
    DELETE FROM public.league_reports WHERE reporter_id = ANY (v_bots) OR reported_user_id = ANY (v_bots);
    DELETE FROM public.league_awards WHERE user_id = ANY (v_bots);
    DELETE FROM public.league_memberships WHERE user_id = ANY (v_bots);

    -- 2. owner-test: all game data; the account and the character stay
    IF v_owner IS NOT NULL THEN
        DELETE FROM public.league_reports WHERE reporter_id = v_owner OR reported_user_id = v_owner;
        DELETE FROM public.league_awards WHERE user_id = v_owner;
        DELETE FROM public.league_memberships WHERE user_id = v_owner;
        DELETE FROM public.challenges WHERE creator_id = v_owner OR opponent_id = v_owner;
        DELETE FROM public.alliances WHERE creator_id = v_owner;
        DELETE FROM public.alliance_members WHERE user_id = v_owner;
        DELETE FROM public.challenge_seals WHERE user_id = v_owner;
        DELETE FROM public.day_plan_parses WHERE user_id = v_owner;
        DELETE FROM public.day_report_parses WHERE user_id = v_owner;
        IF v_owner_char IS NOT NULL THEN
            DELETE FROM public.daily_plans WHERE character_id = v_owner_char;
            DELETE FROM public.daily_reports WHERE character_id = v_owner_char;
            DELETE FROM public.daily_states WHERE character_id = v_owner_char;
            DELETE FROM public.xp_transactions WHERE character_id = v_owner_char;
            DELETE FROM public.skill_relics WHERE character_id = v_owner_char;
            DELETE FROM public.character_snapshots WHERE character_id = v_owner_char;
            DELETE FROM public.character_skills WHERE character_id = v_owner_char;
            UPDATE public.character_attributes SET value = 1 WHERE character_id = v_owner_char;
            UPDATE public.characters SET level = 1, total_xp = 0 WHERE id = v_owner_char;
        END IF;
        UPDATE public.profiles SET league_division = 1 WHERE id = v_owner;
    END IF;

    -- 3. the league of everyone: later weeks go, the current week is open again
    DELETE FROM public.league_reports WHERE week_start > v_week;
    DELETE FROM public.league_awards WHERE week_start >= v_week;
    DELETE FROM public.league_memberships WHERE week_start > v_week;
    UPDATE public.league_memberships
    SET final_points = NULL, final_rank = NULL, result = NULL, old_division = NULL, new_division = NULL,
        result_seen = false
    WHERE week_start = v_week AND final_rank IS NOT NULL;
    DELETE FROM public.league_groups g
    WHERE g.week_start > v_week
       OR NOT EXISTS (SELECT 1 FROM public.league_memberships m WHERE m.group_id = g.id);
    DELETE FROM public.app_settings
    WHERE key = 'league_catch_up_at' OR (key = 'league_week_opened' AND value > v_week::TEXT);

    -- challenges and alliances from the future or by bots
    DELETE FROM public.challenges c
    WHERE c.creator_id = ANY (v_bots) OR c.opponent_id = ANY (v_bots)
       OR c.start_date > public._user_today(c.creator_id, v_now)
       OR c.created_at > v_now OR c.finished_at > v_now;
    DELETE FROM public.alliances a
    WHERE a.creator_id = ANY (v_bots)
       OR a.start_date > public._user_today(a.creator_id, v_now)
       OR a.created_at > v_now OR a.finished_at > v_now;

    -- 5. divisions of the others
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_div) LOOP
        UPDATE public.profiles SET league_division = (v_row.value->>'after')::SMALLINT
        WHERE id = (v_row.value->>'user_id')::UUID AND NOT (id = ANY (v_special));
    END LOOP;

    RETURN v_plan || jsonb_build_object('executed', true, 'bot_ids', to_jsonb(v_bots));
END;
$$;

REVOKE ALL ON FUNCTION public.sim_cleanup_future(BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sim_cleanup_future(BOOLEAN) TO service_role;
