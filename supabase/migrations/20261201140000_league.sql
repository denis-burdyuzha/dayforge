-- Weekly league: groups, divisions, results, awards, reports. docs/ai-context/league.md.
--
-- Week: Mon 00:00 → Sun 24:00 Europe/Chisinau (_league_week_start). Points: _league_week_points over the user's dates
-- Mon–Sun (20261201130000). Results: Tuesday 06:00 Europe/Chisinau for the previous week.
--
-- 1. profiles.league_division 1–5 (Бронза … Мифический): no column UPDATE grant → the client only reads it.
-- 2. league_groups / league_reports — nothing for the client; league_memberships / league_awards — the owner reads.
-- 3. _assign_league_member(user, week, min_total): < 30 participants in the week → one common group (division 1);
--    from 30 → a group by (division, newcomer = account younger than 14 days), the least filled one with < 30
--    members, else a new one. Serialised per week with an advisory lock.
--    Lazy: a completed quest (trigger on quests.status — the moment _complete_quest_core marks it) and a new
--    daily_reports row (trigger) assign the user to the current week and to the week of that date if it is still
--    open; get_my_league assigns the caller.
-- 4. _league_week_open(week): every active user (a report in the 14 days before the week, or registered in the last
--    14 days) is assigned; min_total = their count, so a big week is matched from the first member.
-- 5. _league_week_finalize(week): per group (skipped if already ranked) final points, rank (points ↓, current streak ↓,
--    last report of the week ↑, user id), result: groups ≥ 10 → top-5 with points > 0 up, last 5 down (1…5);
--    result is 'promoted' / 'demoted' only when the division really changed, else 'stayed'. Places 1–3 with points
--    > 0 → league_awards. Idempotent.
-- 6. pg_cron (when available): two UTC entries per event (Chisinau UTC+2 winter / UTC+3 summer); the wrapper checks
--    the local weekday and hour, so the wrong entry of the season does nothing.
-- 7. RPC: get_my_league, get_my_league_result, mark_league_result_seen, get_my_awards, report_league_member;
--    get_friend_profile + awards (count).

-- ── 1. Division ─────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS league_division SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_league_division_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_league_division_check CHECK (league_division BETWEEN 1 AND 5);


-- ── 2. Tables ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.league_groups (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    week_start  DATE NOT NULL,
    division    SMALLINT NOT NULL,
    is_newcomer BOOLEAN NOT NULL DEFAULT false,
    is_shadow   BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT league_groups_division_check CHECK (division BETWEEN 1 AND 5)
);

CREATE INDEX IF NOT EXISTS league_groups_week_idx ON public.league_groups (week_start, division, is_newcomer);

CREATE TABLE IF NOT EXISTS public.league_memberships (
    group_id     UUID NOT NULL REFERENCES public.league_groups(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    week_start   DATE NOT NULL,
    joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    final_points INT,
    final_rank   INT,
    result       TEXT,
    result_seen  BOOLEAN NOT NULL DEFAULT false,
    -- the division before / after the results (filled by _league_week_finalize)
    old_division SMALLINT,
    new_division SMALLINT,

    PRIMARY KEY (user_id, week_start),
    CONSTRAINT league_memberships_result_check CHECK (result IN ('promoted', 'stayed', 'demoted'))
);

CREATE INDEX IF NOT EXISTS league_memberships_group_idx ON public.league_memberships (group_id);
CREATE INDEX IF NOT EXISTS league_memberships_week_idx ON public.league_memberships (week_start);

CREATE TABLE IF NOT EXISTS public.league_awards (
    user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    week_start DATE NOT NULL,
    place      SMALLINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (user_id, week_start),
    CONSTRAINT league_awards_place_check CHECK (place BETWEEN 1 AND 3)
);

CREATE TABLE IF NOT EXISTS public.league_reports (
    reporter_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reported_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    week_start       DATE NOT NULL,
    reason           TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (reporter_id, reported_user_id, week_start),
    CONSTRAINT league_reports_reason_check CHECK (char_length(reason) BETWEEN 1 AND 200)
);

CREATE INDEX IF NOT EXISTS league_reports_reporter_idx ON public.league_reports (reporter_id, created_at);

ALTER TABLE public.league_groups      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_awards      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_reports     ENABLE ROW LEVEL SECURITY;

CREATE POLICY "league_memberships: select own"
    ON public.league_memberships FOR SELECT TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY "league_awards: select own"
    ON public.league_awards FOR SELECT TO authenticated
    USING (user_id = auth.uid());

REVOKE ALL ON public.league_groups, public.league_memberships, public.league_awards, public.league_reports
    FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.league_memberships, public.league_awards TO authenticated;


-- ── 3. Time ─────────────────────────────────────────────────────────────────
-- The Monday (a date) of the league week containing the moment, in Europe/Chisinau
CREATE OR REPLACE FUNCTION public._league_week_start(p_at TIMESTAMPTZ DEFAULT now())
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT date_trunc('week', p_at AT TIME ZONE 'Europe/Chisinau')::DATE;
$$;

-- The end of the week (next Monday 00:00 Chisinau) and the results moment (Tuesday 06:00 Chisinau)
CREATE OR REPLACE FUNCTION public._league_week_ends_at(p_week_start DATE)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT (p_week_start + 7)::TIMESTAMP AT TIME ZONE 'Europe/Chisinau';
$$;

CREATE OR REPLACE FUNCTION public._league_finalize_at(p_week_start DATE)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT ((p_week_start + 8) + TIME '06:00') AT TIME ZONE 'Europe/Chisinau';
$$;

REVOKE ALL ON FUNCTION public._league_week_start(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._league_week_ends_at(DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._league_finalize_at(DATE) FROM PUBLIC, anon, authenticated;

-- A week is closed once any of its memberships has a rank
CREATE OR REPLACE FUNCTION public._league_week_finalized(p_week_start DATE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.league_memberships WHERE week_start = p_week_start AND final_rank IS NOT NULL
    );
$$;

REVOKE ALL ON FUNCTION public._league_week_finalized(DATE) FROM PUBLIC, anon, authenticated;


-- ── 4. Assignment ───────────────────────────────────────────────────────────
-- Returns the group id (the existing one when the user is already in the week). NULL — no character.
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
    v_created    TIMESTAMPTZ;
    v_newcomer   BOOLEAN;
BEGIN
    IF p_user_id IS NULL OR p_week_start IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT group_id INTO v_group
    FROM public.league_memberships WHERE user_id = p_user_id AND week_start = p_week_start;
    IF v_group IS NOT NULL THEN
        RETURN v_group;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.characters WHERE profile_id = p_user_id) THEN
        RETURN NULL;
    END IF;

    -- one assignment of a week at a time (the counts below must not race)
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    SELECT group_id INTO v_group
    FROM public.league_memberships WHERE user_id = p_user_id AND week_start = p_week_start;
    IF v_group IS NOT NULL THEN
        RETURN v_group;
    END IF;

    SELECT count(*) INTO v_count FROM public.league_memberships WHERE week_start = p_week_start;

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
        SELECT league_division, created_at INTO v_division, v_created
        FROM public.profiles WHERE id = p_user_id;
        v_division := COALESCE(v_division, 1);
        v_newcomer := v_created IS NOT NULL AND v_created > now() - INTERVAL '14 days';

        SELECT g.id INTO v_group
        FROM public.league_groups g
        LEFT JOIN public.league_memberships m ON m.group_id = g.id
        WHERE g.week_start = p_week_start AND g.division = v_division AND g.is_newcomer = v_newcomer
          AND NOT g.is_shadow
        GROUP BY g.id, g.created_at
        HAVING count(m.user_id) < c_group_max
        ORDER BY count(m.user_id), g.created_at, g.id
        LIMIT 1;

        IF v_group IS NULL THEN
            INSERT INTO public.league_groups (week_start, division, is_newcomer)
            VALUES (p_week_start, v_division, v_newcomer)
            RETURNING id INTO v_group;
        END IF;
    END IF;

    INSERT INTO public.league_memberships (group_id, user_id, week_start)
    VALUES (v_group, p_user_id, p_week_start);
    RETURN v_group;
END;
$$;

REVOKE ALL ON FUNCTION public._assign_league_member(UUID, DATE, INT) FROM PUBLIC, anon, authenticated;

-- Lazy assignment on activity: the current week, plus the week of the activity date while it is still open
CREATE OR REPLACE FUNCTION public._league_touch(p_user_id UUID, p_date DATE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_current DATE := public._league_week_start(now());
    v_week    DATE;
BEGIN
    PERFORM public._assign_league_member(p_user_id, v_current);
    IF p_date IS NULL THEN
        RETURN;
    END IF;
    v_week := date_trunc('week', p_date)::DATE;
    IF v_week <> v_current AND v_week >= v_current - 7 AND v_week < v_current
       AND NOT public._league_week_finalized(v_week) THEN
        PERFORM public._assign_league_member(p_user_id, v_week);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._league_touch(UUID, DATE) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._quest_completed_league()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user UUID;
    v_date DATE;
BEGIN
    SELECT c.profile_id, dp.date INTO v_user, v_date
    FROM public.daily_plans dp
    JOIN public.characters c ON c.id = dp.character_id
    WHERE dp.id = NEW.daily_plan_id;
    PERFORM public._league_touch(v_user, v_date);
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._quest_completed_league() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS quest_completed_league ON public.quests;
CREATE TRIGGER quest_completed_league
    AFTER UPDATE OF status ON public.quests
    FOR EACH ROW
    WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION public._quest_completed_league();

CREATE OR REPLACE FUNCTION public._daily_report_league()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user UUID;
BEGIN
    SELECT profile_id INTO v_user FROM public.characters WHERE id = NEW.character_id;
    PERFORM public._league_touch(v_user, NEW.date);
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._daily_report_league() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS daily_report_league ON public.daily_reports;
CREATE TRIGGER daily_report_league
    AFTER INSERT ON public.daily_reports
    FOR EACH ROW
    EXECUTE FUNCTION public._daily_report_league();


-- ── 5. Opening a week ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._league_week_open(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_users UUID[];
    v_user  UUID;
    v_start TIMESTAMPTZ := p_week_start::TIMESTAMP AT TIME ZONE 'Europe/Chisinau';
BEGIN
    SELECT COALESCE(array_agg(p.id ORDER BY p.created_at, p.id), '{}') INTO v_users
    FROM public.profiles p
    JOIN public.characters c ON c.profile_id = p.id
    WHERE p.created_at >= v_start - INTERVAL '14 days'
       OR EXISTS (
            SELECT 1 FROM public.daily_reports r
            WHERE r.character_id = c.id AND r.date >= p_week_start - 14 AND r.date < p_week_start
       );

    FOREACH v_user IN ARRAY v_users LOOP
        PERFORM public._assign_league_member(v_user, p_week_start, cardinality(v_users));
    END LOOP;
    RETURN cardinality(v_users);
END;
$$;

REVOKE ALL ON FUNCTION public._league_week_open(DATE) FROM PUBLIC, anon, authenticated;


-- ── 6. Standings and results ────────────────────────────────────────────────
-- The live standings of a group: points of the week, current streak, the last report of the week, rank
CREATE OR REPLACE FUNCTION public._league_group_standings(p_group_id UUID)
RETURNS TABLE (user_id UUID, character_id UUID, points INT, streak INT, last_report TIMESTAMPTZ, rank INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH base AS (
        SELECT m.user_id, c.id AS character_id, m.week_start,
               public._league_week_points(c.id, m.week_start) AS points,
               COALESCE((public._streak_info(c.id)->>'current')::INT, 0) AS streak,
               (SELECT max(r.created_at) FROM public.daily_reports r
                WHERE r.character_id = c.id AND r.date BETWEEN m.week_start AND m.week_start + 6) AS last_report
        FROM public.league_memberships m
        JOIN public.characters c ON c.profile_id = m.user_id
        WHERE m.group_id = p_group_id
    )
    SELECT b.user_id, b.character_id, b.points, b.streak, b.last_report,
           (row_number() OVER (ORDER BY b.points DESC, b.streak DESC, b.last_report ASC NULLS LAST, b.user_id))::INT
    FROM base b;
$$;

REVOKE ALL ON FUNCTION public._league_group_standings(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._league_week_finalize(p_week_start DATE)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_zone       CONSTANT INT := 5;
    c_zones_from CONSTANT INT := 10;
    v_group      UUID;
    v_size       INT;
    v_row        RECORD;
    v_old        SMALLINT;
    v_new        SMALLINT;
    v_groups     INT := 0;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('league_week:' || p_week_start::TEXT));

    FOR v_group IN
        SELECT g.id FROM public.league_groups g
        WHERE g.week_start = p_week_start
          AND NOT EXISTS (SELECT 1 FROM public.league_memberships m
                          WHERE m.group_id = g.id AND m.final_rank IS NOT NULL)
        ORDER BY g.created_at, g.id
    LOOP
        SELECT count(*) INTO v_size FROM public.league_memberships WHERE group_id = v_group;

        FOR v_row IN SELECT * FROM public._league_group_standings(v_group) LOOP
            SELECT league_division INTO v_old FROM public.profiles WHERE id = v_row.user_id;
            v_old := COALESCE(v_old, 1);
            v_new := v_old;
            IF v_size >= c_zones_from THEN
                IF v_row.rank <= c_zone AND v_row.points > 0 THEN
                    v_new := LEAST(5, v_old + 1);
                ELSIF v_row.rank > v_size - c_zone THEN
                    v_new := GREATEST(1, v_old - 1);
                END IF;
            END IF;

            UPDATE public.league_memberships
            SET final_points = v_row.points,
                final_rank   = v_row.rank,
                result       = CASE WHEN v_new > v_old THEN 'promoted'
                                    WHEN v_new < v_old THEN 'demoted'
                                    ELSE 'stayed' END,
                old_division = v_old,
                new_division = v_new
            WHERE group_id = v_group AND user_id = v_row.user_id;

            IF v_new <> v_old THEN
                UPDATE public.profiles SET league_division = v_new WHERE id = v_row.user_id;
            END IF;

            IF v_row.rank <= 3 AND v_row.points > 0 THEN
                INSERT INTO public.league_awards (user_id, week_start, place)
                VALUES (v_row.user_id, p_week_start, v_row.rank)
                ON CONFLICT (user_id, week_start) DO NOTHING;
            END IF;
        END LOOP;

        -- members without a character (deleted) get no rank: close them as 'stayed'
        UPDATE public.league_memberships
        SET final_points = 0, final_rank = v_size, result = 'stayed'
        WHERE group_id = v_group AND final_rank IS NULL;

        v_groups := v_groups + 1;
    END LOOP;
    RETURN v_groups;
END;
$$;

REVOKE ALL ON FUNCTION public._league_week_finalize(DATE) FROM PUBLIC, anon, authenticated;


-- ── 7. Cron wrappers (run by pg_cron as the owner) ──────────────────────────
-- Monday 00:xx Chisinau → open the new week
CREATE OR REPLACE FUNCTION public._league_cron_open(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_local TIMESTAMP := p_now AT TIME ZONE 'Europe/Chisinau';
BEGIN
    IF extract(isodow FROM v_local) <> 1 OR extract(hour FROM v_local) <> 0 THEN
        RETURN -1;
    END IF;
    RETURN public._league_week_open(public._league_week_start(p_now));
END;
$$;

-- Tuesday 06:xx Chisinau → results of every week that ended and is not closed yet (catch-up after a missed run)
CREATE OR REPLACE FUNCTION public._league_cron_finalize(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_local TIMESTAMP := p_now AT TIME ZONE 'Europe/Chisinau';
    v_week  DATE;
    v_done  INT := 0;
BEGIN
    IF extract(isodow FROM v_local) <> 2 OR extract(hour FROM v_local) <> 6 THEN
        RETURN -1;
    END IF;
    FOR v_week IN
        SELECT DISTINCT m.week_start FROM public.league_memberships m
        WHERE m.week_start <= public._league_week_start(p_now) - 7 AND m.final_rank IS NULL
        ORDER BY m.week_start
    LOOP
        v_done := v_done + public._league_week_finalize(v_week);
    END LOOP;
    RETURN v_done;
END;
$$;

REVOKE ALL ON FUNCTION public._league_cron_open(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._league_cron_finalize(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

DO $cron$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
        CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
        -- Chisinau: winter UTC+2, summer UTC+3. Mon 00:05 local = Sun 22:05 / 21:05 UTC; Tue 06:00 = 04:00 / 03:00 UTC
        EXECUTE $q$SELECT cron.schedule('league-open-winter', '5 22 * * 0', 'SELECT public._league_cron_open()')$q$;
        EXECUTE $q$SELECT cron.schedule('league-open-summer', '5 21 * * 0', 'SELECT public._league_cron_open()')$q$;
        EXECUTE $q$SELECT cron.schedule('league-finalize-winter', '0 4 * * 2', 'SELECT public._league_cron_finalize()')$q$;
        EXECUTE $q$SELECT cron.schedule('league-finalize-summer', '0 3 * * 2', 'SELECT public._league_cron_finalize()')$q$;
    END IF;
END;
$cron$;


-- ── 8. RPC ──────────────────────────────────────────────────────────────────
-- The caller's league of the current week (assigns lazily). Other members: only the listed fields.
CREATE OR REPLACE FUNCTION public.get_my_league()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me       UUID := auth.uid();
    v_char     UUID;
    v_week     DATE := public._league_week_start(now());
    v_group    UUID;
    v_size     INT;
    v_division SMALLINT;
    v_members  JSONB;
    v_mine     RECORD;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT id INTO v_char FROM public.characters WHERE profile_id = v_me;
    IF v_char IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;

    v_group := public._assign_league_member(v_me, v_week);
    SELECT count(*) INTO v_size FROM public.league_memberships WHERE group_id = v_group;
    SELECT league_division INTO v_division FROM public.profiles WHERE id = v_me;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'user_id',    s.user_id,
               'name',       c.name,
               'class',      c.class,
               'level',      c.level,
               'tier',       public._snapshot_tier(c.level),
               'aspect',     public._snapshot_aspect(a.attrs),
               'attributes', COALESCE(a.attrs, '{}'::jsonb),
               'points',     s.points,
               'rank',       s.rank,
               'streak',     s.streak,
               'is_me',      s.user_id = v_me,
               'is_friend',  s.user_id <> v_me AND public._are_friends(v_me, s.user_id))
             ORDER BY s.rank), '[]'::jsonb)
    INTO v_members
    FROM public._league_group_standings(v_group) s
    JOIN public.characters c ON c.id = s.character_id
    LEFT JOIN LATERAL (
        SELECT jsonb_object_agg(ad.code, COALESCE(ca.value, 0)) AS attrs
        FROM public.attribute_definitions ad
        LEFT JOIN public.character_attributes ca ON ca.attribute_id = ad.id AND ca.character_id = c.id
    ) a ON true;

    SELECT (e->>'rank')::INT AS rank, (e->>'points')::INT AS points INTO v_mine
    FROM jsonb_array_elements(v_members) e
    WHERE (e->>'is_me')::BOOLEAN;

    RETURN jsonb_build_object(
        'week_start',   v_week,
        'ends_at',      public._league_week_ends_at(v_week),
        'finalize_at',  public._league_finalize_at(v_week),
        'division',     COALESCE(v_division, 1),
        'group_size',   v_size,
        'zones_active', v_size >= 10,
        'me',           jsonb_build_object(
                            'rank',   v_mine.rank,
                            'points', COALESCE(v_mine.points, 0),
                            'today',  public._league_day_points(v_char, public._user_today(v_me))),
        'members',      v_members
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_league() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_league() TO authenticated;

-- The latest closed week the caller hasn't seen yet (or null)
CREATE OR REPLACE FUNCTION public.get_my_league_result()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me  UUID := auth.uid();
    v_row RECORD;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    SELECT m.week_start, m.final_rank, m.final_points, m.result, m.old_division, m.new_division,
           (SELECT count(*) FROM public.league_memberships m2 WHERE m2.group_id = m.group_id) AS group_size,
           (SELECT a.place FROM public.league_awards a WHERE a.user_id = v_me AND a.week_start = m.week_start)
               AS award_place
    INTO v_row
    FROM public.league_memberships m
    WHERE m.user_id = v_me AND m.final_rank IS NOT NULL AND NOT m.result_seen
    ORDER BY m.week_start DESC
    LIMIT 1;
    IF v_row.week_start IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
        'week_start',   v_row.week_start,
        'rank',         v_row.final_rank,
        'points',       v_row.final_points,
        'group_size',   v_row.group_size,
        'result',       v_row.result,
        'old_division', v_row.old_division,
        'new_division', v_row.new_division,
        'award_place',  v_row.award_place
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_league_result() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_league_result() TO authenticated;

-- Marks this and every earlier closed week as seen
CREATE OR REPLACE FUNCTION public.mark_league_result_seen(p_week_start DATE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    UPDATE public.league_memberships
    SET result_seen = true
    WHERE user_id = auth.uid() AND week_start <= p_week_start AND final_rank IS NOT NULL AND NOT result_seen;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_league_result_seen(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_league_result_seen(DATE) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_awards()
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
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object('week_start', a.week_start, 'place', a.place)
                         ORDER BY a.week_start DESC)
        FROM public.league_awards a
        WHERE a.user_id = auth.uid()
    ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_awards() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_awards() TO authenticated;

-- A report on a member of the caller's group of the current week
CREATE OR REPLACE FUNCTION public.report_league_member(p_user_id UUID, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_per_day CONSTANT INT := 5;
    v_me      UUID := auth.uid();
    v_week    DATE := public._league_week_start(now());
    v_reason  TEXT := btrim(COALESCE(p_reason, ''));
    v_group   UUID;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    IF v_reason = '' OR char_length(v_reason) > 200 THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_REASON';
    END IF;

    SELECT group_id INTO v_group FROM public.league_memberships WHERE user_id = v_me AND week_start = v_week;
    IF p_user_id IS NULL OR p_user_id = v_me OR v_group IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.league_memberships WHERE user_id = p_user_id AND group_id = v_group
    ) THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_IN_GROUP';
    END IF;

    IF EXISTS (SELECT 1 FROM public.league_reports
               WHERE reporter_id = v_me AND reported_user_id = p_user_id AND week_start = v_week) THEN
        RAISE EXCEPTION USING MESSAGE = 'ALREADY_REPORTED';
    END IF;

    IF (SELECT count(*) FROM public.league_reports
        WHERE reporter_id = v_me AND created_at > now() - INTERVAL '1 day') >= c_per_day THEN
        RAISE EXCEPTION USING MESSAGE = 'RATE_LIMIT';
    END IF;

    INSERT INTO public.league_reports (reporter_id, reported_user_id, week_start, reason)
    VALUES (v_me, p_user_id, v_week, v_reason);
    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.report_league_member(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_league_member(UUID, TEXT) TO authenticated;


-- ── 9. Friend profile + awards (last: 20261129170000) ───────────────────────
CREATE OR REPLACE FUNCTION public.get_friend_profile(p_friend_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me        UUID := auth.uid();
    v_card      JSONB;
    v_char_id   UUID;
    v_streak    JSONB;
    v_share     BOOLEAN;
    v_today     DATE;
    v_days      JSONB := '[]'::jsonb;
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    IF p_friend_user_id IS NULL OR NOT public._are_friends(v_me, p_friend_user_id) THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS';
    END IF;

    v_card := public._friend_card(p_friend_user_id);
    IF v_card IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS';
    END IF;

    SELECT id INTO v_char_id FROM public.characters WHERE profile_id = p_friend_user_id;
    SELECT share_daily_summary INTO v_share FROM public.profiles WHERE id = p_friend_user_id;
    v_streak := public._streak_info(v_char_id);
    v_today := (v_streak->>'today')::DATE;

    IF COALESCE(v_share, true) THEN
        FOR i IN 0..6 LOOP
            v_days := v_days || jsonb_build_array(public._day_summary(v_char_id, v_today - i));
        END LOOP;
    END IF;

    RETURN v_card || jsonb_build_object(
        'longest', COALESCE((v_streak->>'longest')::INT, 0),
        'week',    COALESCE(v_streak->'week', '[]'::jsonb),
        'days',    CASE WHEN COALESCE(v_share, true) THEN v_days ELSE NULL END,
        'awards',  (SELECT count(*) FROM public.league_awards WHERE user_id = p_friend_user_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_friend_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_friend_profile(UUID) TO authenticated;
