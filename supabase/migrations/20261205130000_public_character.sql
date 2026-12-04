-- Handle and public character page (docs/ai-context/public.md).
-- 1. profiles: handle (lowercase, unique), public_profile, og_hash, og_updated_at; handle_changed_at for the 7-day
--    cooldown. The client may UPDATE only public_profile (column grant); the handle changes through set_handle.
-- 2. Handle rules (_handle_error): 3–20 chars, ^[a-z0-9_]+$, no leading / trailing '_', no '__', 30 reserved
--    words, the ban list (with translit, _name_is_banned). set_handle → INVALID_HANDLE / HANDLE_NOT_ALLOWED /
--    HANDLE_TAKEN / HANDLE_COOLDOWN; suggest_handle() → a free handle from the transliterated character name.
-- 3. get_public_character(p_handle) — anon + authenticated; null unless the profile is public. Strictly the listed
--    fields.
-- 4. Evolution keyframes from character_snapshots (_evolution_keyframes, ≤ 12): get_public_evolution(p_handle) —
--    anon + authenticated, public profiles only; get_my_evolution() — the caller's own. Day numbers, no dates.

-- ── 1. profiles ─────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS handle            TEXT NULL,
    ADD COLUMN IF NOT EXISTS handle_changed_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS public_profile    BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS og_hash           TEXT NULL,
    ADD COLUMN IF NOT EXISTS og_updated_at     TIMESTAMPTZ NULL;

ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_handle_key UNIQUE (handle),
    ADD CONSTRAINT profiles_handle_check CHECK (
        handle IS NULL OR (handle ~ '^[a-z0-9_]{3,20}$' AND handle !~ '^_' AND handle !~ '_$' AND handle !~ '__')
    );

GRANT UPDATE (public_profile) ON public.profiles TO authenticated;


-- ── 2. Handle rules ─────────────────────────────────────────────────────────
-- Paths and words that must never be a handle (30)
CREATE OR REPLACE FUNCTION public._handle_reserved()
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT ARRAY[
        'app', 'admin', 'api', 'c', 'invite', 'challenge', 'login', 'logout', 'settings', 'support',
        'dayforge', 'auth', 'callback', 'dev', 'root', 'system', 'help', 'about', 'privacy', 'terms',
        'static', 'assets', 'og', 'public', 'user', 'users', 'me', 'profile', 'league', 'showcase'
    ]
$$;

REVOKE ALL ON FUNCTION public._handle_reserved() FROM PUBLIC, anon, authenticated;

-- null = allowed; otherwise INVALID_HANDLE / HANDLE_NOT_ALLOWED (the input is already lowercased)
CREATE OR REPLACE FUNCTION public._handle_error(p_handle TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF p_handle IS NULL
       OR p_handle !~ '^[a-z0-9_]{3,20}$'
       OR p_handle ~ '^_' OR p_handle ~ '_$' OR p_handle ~ '__' THEN
        RETURN 'INVALID_HANDLE';
    END IF;
    IF p_handle = ANY (public._handle_reserved()) OR public._name_is_banned(p_handle) THEN
        RETURN 'HANDLE_NOT_ALLOWED';
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._handle_error(TEXT) FROM PUBLIC, anon, authenticated;

-- Cyrillic → Latin for handle suggestions (the reverse of _translit_for_ban's direction)
CREATE OR REPLACE FUNCTION public._handle_translit(p_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT translate(
        replace(replace(replace(replace(replace(replace(replace(replace(replace(
            lower(COALESCE(p_text, '')),
            'щ', 'shch'), 'ш', 'sh'), 'ч', 'ch'), 'ж', 'zh'), 'х', 'kh'), 'ц', 'ts'), 'ю', 'yu'), 'я', 'ya'),
            'ё', 'e'),
        'абвгдезийклмнопрстуфыэъь',
        'abvgdeziyklmnoprstufye'
    )
$$;

REVOKE ALL ON FUNCTION public._handle_translit(TEXT) FROM PUBLIC, anon, authenticated;

-- set_handle(p_handle) → { handle }. Case-insensitive (stored lowercase). Changing at most once per 7 days;
-- the first handle and re-setting the same one are free.
CREATE OR REPLACE FUNCTION public.set_handle(p_handle TEXT)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid     UUID := auth.uid();
    v_handle  TEXT := lower(btrim(COALESCE(p_handle, '')));
    v_current TEXT;
    v_changed TIMESTAMPTZ;
    v_error   TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;

    SELECT handle, handle_changed_at INTO v_current, v_changed
    FROM public.profiles WHERE id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING MESSAGE = 'PROFILE_NOT_FOUND';
    END IF;

    IF v_current = v_handle THEN
        RETURN jsonb_build_object('handle', v_current);
    END IF;

    v_error := public._handle_error(v_handle);
    IF v_error IS NOT NULL THEN
        RAISE EXCEPTION USING MESSAGE = v_error;
    END IF;

    IF v_current IS NOT NULL AND v_changed IS NOT NULL AND v_changed > public._now() - INTERVAL '7 days' THEN
        RAISE EXCEPTION USING MESSAGE = 'HANDLE_COOLDOWN',
            DETAIL = to_char(v_changed + INTERVAL '7 days', 'YYYY-MM-DD"T"HH24:MI:SSOF');
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE handle = v_handle AND id <> v_uid) THEN
        RAISE EXCEPTION USING MESSAGE = 'HANDLE_TAKEN';
    END IF;

    BEGIN
        UPDATE public.profiles
        SET handle = v_handle, handle_changed_at = public._now()
        WHERE id = v_uid;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION USING MESSAGE = 'HANDLE_TAKEN';
    END;

    RETURN jsonb_build_object('handle', v_handle);
END;
$$;

REVOKE ALL ON FUNCTION public.set_handle(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_handle(TEXT) TO authenticated;

-- suggest_handle() → { handle }: the transliterated character name (or username), cleaned to the handle rules;
-- if taken / not allowed — the same base + 2–4 digits.
CREATE OR REPLACE FUNCTION public.suggest_handle()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid       UUID := auth.uid();
    v_source    TEXT;
    v_base      TEXT;
    v_candidate TEXT;
    v_attempt   INT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;

    SELECT COALESCE(NULLIF(btrim(c.name), ''), p.username, '')
    INTO v_source
    FROM public.profiles p
    LEFT JOIN public.characters c ON c.profile_id = p.id
    WHERE p.id = v_uid;

    v_base := regexp_replace(public._handle_translit(v_source), '[^a-z0-9]+', '_', 'g');
    v_base := regexp_replace(v_base, '^_+|_+$', '', 'g');
    v_base := left(v_base, 15);
    v_base := regexp_replace(v_base, '_+$', '', 'g');
    IF length(v_base) < 3 OR public._handle_error(v_base) = 'HANDLE_NOT_ALLOWED' THEN
        v_base := 'hero';
    END IF;

    v_candidate := v_base;
    FOR v_attempt IN 1..40 LOOP
        IF public._handle_error(v_candidate) IS NULL
           AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE handle = v_candidate AND id <> v_uid) THEN
            RETURN jsonb_build_object('handle', v_candidate);
        END IF;
        v_candidate := v_base || (floor(random() * power(10, 2 + LEAST(2, v_attempt / 10))))::INT::TEXT;
    END LOOP;

    RETURN jsonb_build_object('handle', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.suggest_handle() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_handle() TO authenticated;


-- ── 3. Public character ─────────────────────────────────────────────────────
-- Skill rank by level — the copy of getSkillRank (skillPresentation.ts)
CREATE OR REPLACE FUNCTION public._skill_rank(p_level INT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN p_level >= 15 THEN 'Грандмастер'
        WHEN p_level >= 10 THEN 'Мастер'
        WHEN p_level >= 6  THEN 'Адепт'
        WHEN p_level >= 3  THEN 'Искатель'
        ELSE 'Посвящённый'
    END
$$;

REVOKE ALL ON FUNCTION public._skill_rank(INT) FROM PUBLIC, anon, authenticated;

-- The user's first day in the path (their day of character creation)
CREATE OR REPLACE FUNCTION public._path_first_day(p_character_id UUID)
RETURNS DATE
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT LEAST(
        public._user_today(c.profile_id, c.created_at),
        (SELECT min(s.snapshot_date) FROM public.character_snapshots s WHERE s.character_id = c.id)
    )
    FROM public.characters c
    WHERE c.id = p_character_id
$$;

REVOKE ALL ON FUNCTION public._path_first_day(UUID) FROM PUBLIC, anon, authenticated;

-- Relics for public output: no skill ids or hours
CREATE OR REPLACE FUNCTION public._public_relics(p_relics JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'skill_name', r->>'skill_name', 'icon', r->'icon',
               'primary_attribute', r->'primary_attribute', 'tier', (r->>'tier')::INT)
             ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(COALESCE(p_relics, '[]'::jsonb)) WITH ORDINALITY AS e(r, ord)
$$;

REVOKE ALL ON FUNCTION public._public_relics(JSONB) FROM PUBLIC, anon, authenticated;

-- The profile behind a public handle (null if none / not public)
CREATE OR REPLACE FUNCTION public._public_profile_id(p_handle TEXT)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT p.id
    FROM public.profiles p
    WHERE lower(btrim(COALESCE(p_handle, ''))) ~ '^[a-z0-9_]{3,20}$'
      AND p.handle = lower(btrim(p_handle))
      AND p.public_profile
$$;

REVOKE ALL ON FUNCTION public._public_profile_id(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_character(p_handle TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id    UUID := public._public_profile_id(p_handle);
    v_char       RECORD;
    v_attributes JSONB;
    v_title      JSONB;
    v_division   INT;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT c.id, c.name, c.class, c.level INTO v_char
    FROM public.characters c WHERE c.profile_id = v_user_id;
    IF v_char.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT jsonb_object_agg(ad.code, COALESCE(ca.value, 1)) INTO v_attributes
    FROM public.attribute_definitions ad
    LEFT JOIN public.character_attributes ca
           ON ca.attribute_id = ad.id AND ca.character_id = v_char.id;

    -- the title skill: same order as _friend_card / pickTitleSkill
    SELECT jsonb_build_object(
               'rank', public._skill_rank(public._skill_level_for_xp(cs.total_xp)),
               'skill_name', cs.name, 'icon', cs.icon)
    INTO v_title
    FROM public.character_skills cs
    WHERE cs.character_id = v_char.id
    ORDER BY public._skill_level_for_xp(cs.total_xp) DESC, cs.total_xp DESC,
             cs.last_practiced_at DESC NULLS LAST, cs.id
    LIMIT 1;

    SELECT league_division INTO v_division FROM public.profiles WHERE id = v_user_id;

    RETURN jsonb_build_object(
        'name',                v_char.name,
        'class',               v_char.class,
        'level',               v_char.level,
        'tier',                public._snapshot_tier(v_char.level),
        'aspect',              public._snapshot_aspect(v_attributes),
        'attributes',          COALESCE(v_attributes, '{}'::jsonb),
        'title',               v_title,
        'relics',              public._public_relics(public._top_relics(v_char.id)),
        'days_in_path',        GREATEST(1, public._user_today(v_user_id) - public._path_first_day(v_char.id) + 1),
        'total_hours',         (SELECT COALESCE(round(sum(COALESCE(q.hours, 0))), 0)::INT
                                FROM public.quests q
                                JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
                                WHERE dp.character_id = v_char.id AND q.status = 'completed'),
        'skills_count',        (SELECT count(*)::INT FROM public.character_skills WHERE character_id = v_char.id),
        'streak',              COALESCE((public._streak_info(v_char.id)->>'current')::INT, 0),
        'division',            v_division,
        'seals',               public._seal_counts(v_user_id),
        'league_awards_count', (SELECT count(*)::INT FROM public.league_awards WHERE user_id = v_user_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_character(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_character(TEXT) TO anon, authenticated;


-- ── 4. Evolution keyframes ──────────────────────────────────────────────────
-- From the snapshots in date order: the first day; every tier change; every aspect change; every new relic in the
-- top relics; days when the level crosses a multiple of 5; the last snapshot. At most 12: if more — the first, the
-- last, every tier change and the most recent of the rest. Frames carry the day number in the path, never dates.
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
    v_prev_keys  TEXT[];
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
        SELECT s.snapshot_date, s.level, s.tier, s.attributes, s.aspect, s.relics
        FROM public.character_snapshots s
        WHERE s.character_id = p_character_id
        ORDER BY s.snapshot_date
    LOOP
        v_events := '[]'::jsonb;
        IF NOT v_has_prev THEN
            v_events := v_events || jsonb_build_object('kind', 'start', 'text', 'Начало пути');
        ELSE
            IF v_snap.tier <> v_prev.tier THEN
                v_events := v_events || jsonb_build_object('kind', 'tier', 'text', 'Новая форма');
            END IF;
            IF v_snap.aspect IS DISTINCT FROM v_prev.aspect THEN
                v_events := v_events || jsonb_build_object(
                    'kind', 'aspect',
                    'text', CASE WHEN v_snap.aspect IS NULL THEN 'Аспект рассеялся'
                                 ELSE 'Аспект: ' || COALESCE(
                                     (SELECT name FROM public.attribute_definitions WHERE code = v_snap.aspect),
                                     v_snap.aspect) END);
            END IF;
            SELECT COALESCE(array_agg((r->>'skill_id') || ':' || (r->>'tier')), '{}') INTO v_prev_keys
            FROM jsonb_array_elements(COALESCE(v_prev.relics, '[]'::jsonb)) r;
            FOR v_relic IN SELECT r FROM jsonb_array_elements(COALESCE(v_snap.relics, '[]'::jsonb)) r LOOP
                IF NOT ((v_relic->>'skill_id') || ':' || (v_relic->>'tier')) = ANY (v_prev_keys) THEN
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

CREATE OR REPLACE FUNCTION public._evolution_payload(p_user_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object(
        'name',   c.name,
        'class',  c.class,
        'frames', public._evolution_keyframes(c.id))
    FROM public.characters c
    WHERE c.profile_id = p_user_id
$$;

REVOKE ALL ON FUNCTION public._evolution_payload(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_evolution(p_handle TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id UUID := public._public_profile_id(p_handle);
BEGIN
    IF v_user_id IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN public._evolution_payload(v_user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_evolution(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_evolution(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_evolution()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    RETURN public._evolution_payload(auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_evolution() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_evolution() TO authenticated;
