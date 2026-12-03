-- League groups with a minimum size + the ban list also checks a phonetic Latin → Cyrillic reading.
--
-- 1. _league_week_open (last: 20261203130000): a week of ≥ 30 participants is split in one pass:
--    pools by division; newcomers (account < 14 days) are a pool of their own only when there are ≥ 10 of them,
--    else they stay in their divisions; a pool < 10 merges with a neighbour (Bronze with Silver, the others with the
--    lower neighbour; with none left — the other side; the last small division pool joins the newcomer pool) until
--    every pool has ≥ 10 or one pool is left; a pool of n is split into ceil(n / 30) groups of equal size.
--    So no group < 10 when the week has ≥ 30. Members assigned lazily before the opening are regrouped too (points
--    are computed from the days, nothing is lost). A merged group's `division` is the lowest of the pool (a label:
--    results use each member's profiles.league_division). < 30 → one common group, as before.
-- 2. _assign_league_member (last: 20261203160000), a late joiner of a ≥ 30 week: the least filled non-full group of
--    its division (the group's label or a member of that division), else the least filled non-full group of the week,
--    else a new group. No separate newcomer group for a late joiner.
-- 3. Ban list: _name_is_banned(text) — a banned root in _normalize_name_for_ban(text) or in
--    _normalize_name_for_ban(_translit_for_ban(text)) (shch→щ … ye→е, then single letters, x→кс, 0 3 4 6 → о з ч б).
--    «Huilusha», «blyat», «pizdec» are caught; «Sasha», «Shura» pass. _check_display_text uses it (character names
--    and skill names). TS copy: supabase/functions/_shared/ai/displayText.ts. Existing names are not touched.

-- ── 3. Ban list ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._translit_for_ban(p_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT translate(
        replace(
            replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
                replace(lower(COALESCE(p_text, '')), 'ё', 'е'),
                'shch', 'щ'), 'sch', 'щ'), 'sh', 'ш'), 'ch', 'ч'), 'zh', 'ж'), 'kh', 'х'), 'ts', 'ц'),
                'yu', 'ю'), 'ya', 'я'), 'yo', 'ё'), 'ye', 'е'),
            'x', 'кс'),
        'abcdefghijklmnopqrstuvwyz0346',
        'абкдефгхийклмнопкрстуввызозчб')
$$;

REVOKE ALL ON FUNCTION public._translit_for_ban(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._name_ban_variants(p_text TEXT)
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT ARRAY[
        public._normalize_name_for_ban(p_text),
        public._normalize_name_for_ban(public._translit_for_ban(p_text))
    ]
$$;

REVOKE ALL ON FUNCTION public._name_ban_variants(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._name_is_banned(p_text TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.banned_words b
        CROSS JOIN unnest(public._name_ban_variants(p_text)) v
        WHERE position(b.word IN v) > 0
    )
$$;

REVOKE ALL ON FUNCTION public._name_is_banned(TEXT) FROM PUBLIC, anon, authenticated;

-- _check_display_text (last: 20261203120000): the ban check through _name_is_banned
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
    IF public._name_is_banned(v_text) THEN
        RAISE EXCEPTION USING MESSAGE = 'NAME_NOT_ALLOWED';
    END IF;
    RETURN v_text;
END;
$$;

REVOKE ALL ON FUNCTION public._check_display_text(TEXT, INT, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;


-- ── 2. A late joiner ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._assign_league_member(
    p_user_id    UUID,
    p_week_start DATE,
    p_min_total  INT DEFAULT 0
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_group_max  CONSTANT INT := 30;
    v_group      UUID;
    v_count      INT;
    v_division   SMALLINT;
BEGIN
    IF p_user_id IS NULL OR p_week_start IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT group_id INTO v_group
    FROM public.league_memberships WHERE user_id = p_user_id AND week_start = p_week_start;
    IF v_group IS NOT NULL THEN
        RETURN v_group;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.characters WHERE profile_id = p_user_id)
       OR public._is_test_account(p_user_id) THEN
        RETURN NULL;
    END IF;

    -- one assignment of a week at a time (the counts below must not race)
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    SELECT group_id INTO v_group
    FROM public.league_memberships WHERE user_id = p_user_id AND week_start = p_week_start;
    IF v_group IS NOT NULL THEN
        RETURN v_group;
    END IF;

    SELECT count(*) INTO v_count FROM public.league_memberships m
    WHERE m.week_start = p_week_start AND NOT public._is_test_account(m.user_id);

    IF GREATEST(v_count + 1, COALESCE(p_min_total, 0)) < c_group_max THEN
        -- a small week: everybody in one group
        SELECT id INTO v_group
        FROM public.league_groups
        WHERE week_start = p_week_start
        ORDER BY created_at, id
        LIMIT 1;
        IF v_group IS NULL THEN
            INSERT INTO public.league_groups (week_start, division, is_newcomer)
            VALUES (p_week_start, 1, false)
            RETURNING id INTO v_group;
        END IF;
    ELSE
        SELECT COALESCE(league_division, 1) INTO v_division FROM public.profiles WHERE id = p_user_id;
        v_division := COALESCE(v_division, 1);

        -- the least filled non-full group of my division (its label, or a member of my division in a merged group)
        SELECT g.id INTO v_group
        FROM public.league_groups g
        LEFT JOIN public.league_memberships m ON m.group_id = g.id
        WHERE g.week_start = p_week_start AND NOT g.is_shadow
          AND (g.division = v_division
               OR EXISTS (SELECT 1 FROM public.league_memberships m2
                          JOIN public.profiles p2 ON p2.id = m2.user_id
                          WHERE m2.group_id = g.id AND p2.league_division = v_division))
        GROUP BY g.id, g.created_at
        HAVING count(m.user_id) < c_group_max
        ORDER BY count(m.user_id), g.created_at, g.id
        LIMIT 1;

        -- else the least filled non-full group of the week
        IF v_group IS NULL THEN
            SELECT g.id INTO v_group
            FROM public.league_groups g
            LEFT JOIN public.league_memberships m ON m.group_id = g.id
            WHERE g.week_start = p_week_start AND NOT g.is_shadow
            GROUP BY g.id, g.created_at
            HAVING count(m.user_id) < c_group_max
            ORDER BY count(m.user_id), g.created_at, g.id
            LIMIT 1;
        END IF;

        IF v_group IS NULL THEN
            INSERT INTO public.league_groups (week_start, division, is_newcomer)
            VALUES (p_week_start, v_division, false)
            RETURNING id INTO v_group;
        END IF;
    END IF;

    INSERT INTO public.league_memberships (group_id, user_id, week_start)
    VALUES (v_group, p_user_id, p_week_start);
    RETURN v_group;
END;
$$;

REVOKE ALL ON FUNCTION public._assign_league_member(UUID, DATE, INT) FROM PUBLIC, anon, authenticated;


-- ── 1. The opening of a week ────────────────────────────────────────────────
-- Pools of a ≥ 30 week → groups (internal; called by _league_week_open under the week lock)
CREATE OR REPLACE FUNCTION public._league_form_groups(p_week_start DATE, p_users UUID[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_group_max  CONSTANT INT := 30;
    c_group_min  CONSTANT INT := 10;
    -- pool 0 = newcomers, 1..5 = divisions (merged pools keep the lowest division)
    v_pool       SMALLINT;
    v_n          INT;
    v_lower      SMALLINT;
    v_upper      SMALLINT;
    v_target     SMALLINT;
    v_groups     INT;
    v_ids        UUID[];
    v_division   SMALLINT;
    v_user       UUID;
    v_i          INT;
BEGIN
    DROP TABLE IF EXISTS pg_temp._league_pool;
    CREATE TEMP TABLE _league_pool (user_id UUID PRIMARY KEY, pool SMALLINT NOT NULL, ord INT NOT NULL)
        ON COMMIT DROP;

    INSERT INTO _league_pool (user_id, pool, ord)
    SELECT p.id,
           CASE WHEN p.created_at > public._now() - INTERVAL '14 days' THEN -1
                ELSE COALESCE(p.league_division, 1) END,
           row_number() OVER (ORDER BY p.created_at, p.id)
    FROM public.profiles p
    WHERE p.id = ANY (p_users);

    -- newcomers: a pool of their own only when ≥ 10, else back to their divisions
    IF (SELECT count(*) FROM _league_pool WHERE pool = -1) >= c_group_min THEN
        UPDATE _league_pool SET pool = 0 WHERE pool = -1;
    ELSE
        UPDATE _league_pool lp SET pool = COALESCE(p.league_division, 1)
        FROM public.profiles p WHERE p.id = lp.user_id AND lp.pool = -1;
    END IF;

    -- merge small division pools: Bronze (the lowest) up, the others down; with no neighbour on that side — the other
    LOOP
        SELECT pool, count(*) INTO v_pool, v_n
        FROM _league_pool WHERE pool > 0
        GROUP BY pool HAVING count(*) < c_group_min
        ORDER BY pool LIMIT 1;
        EXIT WHEN v_pool IS NULL;

        SELECT max(pool) INTO v_lower FROM _league_pool WHERE pool > 0 AND pool < v_pool;
        SELECT min(pool) INTO v_upper FROM _league_pool WHERE pool > v_pool;
        v_target := CASE WHEN v_lower IS NULL THEN v_upper ELSE v_lower END;

        IF v_target IS NULL THEN
            -- the only division pool left: into the newcomer pool, if there is one
            IF EXISTS (SELECT 1 FROM _league_pool WHERE pool = 0) THEN
                UPDATE _league_pool SET pool = 0 WHERE pool = v_pool;
            END IF;
            EXIT;
        END IF;

        -- the merged pool keeps the lowest division as its label
        UPDATE _league_pool SET pool = LEAST(v_pool, v_target) WHERE pool IN (v_pool, v_target);
        v_pool := NULL;
    END LOOP;

    -- each pool → ceil(n / 30) groups of equal size (round-robin by account age)
    FOR v_pool IN SELECT DISTINCT pool FROM _league_pool ORDER BY pool LOOP
        SELECT array_agg(user_id ORDER BY ord) INTO v_ids FROM _league_pool WHERE pool = v_pool;
        v_groups := ceil(cardinality(v_ids)::NUMERIC / c_group_max)::INT;
        IF v_pool = 0 THEN
            SELECT COALESCE(min(p.league_division), 1) INTO v_division
            FROM public.profiles p WHERE p.id = ANY (v_ids);
        ELSE
            v_division := v_pool;
        END IF;

        DECLARE
            v_group_ids UUID[] := '{}';
            v_gid       UUID;
        BEGIN
            FOR v_i IN 1..v_groups LOOP
                INSERT INTO public.league_groups (week_start, division, is_newcomer)
                VALUES (p_week_start, v_division, v_pool = 0)
                RETURNING id INTO v_gid;
                v_group_ids := v_group_ids || v_gid;
            END LOOP;
            v_i := 0;
            FOREACH v_user IN ARRAY v_ids LOOP
                INSERT INTO public.league_memberships (group_id, user_id, week_start)
                VALUES (v_group_ids[(v_i % v_groups) + 1], v_user, p_week_start);
                v_i := v_i + 1;
            END LOOP;
        END;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._league_form_groups(DATE, UUID[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._league_week_open(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_group_max CONSTANT INT := 30;
    v_users UUID[];
    v_user  UUID;
    v_start TIMESTAMPTZ := p_week_start::TIMESTAMP AT TIME ZONE 'Europe/Chisinau';
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    -- the active players + whoever was already assigned lazily (not finalized)
    SELECT COALESCE(array_agg(u ORDER BY u), '{}') INTO v_users
    FROM (
        SELECT p.id AS u
        FROM public.profiles p
        JOIN public.characters c ON c.profile_id = p.id
        WHERE NOT public._is_test_account(p.id)
          AND (p.created_at >= v_start - INTERVAL '14 days'
           OR EXISTS (
                SELECT 1 FROM public.daily_reports r
                WHERE r.character_id = c.id AND r.date >= p_week_start - 14 AND r.date < p_week_start
           ))
        UNION
        SELECT m.user_id FROM public.league_memberships m
        WHERE m.week_start = p_week_start AND m.final_rank IS NULL
          AND NOT public._is_test_account(m.user_id)
    ) x;

    IF cardinality(v_users) < c_group_max THEN
        FOREACH v_user IN ARRAY v_users LOOP
            PERFORM public._assign_league_member(v_user, p_week_start, cardinality(v_users));
        END LOOP;
        RETURN cardinality(v_users);
    END IF;

    -- a big week: regroup everybody of the week in one pass
    DELETE FROM public.league_memberships WHERE week_start = p_week_start AND final_rank IS NULL;
    DELETE FROM public.league_groups g
    WHERE g.week_start = p_week_start AND NOT g.is_shadow
      AND NOT EXISTS (SELECT 1 FROM public.league_memberships m WHERE m.group_id = g.id);
    PERFORM public._league_form_groups(p_week_start, v_users);
    RETURN cardinality(v_users);
END;
$$;

REVOKE ALL ON FUNCTION public._league_week_open(DATE) FROM PUBLIC, anon, authenticated;
