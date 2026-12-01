-- League points of a day and of a week (internal, no GRANT to clients).
--
-- _league_day_points(character, date) → { report, plan, total, eligible_minutes, completed_eligible_minutes }:
--   report = 5 when daily_reports has a row for the date;
--   eligible = quests of that date's plan with quest_counts_for_league = true and a duration
--              (duration_minutes, else hours × 60; > 0);
--   plan = round(10 × min(1, completed / eligible) × min(1, eligible / 120)), 0 when nothing is eligible;
--   total = min(15, report + plan).
-- _league_week_points(character, week_start) = Σ total over the 7 dates week_start … week_start + 6 (the user's dates).

CREATE OR REPLACE FUNCTION public._league_day_points(p_character_id UUID, p_date DATE)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_report_points CONSTANT INT     := 5;
    c_plan_points   CONSTANT INT     := 10;
    c_full_plan_min CONSTANT NUMERIC := 120;
    c_day_max       CONSTANT INT     := 15;

    v_report    INT := 0;
    v_eligible  NUMERIC := 0;
    v_completed NUMERIC := 0;
    v_plan      INT := 0;
BEGIN
    IF EXISTS (SELECT 1 FROM public.daily_reports WHERE character_id = p_character_id AND date = p_date) THEN
        v_report := c_report_points;
    END IF;

    SELECT COALESCE(sum(t.minutes), 0),
           COALESCE(sum(t.minutes) FILTER (WHERE t.status = 'completed'), 0)
    INTO v_eligible, v_completed
    FROM (
        SELECT q.status, COALESCE(q.duration_minutes::NUMERIC, q.hours * 60) AS minutes
        FROM public.quests q
        JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
        WHERE dp.character_id = p_character_id
          AND dp.date = p_date
          AND COALESCE(q.duration_minutes::NUMERIC, q.hours * 60) > 0
          AND public.quest_counts_for_league(q.id)
    ) t;

    IF v_eligible > 0 THEN
        v_plan := round(c_plan_points * LEAST(1, v_completed / v_eligible) * LEAST(1, v_eligible / c_full_plan_min));
    END IF;

    RETURN jsonb_build_object(
        'report',                     v_report,
        'plan',                       v_plan,
        'total',                      LEAST(c_day_max, v_report + v_plan),
        'eligible_minutes',           round(v_eligible),
        'completed_eligible_minutes', round(v_completed)
    );
END;
$$;

REVOKE ALL ON FUNCTION public._league_day_points(UUID, DATE) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._league_week_points(p_character_id UUID, p_week_start DATE)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(sum((public._league_day_points(p_character_id, p_week_start + i)->>'total')::INT), 0)::INT
    FROM generate_series(0, 6) i;
$$;

REVOKE ALL ON FUNCTION public._league_week_points(UUID, DATE) FROM PUBLIC, anon, authenticated;
