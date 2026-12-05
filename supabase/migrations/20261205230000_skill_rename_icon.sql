-- Skill sheet: rename and change the icon (docs/ai-context/architecture.md, «Карточка навыка»).
-- rename_skill(p_skill_id, p_name): the name passes _check_skill_name (2–40, letters / digits / space / . + # -, the
--   ban list); another skill of the character that has this name or alias (normalised) → SKILL_EXISTS. The old name
--   becomes an alias of the skill (the AI report / plan still recognise it). The skill's attributes, hours and xp are
--   untouched; the name copied into its quests (quests.skill_name) follows.
-- set_skill_icon(p_skill_id, p_icon): only a key of the list (supabase/functions/_shared/skillIcons.json).
-- Both: SECURITY DEFINER, the skill must belong to the caller's character (SKILL_NOT_FOUND otherwise).

CREATE OR REPLACE FUNCTION public._valid_skill_icon(p_icon TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT p_icon = ANY (ARRAY['programming', 'design', 'writing', 'reading', 'languages', 'study', 'math', 'sport', 'running', 'swimming', 'cycling', 'yoga', 'stretching', 'meditation', 'sleep', 'nutrition', 'cooking', 'cleaning', 'home', 'repair', 'garden', 'music', 'instrument', 'singing', 'drawing', 'photo', 'video', 'editing', 'marketing', 'sales', 'finance', 'business', 'planning', 'work', 'meeting', 'call', 'communication', 'family', 'kids', 'friends', 'volunteering', 'travel', 'driving', 'walking', 'games', 'chess', 'blog', 'social_media', 'science', 'misc']::TEXT[])
$$;

REVOKE ALL ON FUNCTION public._valid_skill_icon(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rename_skill(p_skill_id UUID, p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_char   UUID := public._current_character_id();
    v_new    TEXT;
    v_skill  public.character_skills%ROWTYPE;
    v_other  UUID;
    v_alias  TEXT[];
BEGIN
    SELECT * INTO v_skill FROM public.character_skills cs
    WHERE cs.id = p_skill_id AND cs.character_id = v_char FOR UPDATE;
    IF v_skill.id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'SKILL_NOT_FOUND';
    END IF;

    v_new := public._check_skill_name(p_name);

    -- the same name (a re-cased spelling is a rename too)
    IF v_new = v_skill.name THEN
        RETURN jsonb_build_object('id', v_skill.id, 'name', v_skill.name, 'icon', v_skill.icon,
                                  'aliases', to_jsonb(v_skill.aliases));
    END IF;

    SELECT cs.id INTO v_other FROM public.character_skills cs
    WHERE cs.character_id = v_char AND cs.id <> v_skill.id
      AND (public._normalize_skill_name(cs.name) = public._normalize_skill_name(v_new)
           OR EXISTS (SELECT 1 FROM unnest(cs.aliases) a
                      WHERE public._normalize_skill_name(a) = public._normalize_skill_name(v_new)))
    LIMIT 1;
    IF v_other IS NOT NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'SKILL_EXISTS';
    END IF;

    -- aliases: without the new name (it is the name now), with the old one
    SELECT COALESCE(array_agg(a), '{}'::TEXT[]) INTO v_alias
    FROM unnest(v_skill.aliases) a
    WHERE public._normalize_skill_name(a) <> public._normalize_skill_name(v_new);
    IF public._normalize_skill_name(v_skill.name) <> public._normalize_skill_name(v_new)
       AND NOT EXISTS (SELECT 1 FROM unnest(v_alias) a
                       WHERE public._normalize_skill_name(a) = public._normalize_skill_name(v_skill.name)) THEN
        v_alias := v_alias || v_skill.name;
    END IF;

    UPDATE public.character_skills SET name = v_new, aliases = v_alias WHERE id = v_skill.id;
    UPDATE public.quests SET skill_name = v_new WHERE skill_id = v_skill.id;

    RETURN jsonb_build_object('id', v_skill.id, 'name', v_new, 'icon', v_skill.icon, 'aliases', to_jsonb(v_alias));
END;
$$;

REVOKE ALL ON FUNCTION public.rename_skill(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_skill(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_skill_icon(p_skill_id UUID, p_icon TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_char  UUID := public._current_character_id();
    v_skill public.character_skills%ROWTYPE;
BEGIN
    SELECT * INTO v_skill FROM public.character_skills cs
    WHERE cs.id = p_skill_id AND cs.character_id = v_char FOR UPDATE;
    IF v_skill.id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'SKILL_NOT_FOUND';
    END IF;
    IF p_icon IS NULL OR NOT public._valid_skill_icon(p_icon) THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_SKILL_ICON';
    END IF;
    UPDATE public.character_skills SET icon = p_icon WHERE id = v_skill.id;
    RETURN jsonb_build_object('id', v_skill.id, 'name', v_skill.name, 'icon', p_icon);
END;
$$;

REVOKE ALL ON FUNCTION public.set_skill_icon(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_skill_icon(UUID, TEXT) TO authenticated;
