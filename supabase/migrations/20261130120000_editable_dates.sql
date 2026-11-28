-- Report and completion dates: only the user's «today» and «yesterday».
--
-- Before: save_daily_report, apply_day_report and complete_quest accepted any date — past days could be «handed in»
-- later and the streak lengthened; quests of any date could be completed.
-- 1. _assert_date_editable(character, date, now = now()): date ∈ { _user_today(owner), _user_today(owner) − 1 } (profiles.timezone
--    + day_start_time, the same rule as the streak), otherwise DATE_NOT_EDITABLE.
-- 2. Checked in save_daily_report (p_date), apply_day_report (p_report_date; a replay of an already applied parse
--    still returns the stored result) and complete_quest (the date of the quest's plan; an already completed quest
--    still answers «already completed»). The functions are re-created from their last versions with only that line
--    added. The core _complete_quest_core is unchanged.
-- 3. daily_reports is also written by the trigger _day_report_applied — it fires only after a successful
--    apply_day_report, so it can't bypass the rule.
-- Planning (create_quest, update_quest, apply_day_plan, get_or_create_daily_plan) is not restricted.

CREATE OR REPLACE FUNCTION public._assert_date_editable(
    p_character_id UUID,
    p_date         DATE,
    p_now          TIMESTAMPTZ DEFAULT now()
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

REVOKE ALL ON FUNCTION public._assert_date_editable(UUID, DATE, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;


-- ── save_daily_report (last: 20261128120000) + date check ───────────────────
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
    SET content = EXCLUDED.content, updated_at = now()
    RETURNING * INTO v_report;
    RETURN jsonb_build_object('id', v_report.id, 'character_id', v_report.character_id, 'date', v_report.date,
                              'content', v_report.content, 'created_at', v_report.created_at);
END;
$$;

REVOKE ALL ON FUNCTION public.save_daily_report(DATE, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_daily_report(DATE, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.save_daily_report(DATE, TEXT) TO authenticated;


-- ── complete_quest (last: 20261126120000; grants 20261128120000) + date check ─
CREATE OR REPLACE FUNCTION public.complete_quest(
    p_quest_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_base_xp_multiplier CONSTANT INT := 10;

    v_user_id        UUID;
    v_character_id   UUID;
    v_old_level      INT;
    v_quest          RECORD;
    v_skill_id       UUID;
BEGIN
    -- 1. Auth check
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    -- 2. Fetch character
    SELECT id, level
    INTO v_character_id, v_old_level
    FROM public.characters
    WHERE profile_id = v_user_id;

    IF v_character_id IS NULL THEN
        RAISE EXCEPTION 'Character not found for authenticated user';
    END IF;

    -- 3. Fetch quest + verify ownership
    SELECT q.id, q.title, q.status, q.skill_name, q.hours, q.skill_id,
           dp.character_id AS plan_character_id, dp.date AS plan_date
    INTO v_quest
    FROM public.quests q
    JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
    WHERE q.id = p_quest_id;

    IF v_quest.id IS NULL THEN
        RAISE EXCEPTION 'Quest not found';
    END IF;

    IF v_quest.plan_character_id <> v_character_id THEN
        RAISE EXCEPTION 'Quest does not belong to user character';
    END IF;

    -- 4. Idempotency guard
    IF v_quest.status = 'completed' THEN
        RETURN jsonb_build_object(
            'success',            false,
            'message',            'Quest already completed',
            'xpAwarded',          0,
            'oldLevel',           v_old_level,
            'newLevel',           v_old_level,
            'nextLevelThreshold', c_base_xp_multiplier * (v_old_level + 1) * v_old_level,
            'attributeGained',    0,
            'skillXpGained',      0,
            'skillLevel',         0
        );
    END IF;

    -- 4b. Only quests of the user's today / yesterday can be completed
    PERFORM public._assert_date_editable(v_character_id, v_quest.plan_date);

    -- 5. Resolve skill_id if missing on quest row but skill_name is present
    v_skill_id := v_quest.skill_id;
    IF v_skill_id IS NULL AND v_quest.skill_name IS NOT NULL AND trim(v_quest.skill_name) <> '' THEN
        INSERT INTO public.character_skills (character_id, name, total_hours, total_xp)
        VALUES (v_character_id, trim(v_quest.skill_name), 0, 0)
        ON CONFLICT (character_id, lower(name)) DO NOTHING;

        SELECT id INTO v_skill_id
        FROM public.character_skills
        WHERE character_id = v_character_id
          AND lower(name) = lower(trim(v_quest.skill_name));

        UPDATE public.quests SET skill_id = v_skill_id WHERE id = p_quest_id;
    END IF;

    -- 6. Shared completion core
    RETURN public._complete_quest_core(v_character_id, p_quest_id, v_skill_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_quest(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.complete_quest(UUID) FROM PUBLIC, anon;


-- ── apply_day_report (last: 20261127120000) + date check ───────────────────
CREATE OR REPLACE FUNCTION public.apply_day_report(
    p_report_date DATE,
    p_events      JSONB,
    p_parse_id    UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_min_event_hours   CONSTANT NUMERIC := 0.1;
    c_max_event_hours   CONSTANT NUMERIC := 8;
    c_max_day_hours     CONSTANT NUMERIC := 16;
    c_max_events        CONSTANT INT     := 30;
    c_base_xp_multiplier CONSTANT INT    := 10;

    v_user_id          UUID;
    v_character_id     UUID;
    v_old_level        INT;
    v_new_level        INT;
    v_parse            RECORD;
    v_claimed          UUID;
    v_existing         RECORD;
    v_plan_id          UUID;
    v_next_position    INT;

    v_event            JSONB;
    v_hours            NUMERIC;
    v_description      TEXT;
    v_planned_id       UUID;
    v_quest            RECORD;
    v_quest_id         UUID;
    v_skill            RECORD;
    v_skill_id         UUID;
    v_skill_name       TEXT;
    v_core             JSONB;

    v_already_hours    NUMERIC;
    v_new_hours        NUMERIC := 0;

    v_events_out       JSONB := '[]'::jsonb;
    v_new_skills       JSONB := '[]'::jsonb;
    v_xp_total         INT := 0;
    v_attr_total       INT := 0;
    v_skill_xp_total   INT := 0;
    v_skill_level_max  INT := 0;
    v_result           JSONB;
BEGIN
    -- 1. Auth + character (row lock serialises concurrent applies of the same user)
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;

    SELECT id, level INTO v_character_id, v_old_level
    FROM public.characters
    WHERE profile_id = v_user_id
    FOR UPDATE;

    IF v_character_id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;

    -- 2. The parse must be the user's own successful parse for this date
    SELECT id, user_id, report_date, status INTO v_parse
    FROM public.day_report_parses
    WHERE id = p_parse_id;

    IF v_parse.id IS NULL OR v_parse.user_id <> v_user_id OR v_parse.status <> 'ok'
       OR v_parse.report_date <> p_report_date THEN
        RAISE EXCEPTION USING MESSAGE = 'PARSE_NOT_FOUND';
    END IF;

    -- 3. Idempotency: claim the parse; a repeat gets the stored result back
    INSERT INTO public.day_report_applications (parse_id, user_id, report_date)
    VALUES (p_parse_id, v_user_id, p_report_date)
    ON CONFLICT (parse_id) DO NOTHING
    RETURNING parse_id INTO v_claimed;

    IF v_claimed IS NULL THEN
        SELECT user_id, result INTO v_existing
        FROM public.day_report_applications
        WHERE parse_id = p_parse_id;
        IF v_existing.user_id <> v_user_id OR v_existing.result IS NULL THEN
            RAISE EXCEPTION USING MESSAGE = 'PARSE_NOT_FOUND';
        END IF;
        RETURN v_existing.result || jsonb_build_object('replayed', true);
    END IF;

    -- 3b. Only the user's today / yesterday (after the replay branch: a stored result is still returned)
    PERFORM public._assert_date_editable(v_character_id, p_report_date);

    -- 4. Validate the events (shape + per-event hours) and count the hours this apply adds
    IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array'
       OR jsonb_array_length(p_events) > c_max_events THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_EVENTS';
    END IF;

    SELECT id INTO v_plan_id
    FROM public.daily_plans
    WHERE character_id = v_character_id AND date = p_report_date;

    FOR v_event IN SELECT * FROM jsonb_array_elements(p_events)
    LOOP
        IF jsonb_typeof(v_event) <> 'object' OR jsonb_typeof(v_event->'hours') <> 'number'
           OR jsonb_typeof(v_event->'skill') <> 'object' THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_EVENTS';
        END IF;
        v_hours := (v_event->>'hours')::NUMERIC;
        IF v_hours < c_min_event_hours OR v_hours > c_max_event_hours THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_HOURS',
                DETAIL = jsonb_build_object('hours', v_hours, 'min', c_min_event_hours,
                                            'max', c_max_event_hours)::TEXT;
        END IF;

        v_planned_id := NULLIF(v_event->>'planned_quest_id', '')::UUID;
        IF v_planned_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.quests WHERE id = v_planned_id AND status = 'completed'
        ) THEN
            v_new_hours := v_new_hours + v_hours;
        END IF;
    END LOOP;

    -- 5. Day limit: hours already credited for the date + this apply ≤ 16
    SELECT COALESCE(sum(COALESCE(q.hours, 0)), 0) INTO v_already_hours
    FROM public.quests q
    WHERE q.daily_plan_id = v_plan_id AND q.status = 'completed';

    IF v_already_hours + v_new_hours > c_max_day_hours THEN
        RAISE EXCEPTION USING MESSAGE = 'DAY_HOURS_LIMIT',
            DETAIL = jsonb_build_object('alreadyHours', v_already_hours, 'newHours', v_new_hours,
                                        'totalHours', v_already_hours + v_new_hours,
                                        'limit', c_max_day_hours)::TEXT;
    END IF;

    -- 6. Day plan (created if the user had none for the date)
    IF v_plan_id IS NULL THEN
        INSERT INTO public.daily_plans (character_id, date)
        VALUES (v_character_id, p_report_date)
        ON CONFLICT (character_id, date) DO NOTHING;
        SELECT id INTO v_plan_id
        FROM public.daily_plans
        WHERE character_id = v_character_id AND date = p_report_date;
    END IF;

    SELECT COALESCE(max(position), -1) + 1 INTO v_next_position
    FROM public.quests WHERE daily_plan_id = v_plan_id;

    -- 7. Apply every event
    FOR v_event IN SELECT * FROM jsonb_array_elements(p_events)
    LOOP
        v_hours         := round((v_event->>'hours')::NUMERIC, 2);
        v_description   := left(btrim(COALESCE(v_event->>'description', '')), 200);
        IF v_description = '' THEN
            v_description := 'Событие дня';
        END IF;
        v_planned_id    := NULLIF(v_event->>'planned_quest_id', '')::UUID;

        -- 7a. Skill (shared resolution)
        SELECT * INTO v_skill
        FROM public._resolve_event_skill(v_character_id, v_event->'skill', 'INVALID_EVENTS');
        v_skill_id   := v_skill.skill_id;
        v_skill_name := v_skill.skill_name;
        IF v_skill.created THEN
            v_new_skills := v_new_skills || jsonb_build_array(jsonb_build_object(
                'id', v_skill.skill_id, 'name', v_skill.skill_name, 'icon', v_skill.icon,
                'attributes', to_jsonb(v_skill.codes)));
        END IF;

        -- 7b. Quest: the planned one, or a new quest on the date
        IF v_planned_id IS NOT NULL THEN
            SELECT q.id, q.status INTO v_quest
            FROM public.quests q
            WHERE q.id = v_planned_id AND q.daily_plan_id = v_plan_id;
            IF v_quest.id IS NULL THEN
                RAISE EXCEPTION USING MESSAGE = 'QUEST_NOT_FOUND';
            END IF;

            IF v_quest.status = 'completed' THEN
                v_events_out := v_events_out || jsonb_build_array(jsonb_build_object(
                    'questId', v_planned_id, 'title', v_description, 'hours', v_hours,
                    'skillId', v_skill_id, 'skillName', v_skill_name, 'createdSkill', v_skill.created,
                    'plannedQuest', true, 'skipped', 'QUEST_ALREADY_COMPLETED',
                    'xpAwarded', 0, 'skillXpGained', 0, 'skillLevel', 0, 'attributeGained', 0));
                CONTINUE;
            END IF;

            UPDATE public.quests
            SET hours      = v_hours,
                skill_id   = COALESCE(v_skill_id, skill_id),
                skill_name = COALESCE(v_skill_name, skill_name)
            WHERE id = v_planned_id
            RETURNING skill_id, skill_name INTO v_skill_id, v_skill_name;
            v_quest_id := v_planned_id;
        ELSE
            INSERT INTO public.quests (daily_plan_id, title, description, status, position, hours,
                                       skill_id, skill_name, source)
            VALUES (v_plan_id, v_description, v_event->>'description', 'pending', v_next_position, v_hours,
                    v_skill_id, v_skill_name, 'ai_report')
            RETURNING id INTO v_quest_id;
            v_next_position := v_next_position + 1;
        END IF;

        -- 7c. Completion — the same core as complete_quest (XP only from calculate_quest_effects)
        v_core := public._complete_quest_core(v_character_id, v_quest_id, v_skill_id);

        v_xp_total        := v_xp_total + (v_core->>'xpAwarded')::INT;
        v_attr_total      := v_attr_total + (v_core->>'attributeGained')::INT;
        v_skill_xp_total  := v_skill_xp_total + (v_core->>'skillXpGained')::INT;
        v_skill_level_max := GREATEST(v_skill_level_max, (v_core->>'skillLevel')::INT);

        v_events_out := v_events_out || jsonb_build_array(jsonb_build_object(
            'questId', v_quest_id, 'title', v_description, 'hours', v_hours,
            'skillId', v_skill_id, 'skillName', v_skill_name, 'createdSkill', v_skill.created,
            'plannedQuest', v_planned_id IS NOT NULL,
            'xpAwarded', v_core->'xpAwarded', 'skillXpGained', v_core->'skillXpGained',
            'skillLevel', v_core->'skillLevel', 'attributeGained', v_core->'attributeGained'));
    END LOOP;

    -- 8. Summary in the complete_quest result format + events and new skills
    SELECT level INTO v_new_level FROM public.characters WHERE id = v_character_id;

    v_result := jsonb_build_object(
        'success',            true,
        'xpAwarded',          v_xp_total,
        'oldLevel',           v_old_level,
        'newLevel',           v_new_level,
        'nextLevelThreshold', c_base_xp_multiplier * (v_new_level + 1) * v_new_level,
        'attributeGained',    v_attr_total,
        'skillXpGained',      v_skill_xp_total,
        'skillLevel',         v_skill_level_max,
        'leveledUp',          v_new_level > v_old_level,
        'reportDate',         p_report_date,
        'totalHours',         v_already_hours + v_new_hours,
        'events',             v_events_out,
        'newSkills',          v_new_skills
    );

    UPDATE public.day_report_applications SET result = v_result WHERE parse_id = p_parse_id;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_day_report(DATE, JSONB, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_day_report(DATE, JSONB, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_day_report(DATE, JSONB, UUID) TO authenticated;
