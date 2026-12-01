-- Weekly review «Твоя неделя» (docs/ai-context/league.md). Only the caller's own data; a week = the user's dates
-- Mon–Sun (daily_plans.date / daily_reports.date / skill_relics.earned_date); moments (xp_transactions, new skills)
-- are mapped to user dates by the profile's time zone and day boundary.
--
-- get_week_review(week_start) → { week_start, hours_by_skill [{skill_id, name, icon, primary_attribute, hours,
--   prev_hours}], total_hours, prev_total_hours, plan_completion_pct (null without an eligible plan), reports_count,
--   best_day {date, points} | null, streak_end, xp_gained, new_relics [...], new_skills [{name, icon}],
--   league {rank, group_size, result, division} | null }
--   Hours = hours of completed quests with a skill (the same hours the skills get).
-- get_week_review_list() → [week_start] of past weeks with any data, newest first, ≤ 26.

-- The moment the user's date `p_date` starts (date + day_start_time in the profile's zone; unknown zone → UTC)
CREATE OR REPLACE FUNCTION public._user_day_start(p_user_id UUID, p_date DATE)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tz    TEXT;
    v_start TIME;
BEGIN
    SELECT timezone, day_start_time INTO v_tz, v_start FROM public.profiles WHERE id = p_user_id;
    IF v_tz IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_tz) THEN
        v_tz := 'UTC';
    END IF;
    RETURN (p_date + COALESCE(v_start, '04:00'::TIME)) AT TIME ZONE v_tz;
END;
$$;

REVOKE ALL ON FUNCTION public._user_day_start(UUID, DATE) FROM PUBLIC, anon, authenticated;

-- Hours of completed skill quests per skill over the dates [p_from, p_to]
CREATE OR REPLACE FUNCTION public._skill_hours(p_character_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (skill_id UUID, hours NUMERIC)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT q.skill_id, sum(COALESCE(q.hours, 0))
    FROM public.quests q
    JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
    WHERE dp.character_id = p_character_id AND dp.date BETWEEN p_from AND p_to
      AND q.status = 'completed' AND q.skill_id IS NOT NULL
    GROUP BY q.skill_id;
$$;

REVOKE ALL ON FUNCTION public._skill_hours(UUID, DATE, DATE) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_week_review(p_week_start DATE)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me        UUID := auth.uid();
    v_char      UUID;
    v_week      DATE;
    v_end       DATE;
    v_from_ts   TIMESTAMPTZ;
    v_to_ts     TIMESTAMPTZ;
    v_hours     JSONB;
    v_total     NUMERIC;
    v_prev      NUMERIC;
    v_eligible  NUMERIC := 0;
    v_done      NUMERIC := 0;
    v_best      JSONB;
    v_best_pts  INT := 0;
    v_best_hrs  NUMERIC := -1;
    v_day       JSONB;
    v_day_hrs   NUMERIC;
    v_reports   INT;
    v_streak    INT;
    v_xp        INT;
    v_relics    JSONB;
    v_skills    JSONB;
    v_league    JSONB;
    v_member    RECORD;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT id INTO v_char FROM public.characters WHERE profile_id = v_me;
    IF v_char IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;
    IF p_week_start IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_DATE';
    END IF;

    v_week := date_trunc('week', p_week_start)::DATE;
    v_end := v_week + 6;
    v_from_ts := public._user_day_start(v_me, v_week);
    v_to_ts := public._user_day_start(v_me, v_week + 7);

    -- hours by skill: this week's skills and the ones practised the week before (a fall shows too)
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'skill_id', cs.id, 'name', cs.name, 'icon', cs.icon, 'primary_attribute', ad.code,
               'hours', round(COALESCE(cur.hours, 0), 2), 'prev_hours', round(COALESCE(prev.hours, 0), 2))
             ORDER BY COALESCE(cur.hours, 0) DESC, COALESCE(prev.hours, 0) DESC, cs.name), '[]'::jsonb),
           round(COALESCE(sum(cur.hours), 0), 2),
           round(COALESCE(sum(prev.hours), 0), 2)
    INTO v_hours, v_total, v_prev
    FROM public.character_skills cs
    LEFT JOIN public.attribute_definitions ad ON ad.id = cs.primary_attribute_id
    LEFT JOIN public._skill_hours(v_char, v_week, v_end) cur ON cur.skill_id = cs.id
    LEFT JOIN public._skill_hours(v_char, v_week - 7, v_week - 1) prev ON prev.skill_id = cs.id
    WHERE cs.character_id = v_char AND (cur.hours > 0 OR prev.hours > 0);

    -- plan completion and the best day (league points; a tie → more hours)
    FOR i IN 0..6 LOOP
        v_day := public._league_day_points(v_char, v_week + i);
        v_eligible := v_eligible + (v_day->>'eligible_minutes')::NUMERIC;
        v_done := v_done + (v_day->>'completed_eligible_minutes')::NUMERIC;
        SELECT COALESCE(sum(h.hours), 0) INTO v_day_hrs FROM public._skill_hours(v_char, v_week + i, v_week + i) h;
        IF (v_day->>'total')::INT > 0 AND ((v_day->>'total')::INT > v_best_pts
           OR ((v_day->>'total')::INT = v_best_pts AND v_day_hrs > v_best_hrs)) THEN
            v_best_pts := (v_day->>'total')::INT;
            v_best_hrs := v_day_hrs;
            v_best := jsonb_build_object('date', v_week + i, 'points', v_best_pts);
        END IF;
    END LOOP;

    SELECT count(*) INTO v_reports
    FROM public.daily_reports WHERE character_id = v_char AND date BETWEEN v_week AND v_end;

    -- the streak at the end of Sunday (noon of Sunday is Sunday for any day boundary 00:00–06:00)
    v_streak := COALESCE((public._streak_info(
                    v_char, public._user_day_start(v_me, v_end) + INTERVAL '8 hours')->>'current')::INT, 0);

    SELECT COALESCE(sum(amount), 0) INTO v_xp
    FROM public.xp_transactions
    WHERE character_id = v_char AND created_at >= v_from_ts AND created_at < v_to_ts;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'skill_id', r.skill_id, 'skill_name', cs.name, 'icon', cs.icon, 'primary_attribute', ad.code,
               'tier', r.tier)
             ORDER BY r.tier DESC, cs.name), '[]'::jsonb)
    INTO v_relics
    FROM public.skill_relics r
    JOIN public.character_skills cs ON cs.id = r.skill_id
    LEFT JOIN public.attribute_definitions ad ON ad.id = cs.primary_attribute_id
    WHERE r.character_id = v_char AND r.earned_date BETWEEN v_week AND v_end;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('name', cs.name, 'icon', cs.icon) ORDER BY cs.created_at),
                    '[]'::jsonb)
    INTO v_skills
    FROM public.character_skills cs
    WHERE cs.character_id = v_char AND cs.created_at >= v_from_ts AND cs.created_at < v_to_ts;

    -- the league week with the same Monday: the final rank, or the live one while it is not closed
    SELECT m.group_id, m.final_rank, m.result, m.new_division INTO v_member
    FROM public.league_memberships m
    WHERE m.user_id = v_me AND m.week_start = v_week;
    IF v_member.group_id IS NOT NULL THEN
        v_league := jsonb_build_object(
            'rank',       COALESCE(v_member.final_rank,
                                   (SELECT s.rank FROM public._league_group_standings(v_member.group_id) s
                                    WHERE s.user_id = v_me)),
            'group_size', (SELECT count(*) FROM public.league_memberships WHERE group_id = v_member.group_id),
            'result',     v_member.result,
            'division',   COALESCE(v_member.new_division,
                                   (SELECT league_division FROM public.profiles WHERE id = v_me)));
    END IF;

    RETURN jsonb_build_object(
        'week_start',          v_week,
        'hours_by_skill',      v_hours,
        'total_hours',         v_total,
        'prev_total_hours',    v_prev,
        'plan_completion_pct', CASE WHEN v_eligible > 0 THEN round(100 * v_done / v_eligible)::INT END,
        'reports_count',       v_reports,
        'best_day',            v_best,
        'streak_end',          v_streak,
        'xp_gained',           v_xp,
        'new_relics',          v_relics,
        'new_skills',          v_skills,
        'league',              v_league
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_week_review(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_week_review(DATE) TO authenticated;

-- Past weeks (before the user's current one) with a report, a completed quest or XP; newest first, ≤ 26
CREATE OR REPLACE FUNCTION public.get_week_review_list()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me      UUID := auth.uid();
    v_char    UUID;
    v_current DATE;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT id INTO v_char FROM public.characters WHERE profile_id = v_me;
    IF v_char IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;
    v_current := date_trunc('week', public._user_today(v_me))::DATE;

    RETURN COALESCE((
        SELECT jsonb_agg(w.week ORDER BY w.week DESC)
        FROM (
            SELECT DISTINCT date_trunc('week', d)::DATE AS week
            FROM (
                SELECT r.date AS d FROM public.daily_reports r WHERE r.character_id = v_char
                UNION ALL
                SELECT dp.date FROM public.daily_plans dp
                WHERE dp.character_id = v_char
                  AND EXISTS (SELECT 1 FROM public.quests q WHERE q.daily_plan_id = dp.id AND q.status = 'completed')
                UNION ALL
                SELECT public._user_today(v_me, x.created_at) FROM public.xp_transactions x
                WHERE x.character_id = v_char
            ) dates
            WHERE date_trunc('week', d)::DATE < v_current
            ORDER BY 1 DESC
            LIMIT 26
        ) w
    ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_week_review_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_week_review_list() TO authenticated;
