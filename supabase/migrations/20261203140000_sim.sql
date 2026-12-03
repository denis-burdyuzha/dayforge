-- Simulator support: settings, a virtual clock, league catch-up, service-role simulation functions.
-- docs/ai-context/simulator.md. Before the beta: `npm run sim:disable` (sim_disable() + bots deleted).
--
-- 1. app_settings(key, value) — no client access. _sim_enabled() = row sim_enabled = 'true' (absent by default).
-- 2. _now() = app.sim_now of the transaction (set by sim_act_as) → app_settings.sim_virtual_now (only while sim is
--    enabled) → now(). Without settings _now() = now(). Every game rule that reads the clock uses it: the user's day,
--    editable dates, planned_at / scheduled_at, the streak, the league week, snapshots, skill form, relic dates, the
--    week review (through _user_today), column defaults of game rows.
-- 3. sim_act_as / sim_set_virtual_now / sim_open_week / sim_finalize_week / sim_reset / sim_disable — service_role
--    only; all but sim_reset / sim_disable raise SIM_DISABLED unless sim is enabled.
-- 4. get_server_now() — the clock the client computes «today», the league week and the countdown from.
-- 5. _league_catch_up(): closes every week whose results time (Tue 06:00 Chisinau) has passed by _now() and still
--    has unranked members, oldest first, then opens the current week if it has no groups. pg_cron and get_my_league
--    (at most once per 10 minutes of _now(), app_settings.league_catch_up_at) go through it; the opened week is
--    remembered (league_week_opened) so an empty week is not reopened on every run. While a virtual time is
--    set, the cron jobs do nothing (the simulator moves the weeks); their local-hour check uses the real now().

-- ── 1. Settings ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._sim_enabled()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'sim_enabled' AND value = 'true');
$$;

REVOKE ALL ON FUNCTION public._sim_enabled() FROM PUBLIC, anon, authenticated;

-- ── 2. The clock ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._now()
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(
        NULLIF(current_setting('app.sim_now', true), '')::TIMESTAMPTZ,
        (SELECT value::TIMESTAMPTZ FROM public.app_settings
         WHERE key = 'sim_virtual_now' AND public._sim_enabled()),
        now());
$$;

REVOKE ALL ON FUNCTION public._now() FROM PUBLIC, anon, authenticated;

-- a virtual time is set (cron stays idle)
CREATE OR REPLACE FUNCTION public._sim_virtual_time_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public._sim_enabled()
       AND EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'sim_virtual_now');
$$;

REVOKE ALL ON FUNCTION public._sim_virtual_time_active() FROM PUBLIC, anon, authenticated;


-- ── The game clock: functions re-created from their last versions, now() → _now() ──
-- _user_today (last: 20261129160000_streak.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._user_today(p_user_id UUID, p_now TIMESTAMPTZ DEFAULT public._now())
RETURNS DATE
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tz    TEXT;
    v_start TIME;
    v_local TIMESTAMP;
BEGIN
    SELECT timezone, day_start_time INTO v_tz, v_start FROM public.profiles WHERE id = p_user_id;
    BEGIN
        v_local := p_now AT TIME ZONE COALESCE(v_tz, 'UTC');
    EXCEPTION WHEN OTHERS THEN
        v_local := p_now AT TIME ZONE 'UTC';
    END;
    RETURN (v_local - COALESCE(v_start, '04:00'::TIME))::DATE;
END;
$$;

-- _streak_info (last: 20261129160000_streak.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._streak_info(p_character_id UUID, p_now TIMESTAMPTZ DEFAULT public._now())
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_window CONSTANT INT := 730;
    v_user_id     UUID;
    v_today       DATE;
    v_done        DATE[];
    v_today_done  BOOLEAN;
    v_last        DATE;
    v_day         DATE;
    v_run         INT := 0;
    v_longest     INT := 0;
    v_frozen      DATE[] := '{}';
    v_weeks       DATE[] := '{}';
    v_week        DATE;
    v_break_on    DATE;
    v_break_run   INT := 0;
    v_week_out    JSONB := '[]'::jsonb;
    v_status      TEXT;
    v_monday      DATE;
BEGIN
    SELECT profile_id INTO v_user_id FROM public.characters WHERE id = p_character_id;
    IF v_user_id IS NULL THEN
        RETURN NULL;
    END IF;
    v_today := public._user_today(v_user_id, p_now);

    SELECT COALESCE(array_agg(date ORDER BY date), '{}') INTO v_done
    FROM public.daily_reports
    WHERE character_id = p_character_id AND date BETWEEN v_today - c_window AND v_today;

    v_today_done := v_today = ANY (v_done);
    v_last := CASE WHEN v_today_done THEN v_today ELSE v_today - 1 END;

    IF cardinality(v_done) > 0 THEN
        v_day := v_done[1];
        WHILE v_day <= v_last LOOP
            IF v_day = ANY (v_done) THEN
                v_run := v_run + 1;
                v_longest := GREATEST(v_longest, v_run);
            ELSIF v_run > 0 THEN
                v_week := date_trunc('week', v_day)::DATE;
                IF v_week = ANY (v_weeks) THEN
                    v_break_on := v_day;
                    v_break_run := v_run;
                    v_run := 0;
                    v_frozen := '{}';
                    v_weeks := '{}';
                ELSE
                    v_frozen := v_frozen || v_day;
                    v_weeks := v_weeks || v_week;
                END IF;
            END IF;
            v_day := v_day + 1;
        END LOOP;
    END IF;

    v_monday := date_trunc('week', v_today)::DATE;
    FOR i IN 0..6 LOOP
        v_day := v_monday + i;
        v_status := CASE
            WHEN v_day = ANY (v_done) THEN 'done'
            WHEN v_day = ANY (v_frozen) THEN 'frozen'
            WHEN v_day = v_today THEN 'today'
            WHEN v_day > v_today THEN 'future'
            ELSE 'missed'
        END;
        v_week_out := v_week_out || jsonb_build_array(jsonb_build_object('date', v_day, 'status', v_status));
    END LOOP;

    RETURN jsonb_build_object(
        'current',         v_run,
        'longest',         v_longest,
        'frozen_dates',    to_jsonb(v_frozen),
        'today_done',      v_today_done,
        'broken_recently', v_run <= 1 AND v_break_on IS NOT NULL AND v_break_on >= v_today - 3
                           AND v_break_run >= 3,
        'broken_on',       v_break_on,
        'today',           v_today,
        'week',            v_week_out
    );
END;
$$;

-- _assert_date_editable (last: 20261130120000_editable_dates.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._assert_date_editable(
    p_character_id UUID,
    p_date         DATE,
    p_now          TIMESTAMPTZ DEFAULT public._now()
)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_today DATE;
BEGIN
    SELECT public._user_today(c.profile_id, p_now) INTO v_today
    FROM public.characters c
    WHERE c.id = p_character_id;
    IF v_today IS NULL OR p_date IS NULL OR p_date NOT IN (v_today, v_today - 1) THEN
        RAISE EXCEPTION USING MESSAGE = 'DATE_NOT_EDITABLE',
            DETAIL = jsonb_build_object('date', p_date, 'today', v_today)::TEXT;
    END IF;
END;
$$;

-- _league_week_start (last: 20261201140000_league.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._league_week_start(p_at TIMESTAMPTZ DEFAULT public._now())
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT date_trunc('week', p_at AT TIME ZONE 'Europe/Chisinau')::DATE;
$$;

-- create_quest (last: 20261128120000_lock_game_data.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.create_quest(
    p_date             DATE,
    p_title            TEXT,
    p_start_time       TIME DEFAULT NULL,
    p_duration_minutes INT  DEFAULT NULL,
    p_skill_id         UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_character_id UUID := public._current_character_id();
    v_title        TEXT := public._check_quest_fields(p_title, p_duration_minutes);
    v_skill_name   TEXT := public._own_skill_name(v_character_id, p_skill_id);
    v_plan_id      UUID := public._ensure_daily_plan(v_character_id, p_date);
    v_quest        public.quests;
BEGIN
    INSERT INTO public.quests (daily_plan_id, title, status, position, skill_id, skill_name, hours,
                               start_time, duration_minutes, source, planned_at, scheduled_at)
    VALUES (v_plan_id, v_title, 'pending',
            (SELECT COALESCE(max(position), 0) + 1 FROM public.quests WHERE daily_plan_id = v_plan_id),
            p_skill_id, v_skill_name, round(p_duration_minutes / 60.0, 2),
            p_start_time, p_duration_minutes, 'manual', public._now(), public._now())
    RETURNING * INTO v_quest;
    RETURN to_jsonb(v_quest);
END;
$$;

-- update_quest (last: 20261128120000_lock_game_data.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.update_quest(
    p_quest_id         UUID,
    p_title            TEXT,
    p_date             DATE,
    -- full state of the editable fields: an omitted value means NULL (no time / no duration / no skill)
    p_start_time       TIME DEFAULT NULL,
    p_duration_minutes INT  DEFAULT NULL,
    p_skill_id         UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_character_id UUID := public._current_character_id();
    v_title        TEXT;
    v_skill_name   TEXT;
    v_old          RECORD;
    v_plan_id      UUID;
    v_moved        BOOLEAN;
    v_rescheduled  BOOLEAN;
    v_quest        public.quests;
BEGIN
    SELECT q.*, dp.date AS plan_date INTO v_old
    FROM public.quests q
    JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
    WHERE q.id = p_quest_id AND dp.character_id = v_character_id
    FOR UPDATE OF q;
    IF v_old.id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'QUEST_NOT_FOUND';
    END IF;
    IF p_date IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_DATE';
    END IF;

    v_title := public._check_quest_fields(p_title, p_duration_minutes);
    v_moved := p_date IS DISTINCT FROM v_old.plan_date;
    v_rescheduled := v_moved OR p_start_time IS DISTINCT FROM v_old.start_time;

    IF v_old.status = 'completed' THEN
        IF v_rescheduled
           OR p_duration_minutes IS DISTINCT FROM v_old.duration_minutes
           OR p_skill_id IS DISTINCT FROM v_old.skill_id THEN
            RAISE EXCEPTION USING MESSAGE = 'QUEST_COMPLETED';
        END IF;
        UPDATE public.quests SET title = v_title, updated_at = public._now()
        WHERE id = p_quest_id
        RETURNING * INTO v_quest;
        RETURN to_jsonb(v_quest);
    END IF;

    v_skill_name := public._own_skill_name(v_character_id, p_skill_id);
    v_plan_id := v_old.daily_plan_id;
    IF v_moved THEN
        v_plan_id := public._ensure_daily_plan(v_character_id, p_date);
    END IF;

    UPDATE public.quests
    SET title            = v_title,
        daily_plan_id    = v_plan_id,
        position         = CASE WHEN v_moved
                                THEN (SELECT COALESCE(max(position), 0) + 1 FROM public.quests
                                      WHERE daily_plan_id = v_plan_id)
                                ELSE position END,
        start_time       = p_start_time,
        duration_minutes = p_duration_minutes,
        hours            = COALESCE(round(p_duration_minutes / 60.0, 2), hours),
        skill_id         = p_skill_id,
        skill_name       = v_skill_name,
        scheduled_at     = CASE WHEN v_rescheduled THEN public._now() ELSE scheduled_at END,
        updated_at       = public._now()
    WHERE id = p_quest_id
    RETURNING * INTO v_quest;
    RETURN to_jsonb(v_quest);
END;
$$;

-- apply_day_plan (last: 20261129140000_plan_two_days.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.apply_day_plan(
    p_plan_date DATE,
    p_items     JSONB,
    p_parse_id  UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_min_duration   CONSTANT INT := 5;
    c_max_duration   CONSTANT INT := 480;
    c_max_plan_min   CONSTANT INT := 960;
    c_max_items      CONSTANT INT := 30;

    v_user_id        UUID;
    v_character_id   UUID;
    v_parse          RECORD;
    v_claimed        UUID;
    v_existing       RECORD;
    v_plan_id        UUID;
    v_next_position  INT;

    v_item           JSONB;
    v_date           DATE;
    v_title          TEXT;
    v_start_text     TEXT;
    v_start          TIME;
    v_duration       INT;
    v_skill          RECORD;
    v_quest_id       UUID;

    v_dates          DATE[] := ARRAY[]::DATE[];
    v_new_min        INT[] := ARRAY[0, 0]; -- [plan date, next day]
    v_existing_min   INT;
    v_total_min      INT := 0;
    v_idx            INT;

    v_quests_out     JSONB := '[]'::jsonb;
    v_new_skills     JSONB := '[]'::jsonb;
    v_result         JSONB;
BEGIN
    -- 1. Auth + character (row lock serialises concurrent applies of the same user)
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;

    SELECT id INTO v_character_id
    FROM public.characters
    WHERE profile_id = v_user_id
    FOR UPDATE;

    IF v_character_id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;

    -- 2. The parse must be the user's own successful plan parse for this date
    SELECT id, user_id, plan_date, status INTO v_parse
    FROM public.day_plan_parses
    WHERE id = p_parse_id;

    IF v_parse.id IS NULL OR v_parse.user_id <> v_user_id OR v_parse.status <> 'ok'
       OR v_parse.plan_date <> p_plan_date THEN
        RAISE EXCEPTION USING MESSAGE = 'PARSE_NOT_FOUND';
    END IF;

    -- 3. Idempotency: claim the parse; a repeat (even a concurrent one) gets the stored result back
    INSERT INTO public.day_plan_applications (parse_id, user_id, plan_date)
    VALUES (p_parse_id, v_user_id, p_plan_date)
    ON CONFLICT (parse_id) DO NOTHING
    RETURNING parse_id INTO v_claimed;

    IF v_claimed IS NULL THEN
        SELECT user_id, result INTO v_existing
        FROM public.day_plan_applications
        WHERE parse_id = p_parse_id;
        IF v_existing.user_id <> v_user_id OR v_existing.result IS NULL THEN
            RAISE EXCEPTION USING MESSAGE = 'PARSE_NOT_FOUND';
        END IF;
        RETURN v_existing.result || jsonb_build_object('replayed', true);
    END IF;

    -- 4. Validate the items and count the minutes they add per date
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
       OR jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > c_max_items THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_ITEMS';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        IF jsonb_typeof(v_item) <> 'object' OR jsonb_typeof(v_item->'skill') <> 'object'
           OR jsonb_typeof(v_item->'title') <> 'string'
           OR btrim(v_item->>'title') = '' OR length(btrim(v_item->>'title')) > 120 THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_ITEMS';
        END IF;
        IF (v_item->>'date') IS NOT NULL
           AND ((v_item->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
                OR (v_item->>'date')::DATE NOT IN (p_plan_date, p_plan_date + 1)) THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_ITEMS';
        END IF;
        v_start_text := v_item->>'start_time';
        IF v_start_text IS NOT NULL AND v_start_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_ITEMS';
        END IF;
        IF jsonb_typeof(v_item->'duration_minutes') IS DISTINCT FROM 'number'
           OR (v_item->>'duration_minutes')::NUMERIC <> trunc((v_item->>'duration_minutes')::NUMERIC) THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_DURATION';
        END IF;
        v_duration := (v_item->>'duration_minutes')::INT;
        IF v_duration < c_min_duration OR v_duration > c_max_duration THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_DURATION',
                DETAIL = jsonb_build_object('durationMinutes', v_duration, 'min', c_min_duration,
                                            'max', c_max_duration)::TEXT;
        END IF;
        v_date := COALESCE((v_item->>'date')::DATE, p_plan_date);
        v_idx := CASE WHEN v_date = p_plan_date THEN 1 ELSE 2 END;
        v_new_min[v_idx] := v_new_min[v_idx] + v_duration;
    END LOOP;

    -- 5. Plan limit per date: pending quests of the date + this apply's items of the date ≤ 960 minutes
    FOR v_idx IN 1..2 LOOP
        CONTINUE WHEN v_idx = 2 AND v_new_min[v_idx] = 0;
        v_date := p_plan_date + (v_idx - 1);
        SELECT COALESCE(sum(COALESCE(q.duration_minutes, round(q.hours * 60)::INT, 0)), 0)::INT
        INTO v_existing_min
        FROM public.quests q
        JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
        WHERE dp.character_id = v_character_id AND dp.date = v_date AND q.status = 'pending';

        IF v_existing_min + v_new_min[v_idx] > c_max_plan_min THEN
            RAISE EXCEPTION USING MESSAGE = 'PLAN_HOURS_LIMIT',
                DETAIL = jsonb_build_object('date', v_date, 'existingMinutes', v_existing_min,
                                            'newMinutes', v_new_min[v_idx],
                                            'totalMinutes', v_existing_min + v_new_min[v_idx],
                                            'limit', c_max_plan_min)::TEXT;
        END IF;
        IF v_idx = 1 THEN
            v_total_min := v_existing_min + v_new_min[v_idx];
        END IF;
    END LOOP;

    -- 6. Create the quests in date and time order (items without a time last, then in the given order)
    FOR v_item IN
        SELECT e.value
        FROM jsonb_array_elements(p_items) WITH ORDINALITY e(value, ord)
        ORDER BY COALESCE(e.value->>'date', p_plan_date::TEXT), (e.value->>'start_time') IS NULL,
                 (e.value->>'start_time'), e.ord
    LOOP
        v_date     := COALESCE((v_item->>'date')::DATE, p_plan_date);
        v_title    := btrim(v_item->>'title');
        v_start    := (v_item->>'start_time')::TIME;
        v_duration := (v_item->>'duration_minutes')::INT;
        v_plan_id  := public._ensure_daily_plan(v_character_id, v_date);

        SELECT * INTO v_skill
        FROM public._resolve_event_skill(v_character_id, v_item->'skill', 'INVALID_ITEMS');
        IF v_skill.created THEN
            v_new_skills := v_new_skills || jsonb_build_array(jsonb_build_object(
                'id', v_skill.skill_id, 'name', v_skill.skill_name, 'icon', v_skill.icon,
                'attributes', to_jsonb(v_skill.codes)));
        END IF;

        SELECT COALESCE(max(position), -1) + 1 INTO v_next_position
        FROM public.quests WHERE daily_plan_id = v_plan_id;

        INSERT INTO public.quests (daily_plan_id, title, status, position, hours, skill_id, skill_name,
                                   start_time, duration_minutes, source, planned_at, scheduled_at)
        VALUES (v_plan_id, v_title, 'pending', v_next_position, round(v_duration / 60.0, 2),
                v_skill.skill_id, v_skill.skill_name, v_start, v_duration, 'ai_plan', public._now(), public._now())
        RETURNING id INTO v_quest_id;

        v_quests_out := v_quests_out || jsonb_build_array(jsonb_build_object(
            'id', v_quest_id, 'title', v_title, 'date', v_date, 'startTime', to_char(v_start, 'HH24:MI'),
            'durationMinutes', v_duration, 'skillId', v_skill.skill_id, 'skillName', v_skill.skill_name,
            'createdSkill', v_skill.created));
    END LOOP;

    v_result := jsonb_build_object(
        'success',      true,
        'planId',       public._ensure_daily_plan(v_character_id, p_plan_date),
        'planDate',     p_plan_date,
        'quests',       v_quests_out,
        'newSkills',    v_new_skills,
        'totalMinutes', v_total_min
    );

    UPDATE public.day_plan_applications SET result = v_result WHERE parse_id = p_parse_id;

    RETURN v_result;
END;
$$;

-- save_daily_report (last: 20261130120000_editable_dates.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.save_daily_report(p_date DATE, p_content TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_character_id UUID := public._current_character_id();
    v_report       public.daily_reports;
BEGIN
    IF p_date IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_DATE';
    END IF;
    PERFORM public._assert_date_editable(v_character_id, p_date);
    IF p_content IS NULL OR btrim(p_content) = '' OR length(p_content) > 20000 THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_CONTENT';
    END IF;
    INSERT INTO public.daily_reports (character_id, date, content)
    VALUES (v_character_id, p_date, p_content)
    ON CONFLICT (character_id, date) DO UPDATE
    SET content = EXCLUDED.content, updated_at = public._now()
    RETURNING * INTO v_report;
    RETURN jsonb_build_object('id', v_report.id, 'character_id', v_report.character_id, 'date', v_report.date,
                              'content', v_report.content, 'created_at', v_report.created_at);
END;
$$;

-- _complete_quest_core (last: 20261130130000_skill_relics.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._complete_quest_core(
    p_character_id UUID,
    p_quest_id     UUID,
    p_skill_id     UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_base_xp_multiplier        CONSTANT INT := 10;
    c_skill_base_xp_multiplier  CONSTANT INT := 10;

    v_title             TEXT;
    v_hours             NUMERIC;
    v_plan_date         DATE;
    v_old_total_xp      INT;
    v_old_level         INT;
    v_new_total_xp      INT;
    v_new_level         INT;
    v_lvl               INT;
    v_threshold         INT;
    v_next_threshold    INT;

    v_effects           JSONB;
    v_character_xp_gain INT := 0;
    v_skill_xp_gain     INT := 0;
    v_attr_changes      JSONB := '[]'::jsonb;
    v_attr_elem         JSONB;
    v_attr_id           UUID;
    v_attr_amount       INT;
    v_attrs_updated_cnt INT := 0;

    v_skill_old_xp      INT;
    v_skill_new_xp      INT;
    v_skill_level       INT := 0;
    v_new_relics        JSONB := '[]'::jsonb;
BEGIN
    SELECT q.title, q.hours, dp.date INTO v_title, v_hours, v_plan_date
    FROM public.quests q
    JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
    WHERE q.id = p_quest_id;

    SELECT total_xp, level INTO v_old_total_xp, v_old_level
    FROM public.characters
    WHERE id = p_character_id;

    -- 1. Mark quest completed
    UPDATE public.quests
    SET status = 'completed'
    WHERE id = p_quest_id;

    -- 2. ONE call to the calculate_quest_effects engine — only for a quest with a skill
    IF p_skill_id IS NOT NULL THEN
        v_effects := public.calculate_quest_effects(p_skill_id, v_hours);

        v_character_xp_gain := COALESCE((v_effects->>'characterXp')::INT, 10);
        v_skill_xp_gain     := COALESCE((v_effects->>'skillXp')::INT, 0);
        v_attr_changes      := COALESCE(v_effects->'attributeChanges', '[]'::jsonb);
    END IF;

    -- 3. Character XP & level
    v_new_total_xp := v_old_total_xp + v_character_xp_gain;
    v_new_level    := 1;
    v_lvl          := 2;
    LOOP
        v_threshold := c_base_xp_multiplier * v_lvl * (v_lvl - 1);
        IF v_threshold <= v_new_total_xp THEN
            v_new_level := v_lvl;
            v_lvl       := v_lvl + 1;
        ELSE
            EXIT;
        END IF;
    END LOOP;
    v_next_threshold := c_base_xp_multiplier * (v_new_level + 1) * v_new_level;

    IF v_character_xp_gain > 0 THEN
        INSERT INTO public.xp_transactions (character_id, amount, reason)
        VALUES (p_character_id, v_character_xp_gain, 'Квест выполнен: ' || v_title);

        UPDATE public.characters
        SET total_xp = v_new_total_xp,
            level    = v_new_level
        WHERE id = p_character_id;
    END IF;

    -- 4. Attribute updates
    FOR v_attr_elem IN SELECT * FROM jsonb_array_elements(v_attr_changes)
    LOOP
        v_attr_id     := (v_attr_elem->>'attributeId')::UUID;
        v_attr_amount := COALESCE((v_attr_elem->>'amount')::INT, 1);

        IF v_attr_id IS NOT NULL THEN
            UPDATE public.character_attributes
            SET value = value + v_attr_amount
            WHERE character_id = p_character_id
              AND attribute_id = v_attr_id;

            v_attrs_updated_cnt := v_attrs_updated_cnt + 1;
        END IF;
    END LOOP;

    -- 5. Skill progression
    IF p_skill_id IS NOT NULL THEN
        SELECT total_xp INTO v_skill_old_xp
        FROM public.character_skills
        WHERE id = p_skill_id;

        v_skill_new_xp := COALESCE(v_skill_old_xp, 0) + v_skill_xp_gain;

        v_skill_level := 1;
        v_lvl         := 2;
        LOOP
            v_threshold := c_skill_base_xp_multiplier * v_lvl * (v_lvl - 1);
            IF v_threshold <= v_skill_new_xp THEN
                v_skill_level := v_lvl;
                v_lvl         := v_lvl + 1;
            ELSE
                EXIT;
            END IF;
        END LOOP;

        UPDATE public.character_skills
        SET total_hours       = total_hours + COALESCE(v_hours, 0),
            total_xp          = v_skill_new_xp,
            last_practiced_at = public._now()
        WHERE id = p_skill_id;
    END IF;

    -- 5b. Relics: every hour threshold the skill has crossed and doesn't hold yet (before the snapshot)
    IF p_skill_id IS NOT NULL THEN
        v_new_relics := public._grant_relics(p_character_id, p_skill_id, v_plan_date);
    END IF;

    -- 6. Daily snapshot for the date the credit belongs to (the quest's plan date)
    PERFORM public._upsert_character_snapshot(p_character_id, v_plan_date);

    RETURN jsonb_build_object(
        'success',            true,
        'xpAwarded',          v_character_xp_gain,
        'oldLevel',           v_old_level,
        'newLevel',           v_new_level,
        'nextLevelThreshold', v_next_threshold,
        'attributeGained',    v_attrs_updated_cnt,
        'skillXpGained',      v_skill_xp_gain,
        'skillLevel',         v_skill_level,
        'new_relics',         v_new_relics
    );
END;
$$;

-- calculate_quest_effects (last: 20260916163000_quest_effects_engine.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.calculate_quest_effects(
    p_skill_id UUID,
    p_hours NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    c_form_grace_days       CONSTANT INT := 3;
    c_form_decay_per_day    CONSTANT INT := 5;
    c_form_min              CONSTANT INT := 20;

    v_last_practiced        TIMESTAMPTZ;
    v_primary_attr_id       UUID;
    v_secondary_attr_id     UUID;

    v_days_since            INT;
    v_form_percentage       INT;
    v_form_multiplier       NUMERIC;

    v_skill_xp              INT := 0;
    v_character_xp          INT := 0;
    v_attr_changes          JSONB := '[]'::jsonb;
    v_effective_hours       NUMERIC;
BEGIN
    v_effective_hours := COALESCE(p_hours, 1);

    -- Character XP = p_hours * 10 (rounded)
    v_character_xp := ROUND(v_effective_hours * 10)::INT;

    -- Fetch skill state if skill_id is provided
    IF p_skill_id IS NOT NULL THEN
        SELECT last_practiced_at, primary_attribute_id, secondary_attribute_id
        INTO v_last_practiced, v_primary_attr_id, v_secondary_attr_id
        FROM public.character_skills
        WHERE id = p_skill_id;
    END IF;

    -- Calculate Form percentage and Form multiplier
    IF p_skill_id IS NOT NULL THEN
        IF v_last_practiced IS NULL THEN
            v_form_percentage := 100;
        ELSE
            v_days_since := EXTRACT(DAY FROM (public._now() - v_last_practiced))::INT;
            IF v_days_since <= c_form_grace_days THEN
                v_form_percentage := 100;
            ELSE
                v_form_percentage := GREATEST(
                    c_form_min,
                    100 - (v_days_since - c_form_grace_days) * c_form_decay_per_day
                );
            END IF;
        END IF;

        v_form_multiplier :=
            CASE
                WHEN v_form_percentage >= 90 THEN 1.0
                WHEN v_form_percentage >= 70 THEN 0.9
                WHEN v_form_percentage >= 40 THEN 0.75
                ELSE                              0.5
            END;

        -- Skill XP = p_hours * 20 * form_multiplier (rounded)
        v_skill_xp := ROUND(COALESCE(p_hours, 0) * 20 * v_form_multiplier)::INT;
    ELSE
        v_skill_xp := 0;
    END IF;

    -- Attribute changes array: {attributeId, amount: 1} for non-null attribute IDs
    IF v_primary_attr_id IS NOT NULL THEN
        v_attr_changes := v_attr_changes || jsonb_build_array(
            jsonb_build_object('attributeId', v_primary_attr_id, 'amount', 1)
        );
    END IF;

    IF v_secondary_attr_id IS NOT NULL AND v_secondary_attr_id <> v_primary_attr_id THEN
        v_attr_changes := v_attr_changes || jsonb_build_array(
            jsonb_build_object('attributeId', v_secondary_attr_id, 'amount', 1)
        );
    END IF;

    RETURN jsonb_build_object(
        'characterXp',      v_character_xp,
        'skillXp',          v_skill_xp,
        'attributeChanges', v_attr_changes
    );
END;
$$;

-- _grant_relics (last: 20261130130000_skill_relics.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._grant_relics(p_character_id UUID, p_skill_id UUID, p_date DATE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_skill RECORD;
    v_new   JSONB;
BEGIN
    SELECT cs.id, cs.name, cs.icon, cs.total_hours, ad.code AS primary_attribute INTO v_skill
    FROM public.character_skills cs
    LEFT JOIN public.attribute_definitions ad ON ad.id = cs.primary_attribute_id
    WHERE cs.id = p_skill_id AND cs.character_id = p_character_id;
    IF v_skill.id IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    WITH ins AS (
        INSERT INTO public.skill_relics (character_id, skill_id, tier, earned_date)
        SELECT p_character_id, p_skill_id, t, COALESCE(p_date, (public._now() AT TIME ZONE 'UTC')::DATE)
        FROM generate_series(1, public._relic_tier_for_hours(v_skill.total_hours)) t
        ON CONFLICT (skill_id, tier) DO NOTHING
        RETURNING tier
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'skill_id', v_skill.id, 'skill_name', v_skill.name, 'icon', v_skill.icon,
               'primary_attribute', v_skill.primary_attribute, 'tier', ins.tier)
             ORDER BY ins.tier), '[]'::jsonb)
    INTO v_new
    FROM ins;
    RETURN v_new;
END;
$$;

-- _upsert_character_snapshot (last: 20261130130000_skill_relics.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public._upsert_character_snapshot(
    p_character_id UUID,
    p_date         DATE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_level        INT;
    v_total_xp     INT;
    v_attributes   JSONB;
    v_top_skills   JSONB;
    v_skills_count INT;
    v_streak       INT;
    v_relics       JSONB;
BEGIN
    SELECT level, total_xp INTO v_level, v_total_xp
    FROM public.characters
    WHERE id = p_character_id;

    IF NOT FOUND OR p_date IS NULL THEN
        RETURN;
    END IF;

    SELECT jsonb_object_agg(ad.code, COALESCE(ca.value, 0)) INTO v_attributes
    FROM public.attribute_definitions ad
    LEFT JOIN public.character_attributes ca
           ON ca.attribute_id = ad.id AND ca.character_id = p_character_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'icon', t.icon, 'level', public._skill_level_for_xp(t.total_xp),
               'total_xp', t.total_xp, 'total_hours', t.total_hours)
             ORDER BY t.total_xp DESC, t.total_hours DESC, t.created_at, t.id), '[]'::jsonb)
    INTO v_top_skills
    FROM (
        SELECT cs.id, cs.name, cs.icon, cs.total_xp, cs.total_hours, cs.created_at
        FROM public.character_skills cs
        WHERE cs.character_id = p_character_id
        ORDER BY cs.total_xp DESC, cs.total_hours DESC, cs.created_at, cs.id
        LIMIT 5
    ) t;

    SELECT count(*) INTO v_skills_count
    FROM public.character_skills
    WHERE character_id = p_character_id;

    v_streak := COALESCE((public._streak_info(p_character_id)->>'current')::INT, 0);
    v_relics := public._top_relics(p_character_id);

    INSERT INTO public.character_snapshots
        (character_id, snapshot_date, level, tier, total_xp, attributes, aspect, top_skills, skills_count, streak,
         relics)
    VALUES
        (p_character_id, p_date, v_level, public._snapshot_tier(v_level), v_total_xp,
         COALESCE(v_attributes, '{}'::jsonb), public._snapshot_aspect(v_attributes), v_top_skills,
         v_skills_count, v_streak, v_relics)
    ON CONFLICT (character_id, snapshot_date) DO UPDATE
    SET level        = EXCLUDED.level,
        tier         = EXCLUDED.tier,
        total_xp     = EXCLUDED.total_xp,
        attributes   = EXCLUDED.attributes,
        aspect       = EXCLUDED.aspect,
        top_skills   = EXCLUDED.top_skills,
        skills_count = EXCLUDED.skills_count,
        streak       = EXCLUDED.streak,
        relics       = EXCLUDED.relics,
        updated_at   = public._now();
END;
$$;

-- complete_onboarding (last: 20261129150000_character_name.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.complete_onboarding(
    p_username            TEXT,
    p_character_name      TEXT,
    p_class_id            TEXT,
    p_starting_directions TEXT[],
    p_local_date          DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id            UUID := auth.uid();
    v_character_id       UUID;
    v_character_name     TEXT;
    v_already_completed  BOOLEAN;
    v_valid_classes      TEXT[] := ARRAY[
        'warrior', 'creator', 'explorer', 'strategist', 'wanderer'
    ];
    v_valid_directions   TEXT[] := ARRAY[
        'programming', 'fitness', 'learning',
        'career', 'finance', 'social', 'creativity'
    ];
    v_direction          TEXT;
    v_attr_code          TEXT;
    v_attr_id            UUID;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    SELECT onboarding_completed
    INTO   v_already_completed
    FROM   public.profiles
    WHERE  id = v_user_id;

    IF v_already_completed IS TRUE THEN
        RAISE EXCEPTION 'Onboarding already completed';
    END IF;

    v_character_name := public._check_character_name(p_character_name);

    IF NOT (p_class_id = ANY(v_valid_classes)) THEN
        RAISE EXCEPTION 'Invalid class_id: %. Allowed values: %',
            p_class_id,
            array_to_string(v_valid_classes, ', ');
    END IF;

    FOREACH v_direction IN ARRAY p_starting_directions LOOP
        IF NOT (v_direction = ANY(v_valid_directions)) THEN
            RAISE EXCEPTION 'Invalid starting direction: %. Allowed values: %',
                v_direction,
                array_to_string(v_valid_directions, ', ');
        END IF;
    END LOOP;

    -- 1. Update profile
    UPDATE public.profiles
    SET
        username             = p_username,
        onboarding_completed = true,
        updated_at           = public._now()
    WHERE id = v_user_id;

    -- 2. Create character
    INSERT INTO public.characters (profile_id, name, class)
    VALUES (v_user_id, v_character_name, p_class_id)
    RETURNING id INTO v_character_id;

    -- 3. Seed all 7 attributes with value = 1
    FOREACH v_attr_code IN ARRAY ARRAY[
        'endurance', 'intelligence', 'social',
        'strength', 'discipline', 'creativity', 'focus'
    ] LOOP
        SELECT id
        INTO   v_attr_id
        FROM   public.attribute_definitions
        WHERE  code = v_attr_code;

        IF v_attr_id IS NOT NULL THEN
            INSERT INTO public.character_attributes (character_id, attribute_id, value)
            VALUES (v_character_id, v_attr_id, 1);
        END IF;
    END LOOP;

    -- 4. First snapshot (day 0 of the evolution)
    PERFORM public._upsert_character_snapshot(v_character_id, COALESCE(p_local_date, (public._now() AT TIME ZONE 'UTC')::DATE));

    RETURN jsonb_build_object('character_id', v_character_id);
END;
$$;

-- _assign_league_member (last: 20261203130000_league_exclude_test_accounts.sql): now() → public._now()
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

-- _league_touch (last: 20261201140000_league.sql): now() → public._now()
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
    PERFORM public._assign_league_member(p_user_id, v_current);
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

-- report_league_member (last: 20261201140000_league.sql): now() → public._now()
CREATE OR REPLACE FUNCTION public.report_league_member(p_user_id UUID, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_per_day CONSTANT INT := 5;
    v_me      UUID := auth.uid();
    v_week    DATE := public._league_week_start(public._now());
    v_reason  TEXT := btrim(COALESCE(p_reason, ''));
    v_group   UUID;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    IF v_reason = '' OR char_length(v_reason) > 200 THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_REASON';
    END IF;

    SELECT group_id INTO v_group FROM public.league_memberships WHERE user_id = v_me AND week_start = v_week;
    IF p_user_id IS NULL OR p_user_id = v_me OR v_group IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.league_memberships WHERE user_id = p_user_id AND group_id = v_group
    ) THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_IN_GROUP';
    END IF;

    IF EXISTS (SELECT 1 FROM public.league_reports
               WHERE reporter_id = v_me AND reported_user_id = p_user_id AND week_start = v_week) THEN
        RAISE EXCEPTION USING MESSAGE = 'ALREADY_REPORTED';
    END IF;

    IF (SELECT count(*) FROM public.league_reports
        WHERE reporter_id = v_me AND created_at > public._now() - INTERVAL '1 day') >= c_per_day THEN
        RAISE EXCEPTION USING MESSAGE = 'RATE_LIMIT';
    END IF;

    INSERT INTO public.league_reports (reporter_id, reported_user_id, week_start, reason)
    VALUES (v_me, p_user_id, v_week, v_reason);
    RETURN jsonb_build_object('ok', true);
END;
$$;

-- ── Column defaults of game rows ────────────────────────────────────────────
ALTER TABLE public.quests ALTER COLUMN planned_at SET DEFAULT public._now();
ALTER TABLE public.quests ALTER COLUMN scheduled_at SET DEFAULT public._now();
ALTER TABLE public.xp_transactions ALTER COLUMN created_at SET DEFAULT public._now();
ALTER TABLE public.daily_reports ALTER COLUMN created_at SET DEFAULT public._now();
ALTER TABLE public.skill_relics ALTER COLUMN earned_at SET DEFAULT public._now();
ALTER TABLE public.character_skills ALTER COLUMN created_at SET DEFAULT public._now();
ALTER TABLE public.league_memberships ALTER COLUMN joined_at SET DEFAULT public._now();
ALTER TABLE public.league_reports ALTER COLUMN created_at SET DEFAULT public._now();

-- ── 5. League catch-up ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._league_catch_up()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now       TIMESTAMPTZ := public._now();
    v_week      DATE;
    v_current   DATE := public._league_week_start(public._now());
    v_finalized DATE[] := '{}';
    v_opened    DATE;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('league_catch_up'));

    FOR v_week IN
        SELECT DISTINCT m.week_start FROM public.league_memberships m
        WHERE m.final_rank IS NULL AND public._league_finalize_at(m.week_start) <= v_now
        ORDER BY m.week_start
    LOOP
        PERFORM public._league_week_finalize(v_week);
        v_finalized := v_finalized || v_week;
    END LOOP;

    -- open the current week once (a week with nobody active has no groups — don't reopen it on every run;
    -- late joiners are assigned lazily)
    IF NOT EXISTS (SELECT 1 FROM public.league_groups WHERE week_start = v_current)
       AND NOT EXISTS (SELECT 1 FROM public.app_settings
                       WHERE key = 'league_week_opened' AND value = v_current::TEXT) THEN
        PERFORM public._league_week_open(v_current);
        INSERT INTO public.app_settings (key, value) VALUES ('league_week_opened', v_current::TEXT)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
        v_opened := v_current;
    END IF;

    RETURN jsonb_build_object('finalized', to_jsonb(v_finalized), 'opened', v_opened);
END;
$$;

REVOKE ALL ON FUNCTION public._league_catch_up() FROM PUBLIC, anon, authenticated;

-- At most once per 10 minutes of _now() (either direction: a virtual jump runs it at once)
CREATE OR REPLACE FUNCTION public._league_catch_up_throttled()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_last TIMESTAMPTZ;
BEGIN
    SELECT value::TIMESTAMPTZ INTO v_last FROM public.app_settings WHERE key = 'league_catch_up_at';
    IF v_last IS NOT NULL AND abs(extract(epoch FROM (public._now() - v_last))) < 600 THEN
        RETURN;
    END IF;
    INSERT INTO public.app_settings (key, value) VALUES ('league_catch_up_at', public._now()::TEXT)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    PERFORM public._league_catch_up();
END;
$$;

REVOKE ALL ON FUNCTION public._league_catch_up_throttled() FROM PUBLIC, anon, authenticated;

-- Cron wrappers (last: 20261201140000): the local hour by the real clock; idle under a virtual time; the work —
-- through the catch-up (Monday: opens the week; Tuesday 06:00: closes the previous one and anything missed).
CREATE OR REPLACE FUNCTION public._league_cron_open(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_local TIMESTAMP := p_now AT TIME ZONE 'Europe/Chisinau';
    v_res   JSONB;
BEGIN
    IF public._sim_virtual_time_active() THEN
        RETURN -2;
    END IF;
    IF extract(isodow FROM v_local) <> 1 OR extract(hour FROM v_local) <> 0 THEN
        RETURN -1;
    END IF;
    v_res := public._league_catch_up();
    RETURN jsonb_array_length(v_res->'finalized');
END;
$$;

CREATE OR REPLACE FUNCTION public._league_cron_finalize(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_local TIMESTAMP := p_now AT TIME ZONE 'Europe/Chisinau';
    v_res   JSONB;
BEGIN
    IF public._sim_virtual_time_active() THEN
        RETURN -2;
    END IF;
    IF extract(isodow FROM v_local) <> 2 OR extract(hour FROM v_local) <> 6 THEN
        RETURN -1;
    END IF;
    v_res := public._league_catch_up();
    RETURN jsonb_array_length(v_res->'finalized');
END;
$$;

REVOKE ALL ON FUNCTION public._league_cron_open(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._league_cron_finalize(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- ── 4. The server clock for the client ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_server_now()
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public._now();
$$;

REVOKE ALL ON FUNCTION public.get_server_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_server_now() TO authenticated;

-- ── 3. Simulation (service_role only) ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public._sim_assert_enabled()
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT public._sim_enabled() THEN
        RAISE EXCEPTION USING MESSAGE = 'SIM_DISABLED';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._sim_assert_enabled() FROM PUBLIC, anon, authenticated;

-- A real game action as the user at the moment p_at: auth.uid() = p_user_id and _now() = p_at for this call only.
-- Actions: complete_onboarding {username, character_name, class_id, starting_directions[], local_date?}
--          (+ profiles.created_at = p_at), create_skill {name, attributes[], icon?},
--          create_quest {date, title, start_time?, duration_minutes?, skill_id?}, complete_quest {quest_id},
--          save_daily_report {date, content}.
CREATE OR REPLACE FUNCTION public.sim_act_as(
    p_user_id UUID,
    p_action  TEXT,
    p_payload JSONB,
    p_at      TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_sub    TEXT := current_setting('request.jwt.claim.sub', true);
    v_claims TEXT := current_setting('request.jwt.claims', true);
    v_simnow TEXT := current_setting('app.sim_now', true);
    v_p      JSONB := COALESCE(p_payload, '{}'::jsonb);
    v_result JSONB;
BEGIN
    PERFORM public._sim_assert_enabled();
    IF p_user_id IS NULL OR p_at IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;

    PERFORM set_config('request.jwt.claim.sub', p_user_id::TEXT, true);
    PERFORM set_config('request.jwt.claims',
                       jsonb_build_object('sub', p_user_id, 'role', 'authenticated')::TEXT, true);
    PERFORM set_config('app.sim_now', p_at::TEXT, true);

    CASE p_action
        WHEN 'complete_onboarding' THEN
            v_result := public.complete_onboarding(
                v_p->>'username', v_p->>'character_name', v_p->>'class_id',
                ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_p->'starting_directions', '[]'::jsonb))),
                COALESCE((v_p->>'local_date')::DATE, public._user_today(p_user_id, p_at)));
            UPDATE public.profiles SET created_at = p_at WHERE id = p_user_id;
            UPDATE public.characters SET created_at = p_at WHERE profile_id = p_user_id;
        WHEN 'create_skill' THEN
            v_result := public.create_skill(
                v_p->>'name',
                ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_p->'attributes', '[]'::jsonb))),
                v_p->>'icon');
        WHEN 'create_quest' THEN
            v_result := public.create_quest(
                (v_p->>'date')::DATE, v_p->>'title', (v_p->>'start_time')::TIME,
                (v_p->>'duration_minutes')::INT, (v_p->>'skill_id')::UUID);
        WHEN 'complete_quest' THEN
            v_result := public.complete_quest((v_p->>'quest_id')::UUID);
        WHEN 'save_daily_report' THEN
            v_result := public.save_daily_report((v_p->>'date')::DATE, v_p->>'content');
        ELSE
            RAISE EXCEPTION USING MESSAGE = 'UNKNOWN_ACTION';
    END CASE;

    PERFORM set_config('request.jwt.claim.sub', COALESCE(v_sub, ''), true);
    PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), true);
    PERFORM set_config('app.sim_now', COALESCE(v_simnow, ''), true);
    RETURN v_result;
END;
$$;

-- The virtual «now» of the whole app (NULL — back to the real clock)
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
    ELSE
        INSERT INTO public.app_settings (key, value) VALUES ('sim_virtual_now', p_at::TEXT)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;
    -- the next get_my_league catches up at once
    DELETE FROM public.app_settings WHERE key = 'league_catch_up_at';
    RETURN public._now();
END;
$$;

CREATE OR REPLACE FUNCTION public.sim_open_week(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public._sim_assert_enabled();
    RETURN public._league_week_open(p_week_start);
END;
$$;

CREATE OR REPLACE FUNCTION public.sim_finalize_week(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public._sim_assert_enabled();
    RETURN public._league_week_finalize(p_week_start);
END;
$$;

-- What the scripts show: _now(), the week, bots and their divisions, the top of the current week
CREATE OR REPLACE FUNCTION public.sim_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_week DATE := public._league_week_start(public._now());
BEGIN
    RETURN jsonb_build_object(
        'now',          public._now(),
        'virtual',      public._sim_virtual_time_active(),
        'enabled',      public._sim_enabled(),
        'week_start',   v_week,
        'bots',         (SELECT count(*) FROM auth.users WHERE email LIKE 'bot-%@sim.dayforge.test'),
        'divisions',    COALESCE((
            SELECT jsonb_object_agg(d, n) FROM (
                SELECT p.league_division AS d, count(*) AS n
                FROM auth.users u JOIN public.profiles p ON p.id = u.id
                WHERE u.email LIKE 'bot-%@sim.dayforge.test'
                GROUP BY p.league_division
            ) x), '{}'::jsonb),
        'top',          COALESCE((
            SELECT jsonb_agg(jsonb_build_object('name', c.name, 'points', s.points, 'rank', s.rank)
                             ORDER BY s.rank)
            FROM public.league_groups g
            CROSS JOIN LATERAL public._league_group_standings(g.id) s
            JOIN public.characters c ON c.id = s.character_id
            WHERE g.week_start = v_week AND s.rank <= 5
        ), '[]'::jsonb)
    );
END;
$$;

-- Bots out: their league rows go, the virtual time goes; returns the bot user ids (the script deletes the auth users
-- through the admin API — their game data cascades). Accounts outside bot-%@sim.dayforge.test are never touched.
CREATE OR REPLACE FUNCTION public.sim_reset()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ids UUID[];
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
    RETURN jsonb_build_object('bot_ids', to_jsonb(v_ids));
END;
$$;

-- sim_reset + the simulator off: after it every sim_* function raises SIM_DISABLED and _now() = now()
CREATE OR REPLACE FUNCTION public.sim_disable()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_res JSONB := public.sim_reset();
BEGIN
    DELETE FROM public.app_settings WHERE key IN ('sim_enabled', 'sim_virtual_now');
    RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.sim_enable()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    INSERT INTO public.app_settings (key, value) VALUES ('sim_enabled', 'true')
    ON CONFLICT (key) DO UPDATE SET value = 'true'
    RETURNING true;
$$;

DO $$
DECLARE
    f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'sim_act_as(uuid, text, jsonb, timestamptz)', 'sim_set_virtual_now(timestamptz)',
        'sim_open_week(date)', 'sim_finalize_week(date)', 'sim_summary()', 'sim_reset()', 'sim_disable()',
        'sim_enable()'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
    END LOOP;
END;
$$;

-- ── get_my_league (last: 20261201140000) + catch-up + _now() ──────────────────
CREATE OR REPLACE FUNCTION public.get_my_league()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me       UUID := auth.uid();
    v_char     UUID;
    v_week     DATE := public._league_week_start(public._now());
    v_group    UUID;
    v_size     INT;
    v_division SMALLINT;
    v_members  JSONB;
    v_mine     RECORD;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT id INTO v_char FROM public.characters WHERE profile_id = v_me;
    IF v_char IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;

    -- weeks whose results are due are closed and the current week is opened (≤ once per 10 min)
    PERFORM public._league_catch_up_throttled();

    v_group := public._assign_league_member(v_me, v_week);
    SELECT count(*) INTO v_size FROM public.league_memberships WHERE group_id = v_group;
    SELECT league_division INTO v_division FROM public.profiles WHERE id = v_me;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'user_id',    s.user_id,
               'name',       c.name,
               'class',      c.class,
               'level',      c.level,
               'tier',       public._snapshot_tier(c.level),
               'aspect',     public._snapshot_aspect(a.attrs),
               'attributes', COALESCE(a.attrs, '{}'::jsonb),
               'points',     s.points,
               'rank',       s.rank,
               'streak',     s.streak,
               'is_me',      s.user_id = v_me,
               'is_friend',  s.user_id <> v_me AND public._are_friends(v_me, s.user_id))
             ORDER BY s.rank), '[]'::jsonb)
    INTO v_members
    FROM public._league_group_standings(v_group) s
    JOIN public.characters c ON c.id = s.character_id
    LEFT JOIN LATERAL (
        SELECT jsonb_object_agg(ad.code, COALESCE(ca.value, 0)) AS attrs
        FROM public.attribute_definitions ad
        LEFT JOIN public.character_attributes ca ON ca.attribute_id = ad.id AND ca.character_id = c.id
    ) a ON true;

    SELECT (e->>'rank')::INT AS rank, (e->>'points')::INT AS points INTO v_mine
    FROM jsonb_array_elements(v_members) e
    WHERE (e->>'is_me')::BOOLEAN;

    RETURN jsonb_build_object(
        'week_start',   v_week,
        'ends_at',      public._league_week_ends_at(v_week),
        'finalize_at',  public._league_finalize_at(v_week),
        'division',     COALESCE(v_division, 1),
        'group_size',   v_size,
        'zones_active', v_size >= 10,
        'me',           jsonb_build_object(
                            'rank',   v_mine.rank,
                            'points', COALESCE(v_mine.points, 0),
                            'today',  public._league_day_points(v_char, public._user_today(v_me))),
        'members',      v_members
    );
END;
$$;
