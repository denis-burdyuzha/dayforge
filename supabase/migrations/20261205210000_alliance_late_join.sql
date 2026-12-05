-- Alliances: a late join (docs/ai-context/challenges.md).
-- An invited friend may join in the first 2 days after the start (their own «today» ≤ start_date + 1), the
-- contribution counts from the day they joined. The start no longer lapses the open invitations: they lapse lazily
-- (_alliances_finalize_due) once the 2 days are over.
-- 1. alliance_members.joined_on — the member's day (_user_today) of joining; null for the ones who joined before the
--    start (the creator, older rows) → every day counts.
-- 2. _alliance_join_days_left(alliance, user) → days left to join (2 on the start day or before, 1 the day after),
--    0 when closed. join_alliance accepts forming (≤ 72 h) or active with days left.
-- 3. _alliance_member_total / _alliance_view: the days before joined_on are not counted (value null);
--    the view gives join_days_left per invited member and for me.

ALTER TABLE public.alliance_members ADD COLUMN IF NOT EXISTS joined_on DATE NULL;

-- ── 2. Days left to join ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._alliance_join_days_left(p_alliance UUID, p_user_id UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN a.status = 'active' AND a.start_date IS NOT NULL
            THEN GREATEST(0, LEAST(2, a.start_date + 2 - public._user_today(p_user_id)))
        ELSE 0
    END
    FROM public.alliances a WHERE a.id = p_alliance
$$;

REVOKE ALL ON FUNCTION public._alliance_join_days_left(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- join_alliance (last: 20261204140000): + an active alliance in its first 2 days; joined_on; the start keeps the
-- open invitations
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
    v_today  DATE := public._user_today(v_me);
BEGIN
    SELECT * INTO v_a FROM public.alliances WHERE id = p_alliance_id FOR UPDATE;
    SELECT status INTO v_status FROM public.alliance_members WHERE alliance_id = p_alliance_id AND user_id = v_me;
    IF v_a.id IS NULL OR v_status IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_NOT_FOUND';
    END IF;
    IF v_status = 'joined' THEN
        RETURN public._alliance_view(v_a.id, v_me);
    END IF;
    IF v_status <> 'invited'
       OR NOT (
           (v_a.status = 'forming' AND v_a.created_at >= public._now() - INTERVAL '72 hours')
           OR public._alliance_join_days_left(v_a.id, v_me) > 0
       ) THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_NOT_FORMING';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('alliances:' || v_me::TEXT));
    IF public._alliance_open_count(v_me) >= c_open_max THEN
        RAISE EXCEPTION USING MESSAGE = 'ALLIANCE_LIMIT';
    END IF;

    UPDATE public.alliance_members
    SET status = 'joined', joined_at = public._now(), joined_on = v_today
    WHERE alliance_id = v_a.id AND user_id = v_me;

    -- two joined (with the creator) → the alliance starts tomorrow (the creator's date); the others may still join
    -- in its first 2 days
    IF v_a.status = 'forming'
       AND (SELECT count(*) FROM public.alliance_members WHERE alliance_id = v_a.id AND status = 'joined') >= 2 THEN
        v_start := public._user_today(v_a.creator_id) + 1;
        UPDATE public.alliances
        SET status = 'active', start_date = v_start, end_date = v_start + 6, started_at = public._now()
        WHERE id = v_a.id;
    END IF;

    RETURN public._alliance_view(v_a.id, v_me);
END;
$$;

REVOKE ALL ON FUNCTION public.join_alliance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_alliance(UUID) TO authenticated;


-- ── 3. Values from the join day ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._alliance_member_total(p_alliance UUID, p_user_id UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(sum(public._alliance_day_value(a.id, p_user_id, d::DATE)), 0)
    FROM public.alliances a
    JOIN public.alliance_members m ON m.alliance_id = a.id AND m.user_id = p_user_id
    CROSS JOIN LATERAL generate_series(GREATEST(a.start_date, COALESCE(m.joined_on, a.start_date)), a.end_date,
                                       INTERVAL '1 day') d
    WHERE a.id = p_alliance AND a.start_date IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public._alliance_member_total(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- _alliance_view (last: 20261204140000): days before joined_on → null; join_days_left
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
    v_from     DATE;
BEGIN
    SELECT * INTO v_a FROM public.alliances WHERE id = p_id;
    SELECT * INTO v_my FROM public.alliance_members WHERE alliance_id = p_id AND user_id = p_me;
    IF v_a.id IS NULL OR v_my.user_id IS NULL THEN
        RETURN NULL;
    END IF;

    FOR v_m IN
        SELECT m.user_id, m.status, m.contribution, m.joined_on
        FROM public.alliance_members m
        WHERE m.alliance_id = p_id AND m.status <> 'declined'
        ORDER BY (m.user_id = v_a.creator_id) DESC, m.joined_at NULLS LAST, m.user_id
    LOOP
        v_days := '[]'::jsonb;
        v_sum := 0;
        IF v_a.start_date IS NOT NULL AND v_m.status = 'joined' THEN
            v_today := public._user_today(v_m.user_id);
            v_from := GREATEST(v_a.start_date, COALESCE(v_m.joined_on, v_a.start_date));
            v_d := v_a.start_date;
            WHILE v_d <= v_a.end_date LOOP
                v_value := CASE WHEN v_d >= v_from
                                 AND (v_a.status IN ('succeeded', 'failed') OR v_d <= v_today)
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
                'status',         v_m.status,
                'is_me',          v_m.user_id = p_me,
                'is_creator',     v_m.user_id = v_a.creator_id,
                'contribution',   v_sum,
                'days',           v_days,
                'joined_on',      v_m.joined_on,
                'join_days_left', CASE WHEN v_m.status = 'invited'
                                       THEN public._alliance_join_days_left(p_id, v_m.user_id) ELSE 0 END));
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
        'join_days_left', CASE WHEN v_my.status = 'invited'
                               THEN public._alliance_join_days_left(p_id, p_me) ELSE 0 END,
        'total',          COALESCE(v_a.total, v_total),
        'result_seen',    v_my.result_seen,
        'members',        v_members
    );
END;
$$;

REVOKE ALL ON FUNCTION public._alliance_view(UUID, UUID) FROM PUBLIC, anon, authenticated;


-- ── Finalization (last: 20261204140000): + the invitations of an active alliance lapse after its first 2 days ──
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

    UPDATE public.alliance_members m SET status = 'declined'
    FROM public.alliances a
    WHERE a.id = m.alliance_id AND m.status = 'invited' AND a.status <> 'forming'
      AND public._alliance_join_days_left(a.id, m.user_id) = 0;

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
