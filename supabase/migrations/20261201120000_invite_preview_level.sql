-- Invite preview: + level and tier of the inviter's character (for the avatar on /invite/:code).
-- get_invite_preview(code) → { name, class, level, tier } or null; still nothing else, still open to anon.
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
    SELECT c.name, c.class, c.level INTO v_row
    FROM public.profiles p
    JOIN public.characters c ON c.profile_id = p.id
    WHERE p.friend_code = v_code;
    IF v_row.name IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
        'name',  v_row.name,
        'class', v_row.class,
        'level', v_row.level,
        'tier',  public._snapshot_tier(v_row.level)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_invite_preview(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(TEXT) TO anon, authenticated;
