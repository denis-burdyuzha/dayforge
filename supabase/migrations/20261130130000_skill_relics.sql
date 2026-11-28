-- Skill relics: crystals for the hours put into a skill.
--
-- 1. skill_relics(character_id, skill_id, tier 1–4, earned_at, earned_date = the user's date of the credit);
--    PK (skill_id, tier). RLS: the owner reads; written only by the server.
-- 2. Thresholds of character_skills.total_hours: 10 → I bronze, 50 → II silver, 150 → III gold, 500 → IV mythic.
--    The only SQL place: _relic_tier_for_hours (a client copy in entities/character/model/relics.ts, a test compares).
-- 3. _complete_quest_core grants every crossed tier the skill doesn't hold yet (_grant_relics) right after the hours
--    are added and returns `new_relics`: [{ skill_id, skill_name, icon, primary_attribute, tier }]; complete_quest
--    passes the core result through, apply_day_report sums `new_relics` of its events.
-- 4. One-off grant for existing skills by their current hours (earned_date = the migration's UTC date).
-- 5. _top_relics(character) → up to 3: the highest tier per skill, tier desc, then skill hours desc — used by
--    _upsert_character_snapshot (relics) and _friend_card (new field relics).
-- 6. get_my_relics() — every skill of the caller with its highest tier and the next threshold.
-- The 4 functions are re-created from their last versions; only the relic lines are added.

-- ── 1. Table ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.skill_relics (
    character_id UUID NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
    skill_id     UUID NOT NULL REFERENCES public.character_skills(id) ON DELETE CASCADE,
    tier         SMALLINT NOT NULL,
    earned_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    earned_date  DATE NOT NULL,

    PRIMARY KEY (skill_id, tier),
    CONSTRAINT skill_relics_tier_check CHECK (tier BETWEEN 1 AND 4)
);

CREATE INDEX IF NOT EXISTS skill_relics_character_idx ON public.skill_relics (character_id);

ALTER TABLE public.skill_relics ENABLE ROW LEVEL SECURITY;

CREATE POLICY "skill_relics: select own"
    ON public.skill_relics
    FOR SELECT
    TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.characters c WHERE c.id = skill_relics.character_id AND c.profile_id = auth.uid()
    ));

REVOKE ALL ON public.skill_relics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.skill_relics TO authenticated;


-- ── 2. Thresholds ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._relic_tier_for_hours(p_hours NUMERIC)
RETURNS SMALLINT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN COALESCE(p_hours, 0) >= 500 THEN 4
        WHEN COALESCE(p_hours, 0) >= 150 THEN 3
        WHEN COALESCE(p_hours, 0) >= 50  THEN 2
        WHEN COALESCE(p_hours, 0) >= 10  THEN 1
        ELSE 0
    END::SMALLINT;
$$;

-- The hours of a tier (1–4); NULL outside
CREATE OR REPLACE FUNCTION public._relic_threshold(p_tier INT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT (ARRAY[10, 50, 150, 500])[p_tier];
$$;

REVOKE ALL ON FUNCTION public._relic_tier_for_hours(NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._relic_threshold(INT) FROM PUBLIC, anon, authenticated;


-- ── 3. Grant ────────────────────────────────────────────────────────────────
-- Inserts every tier up to the skill's current one that is missing; returns the new ones (lowest first).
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
        SELECT p_character_id, p_skill_id, t, COALESCE(p_date, CURRENT_DATE)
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

REVOKE ALL ON FUNCTION public._grant_relics(UUID, UUID, DATE) FROM PUBLIC, anon, authenticated;


-- ── 4. Top relics (snapshot, friend card) ───────────────────────────────────
CREATE OR REPLACE FUNCTION public._top_relics(p_character_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'skill_id', t.skill_id, 'skill_name', t.name, 'icon', t.icon,
               'primary_attribute', t.primary_attribute, 'tier', t.tier, 'hours', t.total_hours)
             ORDER BY t.tier DESC, t.total_hours DESC, t.name), '[]'::jsonb)
    FROM (
        SELECT r.skill_id, max(r.tier) AS tier, cs.name, cs.icon, cs.total_hours, ad.code AS primary_attribute
        FROM public.skill_relics r
        JOIN public.character_skills cs ON cs.id = r.skill_id
        LEFT JOIN public.attribute_definitions ad ON ad.id = cs.primary_attribute_id
        WHERE r.character_id = p_character_id
        GROUP BY r.skill_id, cs.name, cs.icon, cs.total_hours, ad.code
        ORDER BY max(r.tier) DESC, cs.total_hours DESC, cs.name
        LIMIT 3
    ) t;
$$;

REVOKE ALL ON FUNCTION public._top_relics(UUID) FROM PUBLIC, anon, authenticated;


-- ── 5. Core + apply_day_report: grant and report new relics ─────────────────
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
            last_practiced_at = now()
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

REVOKE ALL ON FUNCTION public._complete_quest_core(UUID, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._complete_quest_core(UUID, UUID, UUID) FROM anon, authenticated;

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

REVOKE ALL ON FUNCTION public.apply_day_report(DATE, JSONB, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_day_report(DATE, JSONB, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_day_report(DATE, JSONB, UUID) TO authenticated;


-- ── 6. Snapshot and friend card carry the top relics ────────────────────────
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
        updated_at   = now();
END;
$$;

REVOKE ALL ON FUNCTION public._upsert_character_snapshot(UUID, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._upsert_character_snapshot(UUID, DATE) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public._friend_card(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_char       RECORD;
    v_share      BOOLEAN;
    v_attributes JSONB;
    v_title      JSONB;
    v_streak     JSONB;
BEGIN
    SELECT c.id, c.name, c.class, c.level INTO v_char
    FROM public.characters c
    WHERE c.profile_id = p_user_id;
    IF v_char.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT share_daily_summary INTO v_share FROM public.profiles WHERE id = p_user_id;

    SELECT jsonb_object_agg(ad.code, COALESCE(ca.value, 0)) INTO v_attributes
    FROM public.attribute_definitions ad
    LEFT JOIN public.character_attributes ca
           ON ca.attribute_id = ad.id AND ca.character_id = v_char.id;

    -- the title skill: max level → total_xp → last practiced (same order as pickTitleSkill)
    SELECT jsonb_build_object(
               'name', cs.name, 'level', public._skill_level_for_xp(cs.total_xp), 'icon', cs.icon,
               'primary_attribute', ad.code)
    INTO v_title
    FROM public.character_skills cs
    LEFT JOIN public.attribute_definitions ad ON ad.id = cs.primary_attribute_id
    WHERE cs.character_id = v_char.id
    ORDER BY public._skill_level_for_xp(cs.total_xp) DESC, cs.total_xp DESC,
             cs.last_practiced_at DESC NULLS LAST, cs.id
    LIMIT 1;

    v_streak := public._streak_info(v_char.id);

    RETURN jsonb_build_object(
        'user_id',     p_user_id,
        'name',        v_char.name,
        'class',       v_char.class,
        'level',       v_char.level,
        'tier',        public._snapshot_tier(v_char.level),
        'aspect',      public._snapshot_aspect(v_attributes),
        'attributes',  COALESCE(v_attributes, '{}'::jsonb),
        'title_skill', v_title,
        'relics',      public._top_relics(v_char.id),
        'streak',      COALESCE((v_streak->>'current')::INT, 0),
        'today_done',  COALESCE((v_streak->>'today_done')::BOOLEAN, false),
        'summary',     CASE WHEN COALESCE(v_share, true)
                            THEN public._day_summary(v_char.id, (v_streak->>'today')::DATE)
                            ELSE NULL END
    );
END;
$$;

REVOKE ALL ON FUNCTION public._friend_card(UUID) FROM PUBLIC, anon, authenticated;

-- ── 7. One-off grant for existing skills (by the hours they already have) ──
INSERT INTO public.skill_relics (character_id, skill_id, tier, earned_date)
SELECT cs.character_id, cs.id, t, (now() AT TIME ZONE 'UTC')::DATE
FROM public.character_skills cs
CROSS JOIN LATERAL generate_series(1, public._relic_tier_for_hours(cs.total_hours)) t
ON CONFLICT (skill_id, tier) DO NOTHING;

-- snapshots of today carry the granted relics
UPDATE public.character_snapshots s
SET relics = public._top_relics(s.character_id), updated_at = now()
WHERE s.relics IS DISTINCT FROM public._top_relics(s.character_id)
  AND s.snapshot_date = (SELECT max(s2.snapshot_date) FROM public.character_snapshots s2
                         WHERE s2.character_id = s.character_id);


-- ── 8. RPC: my relics and progress ──────────────────────────────────────────
-- STABLE without locks (PostgREST runs it read-only).
CREATE OR REPLACE FUNCTION public.get_my_relics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_character_id UUID;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT id INTO v_character_id FROM public.characters WHERE profile_id = auth.uid();
    IF v_character_id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'skill_id', cs.id, 'name', cs.name, 'icon', cs.icon, 'primary_attribute', ad.code,
                   'hours', cs.total_hours,
                   'current_tier', COALESCE((SELECT max(r.tier) FROM public.skill_relics r WHERE r.skill_id = cs.id), 0),
                   'next_threshold', public._relic_threshold(
                       COALESCE((SELECT max(r.tier) FROM public.skill_relics r WHERE r.skill_id = cs.id), 0) + 1))
                 ORDER BY cs.total_hours DESC, cs.name)
        FROM public.character_skills cs
        LEFT JOIN public.attribute_definitions ad ON ad.id = cs.primary_attribute_id
        WHERE cs.character_id = v_character_id
    ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_relics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_relics() TO authenticated;
