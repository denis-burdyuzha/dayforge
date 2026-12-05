-- suggest_handle: the suffix of a taken handle is exactly 2–4 digits as documented (floor(random() * 100) gave a
-- single digit in ~10% of suggestions — and made public_character.test.ts flaky).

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
    v_low       INT;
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
        -- exactly 2, then 3, then 4 digits: 10..99, 100..999, 1000..9999 (random() * 10^d gave 0..9 too)
        v_low := power(10, 1 + LEAST(2, v_attempt / 10))::INT;
        v_candidate := v_base || (v_low + floor(random() * 9 * v_low))::INT::TEXT;
    END LOOP;

    RETURN jsonb_build_object('handle', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.suggest_handle() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_handle() TO authenticated;
