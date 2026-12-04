-- Attributes 1–100 from hours (docs/ai-context/attributes.md). Replaces «+1 per quest» (decision of 15.09.2026):
-- 1. character_attributes.hours; value = least(100, 1 + floor(sqrt(10 × hours))) — _attribute_value_for_hours, the
--    inverse for progress — _hours_for_attribute_value(n) = (n − 1)² / 10. TS copy: entities/character/model/attributeScale.ts.
-- 2. calculate_quest_effects gives {attributeId, weight}: primary 1.0, secondary 0.5. _complete_quest_core adds the
--    quest's hours × weight and returns attributeChanges [{code, hours_added, old_value, new_value}]; attributeGained
--    = how many values went up. apply_day_report sums attributeChanges per attribute. A quest without a skill gives
--    no attributes (as before).
-- 3. Data: hours from all completed quests with a skill (by the skill's current tags), values recomputed; every
--    snapshot's attributes recomputed from the completed quests dated ≤ its date, its aspect too.
-- 4. Aspect: the top attribute ≥ 10 and strictly above the second (_snapshot_aspect; client getAspect).
-- 5. Simulator: _sim_purge_future subtracts hours; sim_cleanup_future resets hours too.

-- ── 1. the scale ─────────────────────────────────────────────────────────────
ALTER TABLE public.character_attributes ADD COLUMN IF NOT EXISTS hours NUMERIC NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public._attribute_value_for_hours(p_hours NUMERIC)
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT LEAST(100, 1 + floor(sqrt(10 * GREATEST(0, COALESCE(p_hours, 0)))))::INT;
$$;

CREATE OR REPLACE FUNCTION public._hours_for_attribute_value(p_value INT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT power(GREATEST(1, LEAST(100, p_value)) - 1, 2)::NUMERIC / 10;
$$;

REVOKE ALL ON FUNCTION public._attribute_value_for_hours(NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._hours_for_attribute_value(INT) FROM PUBLIC, anon, authenticated;

-- ── 2. the credit ────────────────────────────────────────────────────────────
-- calculate_quest_effects (last: 20261203140000) + weights instead of +1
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

    -- Attribute changes (20261205120000): {attributeId, weight} — the quest's hours × weight go to the attribute's
    -- hours (primary × 1.0, secondary × 0.5); the value follows _attribute_value_for_hours
    IF v_primary_attr_id IS NOT NULL THEN
        v_attr_changes := v_attr_changes || jsonb_build_array(
            jsonb_build_object('attributeId', v_primary_attr_id, 'weight', 1.0)
        );
    END IF;

    IF v_secondary_attr_id IS NOT NULL AND v_secondary_attr_id <> v_primary_attr_id THEN
        v_attr_changes := v_attr_changes || jsonb_build_array(
            jsonb_build_object('attributeId', v_secondary_attr_id, 'weight', 0.5)
        );
    END IF;

    RETURN jsonb_build_object(
        'characterXp',      v_character_xp,
        'skillXp',          v_skill_xp,
        'attributeChanges', v_attr_changes
    );
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_quest_effects(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;

-- _complete_quest_core (last: 20261203140000) + hours instead of +1, attributeChanges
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
    v_attr_weight       NUMERIC;
    v_attr_hours        NUMERIC;
    v_attr_old          INT;
    v_attr_new          INT;
    v_attr_code         TEXT;
    v_attr_out          JSONB := '[]'::jsonb;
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

    -- 4. Attributes (20261205120000): hours × weight → the attribute's hours, value = _attribute_value_for_hours;
    --    attributeGained = how many values went up; attributeChanges = {code, hours_added, old_value, new_value}
    FOR v_attr_elem IN SELECT * FROM jsonb_array_elements(v_attr_changes)
    LOOP
        v_attr_id     := (v_attr_elem->>'attributeId')::UUID;
        v_attr_weight := COALESCE((v_attr_elem->>'weight')::NUMERIC, 1.0);
        v_attr_hours  := COALESCE(v_hours, 0) * v_attr_weight;

        IF v_attr_id IS NOT NULL AND v_attr_hours > 0 THEN
            SELECT ca.value INTO v_attr_old
            FROM public.character_attributes ca
            WHERE ca.character_id = p_character_id AND ca.attribute_id = v_attr_id
            FOR UPDATE;

            UPDATE public.character_attributes
            SET hours = hours + v_attr_hours,
                value = public._attribute_value_for_hours(hours + v_attr_hours)
            WHERE character_id = p_character_id
              AND attribute_id = v_attr_id
            RETURNING value INTO v_attr_new;

            SELECT code INTO v_attr_code FROM public.attribute_definitions WHERE id = v_attr_id;
            v_attr_out := v_attr_out || jsonb_build_array(jsonb_build_object(
                'code', v_attr_code, 'hours_added', v_attr_hours,
                'old_value', v_attr_old, 'new_value', v_attr_new));
            IF v_attr_new > v_attr_old THEN
                v_attrs_updated_cnt := v_attrs_updated_cnt + 1;
            END IF;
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
        'attributeChanges',   v_attr_out,
        'skillXpGained',      v_skill_xp_gain,
        'skillLevel',         v_skill_level,
        'new_relics',         v_new_relics
    );
END;
$$;

REVOKE ALL ON FUNCTION public._complete_quest_core(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;

-- apply_day_report (last: 20261130130000) + attributeChanges summed over the events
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
    v_attr_changes    JSONB := '[]'::jsonb;
    v_skill_xp_total   INT := 0;
    v_skill_level_max  INT := 0;
    v_new_relics       JSONB := '[]'::jsonb;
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
        v_attr_changes    := v_attr_changes || COALESCE(v_core->'attributeChanges', '[]'::jsonb);
        v_skill_xp_total  := v_skill_xp_total + (v_core->>'skillXpGained')::INT;
        v_skill_level_max := GREATEST(v_skill_level_max, (v_core->>'skillLevel')::INT);
        v_new_relics      := v_new_relics || COALESCE(v_core->'new_relics', '[]'::jsonb);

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
        -- (20261205120000) per attribute over all events: hours summed, the first old and the last new value
        'attributeChanges',   (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'code', x.code, 'hours_added', x.hours_added,
                       'old_value', x.old_value, 'new_value', x.new_value) ORDER BY x.code), '[]'::jsonb)
            FROM (
                SELECT e->>'code' AS code,
                       sum((e->>'hours_added')::NUMERIC) AS hours_added,
                       min((e->>'old_value')::INT) AS old_value,
                       max((e->>'new_value')::INT) AS new_value
                FROM jsonb_array_elements(v_attr_changes) e
                GROUP BY 1
            ) x),
        'skillXpGained',      v_skill_xp_total,
        'skillLevel',         v_skill_level_max,
        'leveledUp',          v_new_level > v_old_level,
        'reportDate',         p_report_date,
        'totalHours',         v_already_hours + v_new_hours,
        'events',             v_events_out,
        'newSkills',          v_new_skills,
        'new_relics',         v_new_relics
    );

    UPDATE public.day_report_applications SET result = v_result WHERE parse_id = p_parse_id;

    RETURN v_result;
END;
$$;

-- ── 4. aspect from 10 ─────────────────────────────────────────────────────────
-- _snapshot_aspect (last: 20261127150000): the threshold 3 → 10
CREATE OR REPLACE FUNCTION public._snapshot_aspect(p_attributes JSONB)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    WITH v AS (
        SELECT k.code, COALESCE((p_attributes->>k.code)::NUMERIC, 0) AS value, k.ord
        FROM unnest(ARRAY['strength', 'endurance', 'intelligence', 'focus', 'discipline', 'social',
                          'creativity']) WITH ORDINALITY k(code, ord)
    ), ranked AS (
        SELECT code, value, row_number() OVER (ORDER BY value DESC, ord) AS rn FROM v
    )
    SELECT b.code
    FROM ranked b, ranked s
    WHERE b.rn = 1 AND s.rn = 2 AND b.value >= 10 AND b.value > s.value
$$;

REVOKE ALL ON FUNCTION public._snapshot_aspect(JSONB) FROM PUBLIC, anon, authenticated;

-- ── 3. data ──────────────────────────────────────────────────────────────────
-- Attribute hours and values of every character from its completed quests with a skill (by the skill's current
-- tags: primary × 1.0, secondary × 0.5); every snapshot's attributes from the quests dated ≤ its date (all 7
-- codes) and its aspect. Internal; run once below. Returns {characters, snapshots}.
CREATE OR REPLACE FUNCTION public._recompute_attributes_from_quests()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_chars INT;
    v_snaps INT;
BEGIN
    DROP TABLE IF EXISTS pg_temp._attr_credit;
    CREATE TEMP TABLE _attr_credit ON COMMIT DROP AS
    SELECT p.character_id, p.date, t.attribute_id, COALESCE(q.hours, 0) * t.w AS hours
    FROM public.quests q
    JOIN public.daily_plans p ON p.id = q.daily_plan_id
    JOIN public.character_skills cs ON cs.id = q.skill_id
    CROSS JOIN LATERAL (
        SELECT cs.primary_attribute_id AS attribute_id, 1.0 AS w WHERE cs.primary_attribute_id IS NOT NULL
        UNION ALL
        SELECT cs.secondary_attribute_id, 0.5 WHERE cs.secondary_attribute_id IS NOT NULL
          AND cs.secondary_attribute_id IS DISTINCT FROM cs.primary_attribute_id
    ) t
    WHERE q.status = 'completed';

    UPDATE public.character_attributes ca
    SET hours = x.h,
        value = public._attribute_value_for_hours(x.h)
    FROM (
        SELECT ca2.id,
               COALESCE((SELECT sum(c.hours) FROM _attr_credit c
                         WHERE c.character_id = ca2.character_id AND c.attribute_id = ca2.attribute_id), 0) AS h
        FROM public.character_attributes ca2
    ) x
    WHERE ca.id = x.id;
    SELECT count(DISTINCT character_id) INTO v_chars FROM public.character_attributes;

    UPDATE public.character_snapshots s
    SET attributes = x.attrs,
        aspect     = public._snapshot_aspect(x.attrs)
    FROM (
        SELECT s2.id,
               (SELECT jsonb_object_agg(ad.code, public._attribute_value_for_hours(COALESCE(
                           (SELECT sum(c.hours) FROM _attr_credit c
                            WHERE c.character_id = s2.character_id AND c.attribute_id = ad.id
                              AND c.date <= s2.snapshot_date), 0)))
                FROM public.attribute_definitions ad) AS attrs
        FROM public.character_snapshots s2
    ) x
    WHERE s.id = x.id;
    GET DIAGNOSTICS v_snaps = ROW_COUNT;

    RETURN jsonb_build_object('characters', v_chars, 'snapshots', v_snaps);
END;
$$;

REVOKE ALL ON FUNCTION public._recompute_attributes_from_quests() FROM PUBLIC, anon, authenticated;

SELECT public._recompute_attributes_from_quests();

-- ── 5. simulator ─────────────────────────────────────────────────────────────
-- _sim_purge_future (last: 20261204180000) + hours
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

    -- attributes (20261205120000): the removed quests' hours go (primary × 1.0, secondary × 0.5), value recomputed
    UPDATE public.character_attributes a
    SET hours = GREATEST(0, a.hours - x.h),
        value = public._attribute_value_for_hours(GREATEST(0, a.hours - x.h))
    FROM (
        SELECT g.character_id, t.attribute_id, sum(g.hours * t.w) AS h
        FROM _sim_gone g
        JOIN public.character_skills cs ON cs.id = g.skill_id
        CROSS JOIN LATERAL (
            SELECT cs.primary_attribute_id AS attribute_id, 1.0 AS w WHERE cs.primary_attribute_id IS NOT NULL
            UNION ALL
            SELECT cs.secondary_attribute_id, 0.5 WHERE cs.secondary_attribute_id IS NOT NULL
              AND cs.secondary_attribute_id IS DISTINCT FROM cs.primary_attribute_id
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

-- sim_cleanup_future (last: 20261204170000) + hours reset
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
            UPDATE public.character_attributes SET value = 1, hours = 0 WHERE character_id = v_owner_char;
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
