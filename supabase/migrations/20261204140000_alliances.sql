-- Co-op alliances: 2–5 friends gather hours of a skill or of an attribute toward a common goal in 7 days.
-- docs/ai-context/challenges.md.
--
-- 1. alliances: creator, title (2–60, the ban list), metric skill_hours | attribute_hours, skill_name (the key, as in
--    challenges) + skill_label, attribute_code, target_hours 5–300, dates, status forming | active | succeeded |
--    failed | cancelled, total. alliance_members: status invited | joined | declined, joined_at, contribution,
--    result_seen. RLS: an alliance is read by its members (any status); a member row — only one's own; the other
--    members only through get_my_alliances (the _challenge_card fields and the numbers by day).
-- 2. A member's value of a date (own dates): skill_hours — as in a challenge; attribute_hours — hours of completed
--    quests of the date whose skill has the attribute as primary or secondary; ≤ 6 a day.
-- 3. RPCs: create_alliance (1–4 friends; the creator joined at once), join_alliance (2 joined → active from the
--    creator's tomorrow for 7 days; the invitations not answered by then lapse), decline_alliance, leave_alliance
--    (before the start; the creator leaving cancels it), get_my_alliances, mark_alliance_result_seen. Limit: 2
--    forming / active alliances a user has joined (ALLIANCE_LIMIT).
-- 4. _alliances_finalize_due(): forming older than 72 h → cancelled; active whose end + 2 has come for every joined
--    member → contributions, total ≥ target → succeeded + a seal (challenge_seals kind alliance) for every joined
--    member, else failed. Idempotent; called by get_my_alliances and the daily cron of challenges.

-- ── 1. Tables ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.alliances (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    metric         TEXT NOT NULL,
    skill_name     TEXT NULL,
    skill_label    TEXT NULL,
    attribute_code TEXT NULL,
    target_hours   NUMERIC NOT NULL,
    start_date     DATE NULL,
    end_date       DATE NULL,
    status         TEXT NOT NULL DEFAULT 'forming',
    total          NUMERIC NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT public._now(),
    started_at     TIMESTAMPTZ NULL,
    finished_at    TIMESTAMPTZ NULL,

    CONSTRAINT alliances_title_check CHECK (char_length(title) BETWEEN 2 AND 60),
    CONSTRAINT alliances_metric_check CHECK (metric IN ('skill_hours', 'attribute_hours')),
    CONSTRAINT alliances_skill_check CHECK (metric <> 'skill_hours' OR skill_name IS NOT NULL),
    CONSTRAINT alliances_attribute_check CHECK (metric <> 'attribute_hours' OR attribute_code IS NOT NULL),
    CONSTRAINT alliances_target_check CHECK (target_hours BETWEEN 5 AND 300),
    CONSTRAINT alliances_status_check
        CHECK (status IN ('forming', 'active', 'succeeded', 'failed', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS alliances_status_idx ON public.alliances (status);

CREATE TABLE IF NOT EXISTS public.alliance_members (
    alliance_id  UUID NOT NULL REFERENCES public.alliances(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    status       TEXT NOT NULL DEFAULT 'invited',
    joined_at    TIMESTAMPTZ NULL,
    contribution NUMERIC NULL,
    result_seen  BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY (alliance_id, user_id),
    CONSTRAINT alliance_members_status_check CHECK (status IN ('invited', 'joined', 'declined'))
);

CREATE INDEX IF NOT EXISTS alliance_members_user_idx ON public.alliance_members (user_id, status);

ALTER TABLE public.alliances        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alliance_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY "alliance_members: select own"
    ON public.alliance_members FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- the subquery sees only my own member rows (the policy above) — no recursion
CREATE POLICY "alliances: select as a member"
    ON public.alliances FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.alliance_members m WHERE m.alliance_id = alliances.id AND m.user_id = auth.uid()));

REVOKE ALL ON public.alliances, public.alliance_members FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.alliances, public.alliance_members TO authenticated;

-- seals of alliances
ALTER TABLE public.challenge_seals
    ADD COLUMN IF NOT EXISTS alliance_id UUID NULL REFERENCES public.alliances(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS challenge_seals_alliance_key
    ON public.challenge_seals (user_id, alliance_id) WHERE alliance_id IS NOT NULL;


-- ── 2. Values ───────────────────────────────────────────────────────────────
-- Hours of completed quests of the date whose skill has the attribute (primary or secondary), ≤ 6. Internal.
CREATE OR REPLACE FUNCTION public._attribute_hours_on(p_character_id UUID, p_date DATE, p_code TEXT)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT LEAST(6, COALESCE(sum(COALESCE(q.hours, q.duration_minutes / 60.0)), 0))::NUMERIC
    FROM public.quests q
    JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
    JOIN public.character_skills cs ON cs.id = q.skill_id
    JOIN public.attribute_definitions ad ON ad.code = p_code
    WHERE dp.character_id = p_character_id
      AND dp.date = p_date
      AND q.status = 'completed'
      AND (cs.primary_attribute_id = ad.id OR cs.secondary_attribute_id = ad.id)
$$;

REVOKE ALL ON FUNCTION public._attribute_hours_on(UUID, DATE, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._alliance_day_value(p_alliance UUID, p_user_id UUID, p_date DATE)
RETURNS NUMERIC
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_a    RECORD;
    v_char UUID;
BEGIN
    SELECT metric, skill_name, attribute_code INTO v_a FROM public.alliances WHERE id = p_alliance;
    SELECT id INTO v_char FROM public.characters WHERE profile_id = p_user_id;
    IF v_a.metric IS NULL OR v_char IS NULL OR p_date IS NULL THEN
        RETURN 0;
    END IF;
    IF v_a.metric = 'skill_hours' THEN
        RETURN round(public._skill_hours_on(v_char, p_date, v_a.skill_name), 2);
    END IF;
    RETURN round(public._attribute_hours_on(v_char, p_date, v_a.attribute_code), 2);
END;
$$;

REVOKE ALL ON FUNCTION public._alliance_day_value(UUID, UUID, DATE) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._alliance_member_total(p_alliance UUID, p_user_id UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(sum(public._alliance_day_value(a.id, p_user_id, d::DATE)), 0)
    FROM public.alliances a
    CROSS JOIN LATERAL generate_series(a.start_date, a.end_date, INTERVAL '1 day') d
    WHERE a.id = p_alliance AND a.start_date IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public._alliance_member_total(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- What a member sees of one alliance
CREATE OR REPLACE FUNCTION public._alliance_view(p_id UUID, p_me UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_a        public.alliances%ROWTYPE;
    v_my       public.alliance_members%ROWTYPE;
    v_m        RECORD;
    v_members  JSONB := '[]'::jsonb;
    v_days     JSONB;
    v_today    DATE;
    v_value    NUMERIC;
    v_sum      NUMERIC;
    v_total    NUMERIC := 0;
    v_d        DATE;
BEGIN
    SELECT * INTO v_a FROM public.alliances WHERE id = p_id;
    SELECT * INTO v_my FROM public.alliance_members WHERE alliance_id = p_id AND user_id = p_me;
    IF v_a.id IS NULL OR v_my.user_id IS NULL THEN
        RETURN NULL;
    END IF;

    FOR v_m IN
        SELECT m.user_id, m.status, m.contribution
        FROM public.alliance_members m
        WHERE m.alliance_id = p_id AND m.status <> 'declined'
        ORDER BY (m.user_id = v_a.creator_id) DESC, m.joined_at NULLS LAST, m.user_id
    LOOP
        v_days := '[]'::jsonb;
        v_sum := 0;
        IF v_a.start_date IS NOT NULL AND v_m.status = 'joined' THEN
            v_today := public._user_today(v_m.user_id);
            v_d := v_a.start_date;
            WHILE v_d <= v_a.end_date LOOP
                v_value := CASE WHEN v_a.status IN ('succeeded', 'failed') OR v_d <= v_today
                                THEN public._alliance_day_value(p_id, v_m.user_id, v_d) END;
                v_sum := v_sum + COALESCE(v_value, 0);
                v_days := v_days || jsonb_build_array(jsonb_build_object('date', v_d, 'value', v_value));
                v_d := v_d + 1;
            END LOOP;
            IF v_m.contribution IS NOT NULL THEN
                v_sum := v_m.contribution;
            END IF;
        END IF;
        v_total := v_total + v_sum;
        v_members := v_members || jsonb_build_array(
            COALESCE(public._challenge_card(v_m.user_id), jsonb_build_object('user_id', v_m.user_id))
            || jsonb_build_object(
                'status',       v_m.status,
                'is_me',        v_m.user_id = p_me,
                'is_creator',   v_m.user_id = v_a.creator_id,
                'contribution', v_sum,
                'days',         v_days));
    END LOOP;

    RETURN jsonb_build_object(
        'id',             v_a.id,
        'title',          v_a.title,
        'metric',         v_a.metric,
        'skill',          v_a.skill_label,
        'attribute_code', v_a.attribute_code,
        'target_hours',   v_a.target_hours,
        'status',         v_a.status,
        'start_date',     v_a.start_date,
        'end_date',       v_a.end_date,
        'created_at',     v_a.created_at,
        'expires_at',     CASE WHEN v_a.status = 'forming' THEN v_a.created_at + INTERVAL '72 hours' END,
        'my_status',      v_my.status,
        'is_creator',     v_a.creator_id = p_me,
        'total',          COALESCE(v_a.total, v_total),
        'result_seen',    v_my.result_seen,
        'members',        v_members
    );
END;
$$;

REVOKE ALL ON FUNCTION public._alliance_view(UUID, UUID) FROM PUBLIC, anon, authenticated;


-- ── 4. Finalization ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._alliances_finalize_due()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_a     public.alliances%ROWTYPE;
    v_m     RECORD;
    v_c     NUMERIC;
    v_total NUMERIC;
    v_done  INT := 0;
BEGIN
    WITH stale AS (
        UPDATE public.alliances SET status = 'cancelled', finished_at = public._now()
        WHERE status = 'forming' AND created_at < public._now() - INTERVAL '72 hours'
        RETURNING id
    )
    UPDATE public.alliance_members m SET status = 'declined'
    FROM stale WHERE m.alliance_id = stale.id AND m.status = 'invited';

    FOR v_a IN
        SELECT a.* FROM public.alliances a
        WHERE a.status = 'active' AND a.end_date IS NOT NULL
          AND a.end_date + 2 <= (SELECT min(public._user_today(m.user_id)) FROM public.alliance_members m
                                 WHERE m.alliance_id = a.id AND m.status = 'joined')
        FOR UPDATE SKIP LOCKED
    LOOP
        v_total := 0;
        FOR v_m IN SELECT user_id FROM public.alliance_members WHERE alliance_id = v_a.id AND status = 'joined' LOOP
            v_c := public._alliance_member_total(v_a.id, v_m.user_id);
            UPDATE public.alliance_members SET contribution = v_c
            WHERE alliance_id = v_a.id AND user_id = v_m.user_id;
            v_total := v_total + v_c;
        END LOOP;

        UPDATE public.alliances
        SET status = CASE WHEN v_total >= target_hours THEN 'succeeded' ELSE 'failed' END,
            total = v_total, finished_at = public._now()
        WHERE id = v_a.id AND status = 'active';

        IF v_total >= v_a.target_hours THEN
            INSERT INTO public.challenge_seals (user_id, alliance_id, kind)
            SELECT m.user_id, v_a.id, 'alliance'
            FROM public.alliance_members m WHERE m.alliance_id = v_a.id AND m.status = 'joined'
            ON CONFLICT DO NOTHING;
        END IF;
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$$;

REVOKE ALL ON FUNCTION public._alliances_finalize_due() FROM PUBLIC, anon, authenticated;

-- _challenges_cron (last: 20261204130000): + alliances
CREATE OR REPLACE FUNCTION public._challenges_cron(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_local TIMESTAMP := p_now AT TIME ZONE 'Europe/Chisinau';
BEGIN
    IF public._sim_virtual_time_active() THEN
        RETURN -2;
    END IF;
    IF extract(hour FROM v_local) <> 5 THEN
        RETURN -1;
    END IF;
    RETURN public._challenges_finalize_due() + public._alliances_finalize_due();
END;
$$;

REVOKE ALL ON FUNCTION public._challenges_cron(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;


-- ── 3. RPCs ─────────────────────────────────────────────────────────────────
-- forming + active alliances the user has joined
CREATE OR REPLACE FUNCTION public._alliance_open_count(p_user_id UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT count(*)::INT
    FROM public.alliance_members m JOIN public.alliances a ON a.id = m.alliance_id
    WHERE m.user_id = p_user_id AND m.status = 'joined' AND a.status IN ('forming', 'active')
$$;

REVOKE ALL ON FUNCTION public._alliance_open_count(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_alliance(
    p_title          TEXT,
    p_metric         TEXT,
    p_skill_name     TEXT,
    p_attribute_code TEXT,
    p_target_hours   NUMERIC,
    p_friend_ids     UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_open_max CONSTANT INT := 2;
    v_me      UUID := public._challenge_require_player();
    v_title   TEXT;
    v_label   TEXT;
    v_key     TEXT;
    v_code    TEXT;
    v_friends UUID[];
    v_friend  UUID;
    v_id      UUID;
BEGIN
    v_title := public._check_display_text(
        regexp_replace(btrim(COALESCE(p_title, '')), '\s+', ' ', 'g'), 2, 60,
        '^[[:alpha:][:digit:] .,:!?+#«»"()''-]+$', 'INVALID_TITLE');

    IF p_metric = 'skill_hours' THEN
        v_label := public._check_skill_name(p_skill_name);
        v_key := public._skill_key(v_label);
    ELSIF p_metric = 'attribute_hours' THEN
        SELECT code INTO v_code FROM public.attribute_definitions WHERE code = p_attribute_code;
        IF v_code IS NULL THEN
            RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
        END IF;
    ELSE
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;
    IF p_target_hours IS NULL OR p_target_hours < 5 OR p_target_hours > 300 THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;

    SELECT COALESCE(array_agg(DISTINCT f), '{}') INTO v_friends
    FROM unnest(COALESCE(p_friend_ids, '{}')) f WHERE f IS NOT NULL;
    IF v_me = ANY (v_friends) OR cardinality(v_friends) < 1 OR cardinality(v_friends) > 4 THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;
    FOREACH v_friend IN ARRAY v_friends LOOP
        IF NOT public._are_friends(v_me, v_friend) THEN
            RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS';
        END IF;
    END LOOP;

    PERFORM pg_advisory_xact_lock(hashtext('alliances:' || v_me::TEXT));
    IF public._alliance_open_count(v_me) >= c_open_max THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_LIMIT';
    END IF;

    INSERT INTO public.alliances (creator_id, title, metric, skill_name, skill_label, attribute_code, target_hours)
    VALUES (v_me, v_title, p_metric, v_key, v_label, v_code, round(p_target_hours, 1))
    RETURNING id INTO v_id;

    INSERT INTO public.alliance_members (alliance_id, user_id, status, joined_at)
    VALUES (v_id, v_me, 'joined', public._now());
    INSERT INTO public.alliance_members (alliance_id, user_id, status)
    SELECT v_id, f, 'invited' FROM unnest(v_friends) f;

    RETURN jsonb_build_object('id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_alliance(TEXT, TEXT, TEXT, TEXT, NUMERIC, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_alliance(TEXT, TEXT, TEXT, TEXT, NUMERIC, UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_alliance(p_alliance_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_open_max CONSTANT INT := 2;
    v_me     UUID := public._challenge_require_player();
    v_a      public.alliances%ROWTYPE;
    v_status TEXT;
    v_start  DATE;
BEGIN
    SELECT * INTO v_a FROM public.alliances WHERE id = p_alliance_id FOR UPDATE;
    SELECT status INTO v_status FROM public.alliance_members WHERE alliance_id = p_alliance_id AND user_id = v_me;
    IF v_a.id IS NULL OR v_status IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_NOT_FOUND';
    END IF;
    IF v_status = 'joined' THEN
        RETURN public._alliance_view(v_a.id, v_me);
    END IF;
    IF v_status <> 'invited' OR v_a.status <> 'forming'
       OR v_a.created_at < public._now() - INTERVAL '72 hours' THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_NOT_FORMING';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('alliances:' || v_me::TEXT));
    IF public._alliance_open_count(v_me) >= c_open_max THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_LIMIT';
    END IF;

    UPDATE public.alliance_members SET status = 'joined', joined_at = public._now()
    WHERE alliance_id = v_a.id AND user_id = v_me;

    -- two joined (with the creator) → the alliance starts tomorrow (the creator's date); the rest lapse
    IF (SELECT count(*) FROM public.alliance_members WHERE alliance_id = v_a.id AND status = 'joined') >= 2 THEN
        v_start := public._user_today(v_a.creator_id) + 1;
        UPDATE public.alliances
        SET status = 'active', start_date = v_start, end_date = v_start + 6, started_at = public._now()
        WHERE id = v_a.id;
        UPDATE public.alliance_members SET status = 'declined'
        WHERE alliance_id = v_a.id AND status = 'invited';
    END IF;

    RETURN public._alliance_view(v_a.id, v_me);
END;
$$;

REVOKE ALL ON FUNCTION public.join_alliance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_alliance(UUID) TO authenticated;

-- An alliance nobody can join any more (no invitation left, only the creator) is cancelled
CREATE OR REPLACE FUNCTION public._alliance_cancel_if_empty(p_alliance_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    UPDATE public.alliances a SET status = 'cancelled', finished_at = public._now()
    WHERE a.id = p_alliance_id AND a.status = 'forming'
      AND NOT EXISTS (SELECT 1 FROM public.alliance_members m WHERE m.alliance_id = a.id AND m.status = 'invited')
      AND (SELECT count(*) FROM public.alliance_members m WHERE m.alliance_id = a.id AND m.status = 'joined') < 2;
$$;

REVOKE ALL ON FUNCTION public._alliance_cancel_if_empty(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.decline_alliance(p_alliance_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me UUID := public._challenge_require_player();
BEGIN
    PERFORM 1 FROM public.alliances WHERE id = p_alliance_id FOR UPDATE;
    UPDATE public.alliance_members SET status = 'declined'
    WHERE alliance_id = p_alliance_id AND user_id = v_me AND status = 'invited';
    IF NOT FOUND THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_NOT_FOUND';
    END IF;
    PERFORM public._alliance_cancel_if_empty(p_alliance_id);
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.decline_alliance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_alliance(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.leave_alliance(p_alliance_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me     UUID := public._challenge_require_player();
    v_a      public.alliances%ROWTYPE;
    v_status TEXT;
BEGIN
    SELECT * INTO v_a FROM public.alliances WHERE id = p_alliance_id FOR UPDATE;
    SELECT status INTO v_status FROM public.alliance_members WHERE alliance_id = p_alliance_id AND user_id = v_me;
    IF v_a.id IS NULL OR v_status IS DISTINCT FROM 'joined' THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_NOT_FOUND';
    END IF;
    IF v_a.status <> 'forming' THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_STARTED';
    END IF;
    IF v_a.creator_id = v_me THEN
        UPDATE public.alliances SET status = 'cancelled', finished_at = public._now() WHERE id = v_a.id;
        UPDATE public.alliance_members SET status = 'declined' WHERE alliance_id = v_a.id AND status = 'invited';
    ELSE
        UPDATE public.alliance_members SET status = 'declined' WHERE alliance_id = v_a.id AND user_id = v_me;
        PERFORM public._alliance_cancel_if_empty(v_a.id);
    END IF;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_alliance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_alliance(UUID) TO authenticated;

-- My alliances: invitations, forming and active ones, then the last 10 finished (succeeded / failed)
CREATE OR REPLACE FUNCTION public.get_my_alliances()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me UUID := public._challenge_require_player();
BEGIN
    PERFORM public._alliances_finalize_due();
    RETURN COALESCE((
        SELECT jsonb_agg(public._alliance_view(x.id, v_me) ORDER BY x.grp, x.at DESC, x.id)
        FROM (
            SELECT a.id, 0 AS grp, a.created_at AS at
            FROM public.alliances a
            JOIN public.alliance_members m ON m.alliance_id = a.id AND m.user_id = v_me
            WHERE a.status IN ('forming', 'active') AND m.status <> 'declined'
            UNION ALL
            SELECT * FROM (
                SELECT a.id, 1 AS grp, COALESCE(a.finished_at, a.created_at) AS at
                FROM public.alliances a
                JOIN public.alliance_members m ON m.alliance_id = a.id AND m.user_id = v_me
                WHERE a.status IN ('succeeded', 'failed') AND m.status = 'joined'
                ORDER BY COALESCE(a.finished_at, a.created_at) DESC, a.id
                LIMIT 10
            ) closed
        ) x
    ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_alliances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_alliances() TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_alliance_result_seen(p_alliance_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me UUID := auth.uid();
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    UPDATE public.alliance_members SET result_seen = true
    WHERE alliance_id = p_alliance_id AND user_id = v_me;
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_alliance_result_seen(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_alliance_result_seen(UUID) TO authenticated;
