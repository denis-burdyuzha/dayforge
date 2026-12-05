-- Hours gained by the player's attributes and skills today / yesterday (docs/ai-context/attributes.md).
-- get_recent_gains() → {
--   today, yesterday: dates (the user's day, _user_today),
--   attributes: { <attribute code>: { today, yesterday } },
--   skills:     { <skill id>: { today, yesterday, week: [7 numbers, the oldest day first, today last] } }
-- }
-- Source: completed quests of the plans of those dates (the same credit as _recompute_attributes_from_quests:
-- the skill's primary attribute × 1.0, the secondary × 0.5). Only non-zero entries are listed. Own data only.

CREATE OR REPLACE FUNCTION public.get_recent_gains()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me    UUID := auth.uid();
    v_char  UUID;
    v_today DATE;
    v_attrs JSONB;
    v_skills JSONB;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT c.id INTO v_char FROM public.characters c WHERE c.profile_id = v_me;
    v_today := public._user_today(v_me);
    IF v_char IS NULL THEN
        RETURN jsonb_build_object('today', v_today, 'yesterday', v_today - 1,
                                  'attributes', '{}'::jsonb, 'skills', '{}'::jsonb);
    END IF;

    DROP TABLE IF EXISTS pg_temp._gain_q;
    CREATE TEMP TABLE _gain_q ON COMMIT DROP AS
    SELECT q.skill_id, p.date, COALESCE(q.hours, 0) AS hours
    FROM public.quests q
    JOIN public.daily_plans p ON p.id = q.daily_plan_id
    WHERE p.character_id = v_char AND q.status = 'completed' AND q.skill_id IS NOT NULL
      AND p.date BETWEEN v_today - 6 AND v_today;

    SELECT COALESCE(jsonb_object_agg(x.code, jsonb_build_object('today', x.t, 'yesterday', x.y)), '{}'::jsonb)
    INTO v_attrs
    FROM (
        SELECT ad.code,
               round(sum(g.hours * g.w) FILTER (WHERE g.date = v_today), 2) AS t,
               round(sum(g.hours * g.w) FILTER (WHERE g.date = v_today - 1), 2) AS y
        FROM (
            SELECT gq.date, gq.hours, t.attribute_id, t.w
            FROM _gain_q gq
            JOIN public.character_skills cs ON cs.id = gq.skill_id
            CROSS JOIN LATERAL (
                SELECT cs.primary_attribute_id AS attribute_id, 1.0 AS w WHERE cs.primary_attribute_id IS NOT NULL
                UNION ALL
                SELECT cs.secondary_attribute_id, 0.5 WHERE cs.secondary_attribute_id IS NOT NULL
                  AND cs.secondary_attribute_id IS DISTINCT FROM cs.primary_attribute_id
            ) t
            WHERE gq.date >= v_today - 1
        ) g
        JOIN public.attribute_definitions ad ON ad.id = g.attribute_id
        GROUP BY ad.code
    ) x;

    SELECT COALESCE(jsonb_object_agg(s.skill_id, jsonb_build_object(
               'today', s.t, 'yesterday', s.y, 'week', s.week)), '{}'::jsonb)
    INTO v_skills
    FROM (
        SELECT gq.skill_id,
               round(COALESCE(sum(gq.hours) FILTER (WHERE gq.date = v_today), 0), 2) AS t,
               round(COALESCE(sum(gq.hours) FILTER (WHERE gq.date = v_today - 1), 0), 2) AS y,
               (SELECT jsonb_agg(round(COALESCE((SELECT sum(g2.hours) FROM _gain_q g2
                                                 WHERE g2.skill_id = gq.skill_id AND g2.date = d::DATE), 0), 2)
                                 ORDER BY d)
                FROM generate_series(v_today - 6, v_today, INTERVAL '1 day') d) AS week
        FROM _gain_q gq
        GROUP BY gq.skill_id
    ) s;

    RETURN jsonb_build_object('today', v_today, 'yesterday', v_today - 1,
                              'attributes', v_attrs, 'skills', v_skills);
END;
$$;

REVOKE ALL ON FUNCTION public.get_recent_gains() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_recent_gains() TO authenticated;
