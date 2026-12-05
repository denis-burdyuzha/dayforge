-- Link previews (Open Graph) — docs/ai-context/public.md, deploy.md.
-- 1. Storage bucket `og`: public read by URL (public bucket; no SELECT policy for anon — nobody can list it);
--    authenticated users write only their own folder `<user_id>/character.png | invite.png` (PNG, ≤ 2 MB).
-- 2. set_og_meta(p_hash): the client uploaded both images for this hash → profiles.og_hash / og_updated_at.
-- 3. og_image_owner (uuid) — only in get_public_character / get_invite_preview / get_challenge_invite: the user
--    whose og images the preview uses; null until that user has uploaded them (the middleware then uses
--    /og-default.png).
-- 4. get_public_character.total_hours = the sum of the skills' hours (same number as the own showcase).

-- ── 1. Bucket and policies ──────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('og', 'og', true, 2097152, ARRAY['image/png'])
ON CONFLICT (id) DO UPDATE
SET public = true, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "og: select own" ON storage.objects;
DROP POLICY IF EXISTS "og: insert own" ON storage.objects;
DROP POLICY IF EXISTS "og: update own" ON storage.objects;
DROP POLICY IF EXISTS "og: delete own" ON storage.objects;

-- upsert needs SELECT + INSERT + UPDATE on the own objects
CREATE POLICY "og: select own" ON storage.objects
    FOR SELECT TO authenticated
    USING (bucket_id = 'og' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "og: insert own" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'og'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND array_length(storage.foldername(name), 1) = 1
        AND storage.filename(name) IN ('character.png', 'invite.png')
    );

CREATE POLICY "og: update own" ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'og' AND (storage.foldername(name))[1] = auth.uid()::text)
    WITH CHECK (
        bucket_id = 'og'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND array_length(storage.foldername(name), 1) = 1
        AND storage.filename(name) IN ('character.png', 'invite.png')
    );

CREATE POLICY "og: delete own" ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'og' AND (storage.foldername(name))[1] = auth.uid()::text);


-- ── 2. set_og_meta ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_og_meta(p_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_hash TEXT := lower(btrim(COALESCE(p_hash, '')));
    v_at   TIMESTAMPTZ := public._now();
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    IF v_hash !~ '^[a-f0-9]{8,64}$' THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_HASH';
    END IF;
    UPDATE public.profiles SET og_hash = v_hash, og_updated_at = v_at WHERE id = auth.uid();
    RETURN jsonb_build_object('og_hash', v_hash, 'og_updated_at', v_at);
END;
$$;

REVOKE ALL ON FUNCTION public.set_og_meta(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_og_meta(TEXT) TO authenticated;

-- the og owner of a user: the user id once their images exist, else null
CREATE OR REPLACE FUNCTION public._og_image_owner(p_user_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT id FROM public.profiles WHERE id = p_user_id AND og_updated_at IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public._og_image_owner(UUID) FROM PUBLIC, anon, authenticated;


-- ── 3. og_image_owner in the three preview RPCs ─────────────────────────────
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
        'total_hours',         (SELECT COALESCE(round(sum(COALESCE(total_hours, 0))), 0)::INT
                                FROM public.character_skills WHERE character_id = v_char.id),
        'skills_count',        (SELECT count(*)::INT FROM public.character_skills WHERE character_id = v_char.id),
        'streak',              COALESCE((public._streak_info(v_char.id)->>'current')::INT, 0),
        'division',            v_division,
        'seals',               public._seal_counts(v_user_id),
        'league_awards_count', (SELECT count(*)::INT FROM public.league_awards WHERE user_id = v_user_id),
        'og_image_owner',      public._og_image_owner(v_user_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_character(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_character(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_invite_preview(p_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_code TEXT := upper(btrim(COALESCE(p_code, '')));
    v_row  RECORD;
BEGIN
    IF v_code !~ '^[A-Z0-9]{8}$' THEN
        RETURN NULL;
    END IF;
    SELECT p.id, c.name, c.class, c.level INTO v_row
    FROM public.profiles p
    JOIN public.characters c ON c.profile_id = p.id
    WHERE p.friend_code = v_code;
    IF v_row.name IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
        'name',           v_row.name,
        'class',          v_row.class,
        'level',          v_row.level,
        'tier',           public._snapshot_tier(v_row.level),
        'og_image_owner', public._og_image_owner(v_row.id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_invite_preview(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_challenge_invite(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_token TEXT := upper(btrim(COALESCE(p_token, '')));
    v_row   RECORD;
BEGIN
    IF v_token !~ '^[A-Z0-9]{12}$' THEN
        RETURN NULL;
    END IF;
    SELECT c.metric, c.skill_label, c.duration_days, c.status, c.created_at, c.creator_id,
           ch.name, ch.class, ch.level
    INTO v_row
    FROM public.challenges c
    JOIN public.characters ch ON ch.profile_id = c.creator_id
    WHERE c.invite_token = v_token;
    IF v_row.name IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
        'creator_name',   v_row.name,
        'creator_class',  v_row.class,
        'creator_level',  v_row.level,
        'creator_tier',   public._snapshot_tier(v_row.level),
        'metric',         v_row.metric,
        'skill_name',     v_row.skill_label,
        'duration_days',  v_row.duration_days,
        'status',         CASE WHEN v_row.status = 'pending' AND v_row.created_at < public._now() - INTERVAL '72 hours'
                               THEN 'expired' ELSE v_row.status END,
        'og_image_owner', public._og_image_owner(v_row.creator_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_challenge_invite(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_challenge_invite(TEXT) TO anon, authenticated;
