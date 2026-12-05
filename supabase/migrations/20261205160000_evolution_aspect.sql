-- «Мой путь»: an aspect event only when the new aspect (or «рассеялся») holds for the next snapshot as well, or
-- is the latest; it is compared with the last such stable aspect. Near-equal attributes flipped the aspect day by
-- day and filled the 12 frames with «Аспект рассеялся / Аспект: Выносливость» (live: bots 1, 2, 14, 25).
-- Relic events as in 20261205150000_evolution_relics.sql; the rest unchanged.

CREATE OR REPLACE FUNCTION public._evolution_keyframes(p_character_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_max        CONSTANT INT := 12;
    v_first_day  DATE := public._path_first_day(p_character_id);
    v_prev       RECORD;
    v_snap       RECORD;
    v_has_prev   BOOLEAN := false;
    v_events     JSONB;
    -- skill_id → the highest relic tier seen in any earlier snapshot (snapshots keep only the top 3)
    v_seen       JSONB := '{}'::jsonb;
    -- the last aspect that held for two snapshots in a row (or the first snapshot's)
    v_stable     TEXT;
    v_relic      JSONB;
    v_frames     JSONB := '[]'::jsonb;
    v_count      INT;
    v_last_date  DATE;
    v_idx        INT := 0;
BEGIN
    SELECT max(snapshot_date) INTO v_last_date FROM public.character_snapshots WHERE character_id = p_character_id;
    IF v_last_date IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    FOR v_snap IN
        SELECT s.snapshot_date, s.level, s.tier, s.attributes, s.aspect, s.relics,
               lead(s.aspect) OVER w AS next_aspect,
               lead(s.snapshot_date) OVER w IS NULL AS is_last
        FROM public.character_snapshots s
        WHERE s.character_id = p_character_id
        WINDOW w AS (ORDER BY s.snapshot_date)
        ORDER BY s.snapshot_date
    LOOP
        v_events := '[]'::jsonb;
        IF NOT v_has_prev THEN
            v_events := v_events || jsonb_build_object('kind', 'start', 'text', 'Начало пути');
            v_stable := v_snap.aspect;
        ELSE
            IF v_snap.tier <> v_prev.tier THEN
                v_events := v_events || jsonb_build_object('kind', 'tier', 'text', 'Новая форма');
            END IF;
            -- a one-day flicker of near-equal attributes is not an event: the new state must hold for the next
            -- snapshot too (or be the latest)
            IF v_snap.aspect IS DISTINCT FROM v_stable
               AND (v_snap.is_last OR v_snap.next_aspect IS NOT DISTINCT FROM v_snap.aspect) THEN
                v_stable := v_snap.aspect;
                v_events := v_events || jsonb_build_object(
                    'kind', 'aspect',
                    'text', CASE WHEN v_snap.aspect IS NULL THEN 'Аспект рассеялся'
                                 ELSE 'Аспект: ' || COALESCE(
                                     (SELECT name FROM public.attribute_definitions WHERE code = v_snap.aspect),
                                     v_snap.aspect) END);
            END IF;
            FOR v_relic IN SELECT r FROM jsonb_array_elements(COALESCE(v_snap.relics, '[]'::jsonb)) r LOOP
                IF (v_relic->>'tier')::INT > COALESCE((v_seen->>(v_relic->>'skill_id'))::INT, 0) THEN
                    v_events := v_events || jsonb_build_object(
                        'kind', 'relic',
                        'text', 'Реликвия: ' || (v_relic->>'skill_name') || ' ' ||
                                (ARRAY['I', 'II', 'III', 'IV'])[LEAST(4, GREATEST(1, (v_relic->>'tier')::INT))]);
                END IF;
            END LOOP;
            IF v_snap.level / 5 > v_prev.level / 5 THEN
                v_events := v_events || jsonb_build_object(
                    'kind', 'level', 'text', 'Уровень ' || ((v_snap.level / 5) * 5)::TEXT);
            END IF;
        END IF;
        IF v_snap.snapshot_date = v_last_date AND jsonb_array_length(v_events) = 0 THEN
            v_events := jsonb_build_array(jsonb_build_object('kind', 'now', 'text', 'Сейчас'));
        END IF;

        IF jsonb_array_length(v_events) > 0 THEN
            v_frames := v_frames || jsonb_build_array(jsonb_build_object(
                '_idx',       v_idx,
                '_last',      v_snap.snapshot_date = v_last_date,
                'day',        v_snap.snapshot_date - v_first_day + 1,
                'level',      v_snap.level,
                'tier',       v_snap.tier,
                'attributes', v_snap.attributes,
                'aspect',     v_snap.aspect,
                'relics',     public._public_relics(v_snap.relics),
                'caption',    v_events->0->>'text',
                'events',     v_events));
            v_idx := v_idx + 1;
        END IF;
        SELECT v_seen || COALESCE(jsonb_object_agg(r->>'skill_id',
                   GREATEST((r->>'tier')::INT, COALESCE((v_seen->>(r->>'skill_id'))::INT, 0))), '{}'::jsonb)
        INTO v_seen
        FROM jsonb_array_elements(COALESCE(v_snap.relics, '[]'::jsonb)) r;
        v_prev := v_snap;
        v_has_prev := true;
    END LOOP;

    v_count := jsonb_array_length(v_frames);
    IF v_count > c_max THEN
        -- keep: first, last, every tier change; fill the rest with the most recent others
        WITH f AS (
            SELECT e AS frame, (e->>'_idx')::INT AS idx,
                   ((e->>'_idx')::INT = 0 OR (e->>'_last')::BOOLEAN
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements(e->'events') ev WHERE ev->>'kind' = 'tier')) AS must
            FROM jsonb_array_elements(v_frames) e
        ), ranked AS (
            SELECT frame, idx, must,
                   row_number() OVER (PARTITION BY must ORDER BY idx DESC) AS rn_desc
            FROM f
        )
        SELECT jsonb_agg(frame ORDER BY idx) INTO v_frames
        FROM ranked
        WHERE must OR rn_desc <= c_max - (SELECT count(*) FROM f WHERE must);
    END IF;

    RETURN (SELECT COALESCE(jsonb_agg(e - '_idx' - '_last' ORDER BY (e->>'_idx')::INT), '[]'::jsonb)
            FROM jsonb_array_elements(v_frames) e);
END;
$$;

REVOKE ALL ON FUNCTION public._evolution_keyframes(UUID) FROM PUBLIC, anon, authenticated;
