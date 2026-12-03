-- Display texts (character names, skill names): one check with the ban list.
--
-- _check_display_text(text, min, max, pattern, invalid_code) → the trimmed text, or raises invalid_code (length,
--   characters, double spaces) / NAME_NOT_ALLOWED (a banned root after _normalize_name_for_ban). Internal.
-- _check_character_name — the same rules as before (2–20, letters, digits, space, _ -), now through it.
-- New skills (_resolve_event_skill → create_skill, apply_day_report, apply_day_plan): 2–40, letters of any alphabet,
--   digits, space, . + # - («C++», «C#», «Node.js»); errors INVALID_SKILL_NAME / NAME_NOT_ALLOWED. Checked after the
--   dedup, so an existing skill (even with an old name that would not pass now) is still matched. Existing names are
--   not changed.
-- Client copy for the AI parsers: supabase/functions/_shared/ai/displayText.ts (+ bannedRoots.json); a test compares.

CREATE OR REPLACE FUNCTION public._check_display_text(
    p_text         TEXT,
    p_min          INT,
    p_max          INT,
    p_pattern      TEXT,
    p_invalid_code TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_text TEXT := btrim(COALESCE(p_text, ''));
BEGIN
    IF char_length(v_text) < p_min OR char_length(v_text) > p_max
       OR v_text !~ p_pattern
       OR position('  ' IN v_text) > 0 THEN
        RAISE EXCEPTION USING MESSAGE = p_invalid_code;
    END IF;
    IF EXISTS (SELECT 1 FROM public.banned_words b
               WHERE position(b.word IN public._normalize_name_for_ban(v_text)) > 0) THEN
        RAISE EXCEPTION USING MESSAGE = 'NAME_NOT_ALLOWED';
    END IF;
    RETURN v_text;
END;
$$;

REVOKE ALL ON FUNCTION public._check_display_text(TEXT, INT, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._check_character_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public._check_display_text(p_name, 2, 20, '^[[:alpha:][:digit:] _-]+$', 'INVALID_NAME');
$$;

REVOKE ALL ON FUNCTION public._check_character_name(TEXT) FROM PUBLIC, anon, authenticated;

-- A skill name: 2–40, letters, digits, space, . + # -
CREATE OR REPLACE FUNCTION public._check_skill_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public._check_display_text(
        regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g'), 2, 40,
        '^[[:alpha:][:digit:] .+#-]+$', 'INVALID_SKILL_NAME');
$$;

REVOKE ALL ON FUNCTION public._check_skill_name(TEXT) FROM PUBLIC, anon, authenticated;

-- ── _resolve_event_skill (last: 20261127120000) + the name check of a new skill ──
CREATE OR REPLACE FUNCTION public._resolve_event_skill(
    p_character_id UUID,
    p_skill        JSONB,
    p_invalid_code TEXT
)
RETURNS TABLE (skill_id UUID, skill_name TEXT, created BOOLEAN, codes TEXT[], icon TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_kind     TEXT;
    v_id       UUID;
    v_name     TEXT;
    v_new_name TEXT;
    v_codes    TEXT[];
    v_attr_ids UUID[];
    v_icon     TEXT;
BEGIN
    IF p_skill IS NULL OR jsonb_typeof(p_skill) <> 'object' THEN
        RAISE EXCEPTION USING MESSAGE = p_invalid_code;
    END IF;
    v_kind := p_skill->>'kind';

    IF v_kind = 'none' THEN
        RETURN QUERY SELECT NULL::UUID, NULL::TEXT, false, NULL::TEXT[], NULL::TEXT;
        RETURN;
    END IF;

    IF v_kind = 'existing' THEN
        IF (p_skill->>'skill_id') IS NULL
           OR (p_skill->>'skill_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION USING MESSAGE = 'SKILL_NOT_FOUND';
        END IF;
        SELECT cs.id, cs.name INTO v_id, v_name
        FROM public.character_skills cs
        WHERE cs.id = (p_skill->>'skill_id')::UUID
          AND cs.character_id = p_character_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION USING MESSAGE = 'SKILL_NOT_FOUND';
        END IF;
        RETURN QUERY SELECT v_id, v_name, false, NULL::TEXT[], NULL::TEXT;
        RETURN;
    END IF;

    IF v_kind IS DISTINCT FROM 'new' THEN
        RAISE EXCEPTION USING MESSAGE = p_invalid_code;
    END IF;

    v_new_name := regexp_replace(btrim(COALESCE(p_skill->>'name', '')), '\s+', ' ', 'g');
    IF v_new_name = '' OR length(v_new_name) > 60 THEN
        RAISE EXCEPTION USING MESSAGE = p_invalid_code;
    END IF;

    -- dedup: normalised name vs names and aliases of the user's skills
    SELECT cs.id, cs.name INTO v_id, v_name
    FROM public.character_skills cs
    WHERE cs.character_id = p_character_id
      AND (public._normalize_skill_name(cs.name) = public._normalize_skill_name(v_new_name)
           OR EXISTS (SELECT 1 FROM unnest(cs.aliases) a
                      WHERE public._normalize_skill_name(a) = public._normalize_skill_name(v_new_name)))
    ORDER BY cs.created_at
    LIMIT 1;

    IF v_id IS NOT NULL THEN
        RETURN QUERY SELECT v_id, v_name, false, NULL::TEXT[], NULL::TEXT;
        RETURN;
    END IF;

    -- a really new skill: the display-name rules + the ban list
    v_new_name := public._check_skill_name(v_new_name);

    IF jsonb_typeof(p_skill->'attributes') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_SKILL_ATTRIBUTES';
    END IF;
    SELECT array_agg(DISTINCT a) INTO v_codes
    FROM jsonb_array_elements_text(p_skill->'attributes') a;
    IF v_codes IS NULL OR cardinality(v_codes) < 1 OR cardinality(v_codes) > 2
       OR jsonb_array_length(p_skill->'attributes') > 2 THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_SKILL_ATTRIBUTES';
    END IF;
    -- keep the order the attributes were given in (primary first)
    SELECT array_agg(ad.id ORDER BY o.ord), array_agg(o.code ORDER BY o.ord) INTO v_attr_ids, v_codes
    FROM jsonb_array_elements_text(p_skill->'attributes') WITH ORDINALITY o(code, ord)
    JOIN public.attribute_definitions ad ON ad.code = o.code;
    IF v_attr_ids IS NULL OR cardinality(v_attr_ids) <> jsonb_array_length(p_skill->'attributes') THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_SKILL_ATTRIBUTES';
    END IF;

    v_icon := p_skill->>'icon';
    IF v_icon IS NOT NULL AND v_icon !~ '^[a-z0-9_]{1,40}$' THEN
        v_icon := NULL;
    END IF;

    INSERT INTO public.character_skills
        (character_id, name, primary_attribute_id, secondary_attribute_id, icon, total_hours, total_xp)
    VALUES
        (p_character_id, v_new_name, v_attr_ids[1], v_attr_ids[2], v_icon, 0, 0)
    RETURNING character_skills.id, character_skills.name INTO v_id, v_name;

    RETURN QUERY SELECT v_id, v_name, true, v_codes, v_icon;
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_event_skill(UUID, JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._resolve_event_skill(UUID, JSONB, TEXT) FROM anon, authenticated;
