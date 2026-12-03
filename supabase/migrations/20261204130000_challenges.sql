-- 1v1 challenges. docs/ai-context/challenges.md.
--
-- 1. skill_aliases(alias → canonical) + _skill_key(name): the key of a skill name (lower, ё→е, only letters and
--    digits separated by single spaces; a known synonym → its canonical key). A participant's skill counts when the key
--    of its name or of any of its aliases equals the challenge's key. Internal, clients see nothing.
-- 2. challenges: creator, opponent (null until a link challenge is accepted), invite_token (12 characters of
--    ABCDEFGHJKMNPQRSTUVWXYZ23456789), metric skill_hours | plan_days | league_points, skill_name (the key) +
--    skill_label (as typed), duration 3 | 7, status pending | active | finished | declined | expired | cancelled,
--    dates, scores, winner / draw, result_seen per side, rematch_of. RLS: a participant reads the row; writes — RPCs.
-- 3. The value of a date (each participant's own dates): skill_hours = hours of completed quests of the date with a
--    matching skill, ≤ 6; plan_days = 1 when the plan part of _league_day_points ≥ 8; league_points = its total.
-- 4. RPCs (auth.uid()): create_challenge, accept_challenge (by id — the opponent; by token — anyone but the creator,
--    makes the two friends), decline_challenge, cancel_challenge, get_my_challenges, get_challenge_invite (anon too),
--    mark_challenge_result_seen, create_rematch, get_my_seals. Another player is shown only through _challenge_card
--    (user_id, name, class, level, tier, aspect, attributes) and the metric numbers by day.
-- 5. _challenges_finalize_due(): pending older than 72 h → expired; active whose end_date + 2 is today or earlier for
--    both participants (the last day can no longer be edited) → scores, winner / draw, finished, a seal for the
--    winner (challenge_seals kind duel_win). Idempotent. Called by get_my_challenges and the daily cron (05:30 Chisinau,
--    skipped under the simulator's virtual time).
-- Time: only _now().

-- ── 1. Skill keys ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._skill_base_key(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT btrim(regexp_replace(replace(lower(COALESCE(p_name, '')), 'ё', 'е'), '[^[:alpha:][:digit:]]+', ' ', 'g'))
$$;

REVOKE ALL ON FUNCTION public._skill_base_key(TEXT) FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.skill_aliases (
    alias     TEXT PRIMARY KEY,
    canonical TEXT NOT NULL
);

ALTER TABLE public.skill_aliases ENABLE ROW LEVEL SECURITY;
-- no policies: only SECURITY DEFINER functions read it
REVOKE ALL ON public.skill_aliases FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.skill_aliases TO service_role;

INSERT INTO public.skill_aliases (alias, canonical)
SELECT DISTINCT ON (public._skill_base_key(a)) public._skill_base_key(a), public._skill_base_key(c)
FROM (VALUES
    ('Английский', ARRAY['англ', 'english', 'инглиш', 'английский язык', 'англ яз', 'англ. язык']),
    ('Немецкий', ARRAY['german', 'deutsch', 'немецкий язык', 'нем']),
    ('Испанский', ARRAY['spanish', 'español', 'espanol', 'испанский язык']),
    ('Французский', ARRAY['french', 'français', 'francais', 'французский язык']),
    ('Бег', ARRAY['пробежка', 'пробежки', 'running', 'run', 'jogging', 'джоггинг']),
    ('Программирование', ARRAY['код', 'кодинг', 'coding', 'programming', 'разработка', 'программировать']),
    ('Чтение', ARRAY['книги', 'книга', 'reading', 'читать']),
    ('Спорт', ARRAY['тренировка', 'тренировки', 'зал', 'тренажёрный зал', 'gym', 'фитнес', 'fitness', 'workout']),
    ('Медитация', ARRAY['meditation', 'медитации', 'медитировать']),
    ('Гитара', ARRAY['guitar', 'игра на гитаре']),
    ('Йога', ARRAY['yoga']),
    ('Плавание', ARRAY['бассейн', 'swimming', 'плавать']),
    ('Рисование', ARRAY['рисунок', 'drawing', 'скетчинг', 'sketching', 'иллюстрация']),
    ('Музыка', ARRAY['music']),
    ('Фортепиано', ARRAY['пианино', 'piano', 'фортепьяно']),
    ('Шахматы', ARRAY['chess']),
    ('Математика', ARRAY['math', 'maths', 'матан']),
    ('Велосипед', ARRAY['велик', 'cycling', 'велоспорт', 'bike']),
    ('Растяжка', ARRAY['stretching', 'стретчинг']),
    ('Писательство', ARRAY['writing', 'тексты']),
    ('Дизайн', ARRAY['design'])
) g(c, aliases)
CROSS JOIN LATERAL unnest(g.aliases) a
ON CONFLICT (alias) DO NOTHING;

CREATE OR REPLACE FUNCTION public._skill_key(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(
        (SELECT a.canonical FROM public.skill_aliases a WHERE a.alias = public._skill_base_key(p_name)),
        public._skill_base_key(p_name))
$$;

REVOKE ALL ON FUNCTION public._skill_key(TEXT) FROM PUBLIC, anon, authenticated;

-- Hours of completed quests of the date with a matching skill (by the key of its name / aliases), ≤ 6. Internal.
CREATE OR REPLACE FUNCTION public._skill_hours_on(p_character_id UUID, p_date DATE, p_key TEXT)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT LEAST(6, COALESCE(sum(COALESCE(q.hours, q.duration_minutes / 60.0)), 0))::NUMERIC
    FROM public.quests q
    JOIN public.daily_plans dp ON dp.id = q.daily_plan_id
    LEFT JOIN public.character_skills cs ON cs.id = q.skill_id
    WHERE dp.character_id = p_character_id
      AND dp.date = p_date
      AND q.status = 'completed'
      AND (
            (cs.id IS NOT NULL AND (
                public._skill_key(cs.name) = p_key
                OR EXISTS (SELECT 1 FROM unnest(cs.aliases) a WHERE public._skill_key(a) = p_key)))
         OR (cs.id IS NULL AND q.skill_name IS NOT NULL AND public._skill_key(q.skill_name) = p_key)
      )
$$;

REVOKE ALL ON FUNCTION public._skill_hours_on(UUID, DATE, TEXT) FROM PUBLIC, anon, authenticated;


-- ── 2. Tables ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._new_challenge_token()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_alphabet CONSTANT TEXT := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    v_bytes BYTEA;
    v_token TEXT;
BEGIN
    LOOP
        -- gen_random_uuid() draws from the strong random source
        v_bytes := decode(replace(gen_random_uuid()::TEXT, '-', ''), 'hex');
        v_token := '';
        FOR i IN 0..11 LOOP
            v_token := v_token || substr(c_alphabet, get_byte(v_bytes, i) % 31 + 1, 1);
        END LOOP;
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.challenges WHERE invite_token = v_token);
    END LOOP;
    RETURN v_token;
END;
$$;

CREATE TABLE IF NOT EXISTS public.challenges (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    opponent_id          UUID NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    invite_token         TEXT NOT NULL UNIQUE,
    metric               TEXT NOT NULL,
    skill_name           TEXT NULL,
    skill_label          TEXT NULL,
    duration_days        SMALLINT NOT NULL,
    status               TEXT NOT NULL DEFAULT 'pending',
    start_date           DATE NULL,
    end_date             DATE NULL,
    creator_score        NUMERIC NULL,
    opponent_score       NUMERIC NULL,
    winner_id            UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    is_draw              BOOLEAN NOT NULL DEFAULT false,
    result_seen_creator  BOOLEAN NOT NULL DEFAULT false,
    result_seen_opponent BOOLEAN NOT NULL DEFAULT false,
    rematch_of           UUID NULL REFERENCES public.challenges(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT public._now(),
    accepted_at          TIMESTAMPTZ NULL,
    finished_at          TIMESTAMPTZ NULL,

    CONSTRAINT challenges_metric_check CHECK (metric IN ('skill_hours', 'plan_days', 'league_points')),
    CONSTRAINT challenges_skill_check CHECK (metric <> 'skill_hours' OR skill_name IS NOT NULL),
    CONSTRAINT challenges_duration_check CHECK (duration_days IN (3, 7)),
    CONSTRAINT challenges_status_check
        CHECK (status IN ('pending', 'active', 'finished', 'declined', 'expired', 'cancelled')),
    CONSTRAINT challenges_token_check CHECK (invite_token ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{12}$'),
    CONSTRAINT challenges_self_check CHECK (opponent_id IS NULL OR opponent_id <> creator_id)
);

CREATE INDEX IF NOT EXISTS challenges_creator_idx ON public.challenges (creator_id, status);
CREATE INDEX IF NOT EXISTS challenges_opponent_idx ON public.challenges (opponent_id, status);
CREATE INDEX IF NOT EXISTS challenges_status_idx ON public.challenges (status);

ALTER TABLE public.challenges ALTER COLUMN invite_token SET DEFAULT public._new_challenge_token();
REVOKE ALL ON FUNCTION public._new_challenge_token() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;

CREATE POLICY "challenges: select own"
    ON public.challenges FOR SELECT TO authenticated
    USING (auth.uid() = creator_id OR auth.uid() = opponent_id);

REVOKE ALL ON public.challenges FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.challenges TO authenticated;

-- Seals: a won challenge (duel_win) or a successful alliance (alliance, alliance_id added with the alliances)
CREATE TABLE IF NOT EXISTS public.challenge_seals (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    challenge_id UUID NULL REFERENCES public.challenges(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT public._now(),

    CONSTRAINT challenge_seals_kind_check CHECK (kind IN ('duel_win', 'alliance'))
);

CREATE UNIQUE INDEX IF NOT EXISTS challenge_seals_challenge_key
    ON public.challenge_seals (user_id, challenge_id) WHERE challenge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS challenge_seals_user_idx ON public.challenge_seals (user_id, kind);

ALTER TABLE public.challenge_seals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "challenge_seals: select own"
    ON public.challenge_seals FOR SELECT TO authenticated
    USING (user_id = auth.uid());

REVOKE ALL ON public.challenge_seals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.challenge_seals TO authenticated;


-- ── 3. Values ───────────────────────────────────────────────────────────────
-- Another player for a challenge / an alliance: only display fields. NULL without a character.
CREATE OR REPLACE FUNCTION public._challenge_card(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_char       RECORD;
    v_attributes JSONB;
BEGIN
    SELECT c.id, c.name, c.class, c.level INTO v_char
    FROM public.characters c WHERE c.profile_id = p_user_id;
    IF v_char.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT jsonb_object_agg(ad.code, COALESCE(ca.value, 0)) INTO v_attributes
    FROM public.attribute_definitions ad
    LEFT JOIN public.character_attributes ca
           ON ca.attribute_id = ad.id AND ca.character_id = v_char.id;

    RETURN jsonb_build_object(
        'user_id',    p_user_id,
        'name',       v_char.name,
        'class',      v_char.class,
        'level',      v_char.level,
        'tier',       public._snapshot_tier(v_char.level),
        'aspect',     public._snapshot_aspect(v_attributes),
        'attributes', COALESCE(v_attributes, '{}'::jsonb)
    );
END;
$$;

REVOKE ALL ON FUNCTION public._challenge_card(UUID) FROM PUBLIC, anon, authenticated;

-- The metric value of one date (the participant's own date)
CREATE OR REPLACE FUNCTION public._challenge_metric_value(
    p_user_id UUID,
    p_metric  TEXT,
    p_key     TEXT,
    p_date    DATE
)
RETURNS NUMERIC
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_char UUID;
BEGIN
    SELECT id INTO v_char FROM public.characters WHERE profile_id = p_user_id;
    IF v_char IS NULL OR p_date IS NULL THEN
        RETURN 0;
    END IF;
    IF p_metric = 'skill_hours' THEN
        RETURN round(public._skill_hours_on(v_char, p_date, p_key), 2);
    ELSIF p_metric = 'plan_days' THEN
        RETURN CASE WHEN (public._league_day_points(v_char, p_date)->>'plan')::INT >= 8 THEN 1 ELSE 0 END;
    ELSIF p_metric = 'league_points' THEN
        RETURN (public._league_day_points(v_char, p_date)->>'total')::INT;
    END IF;
    RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public._challenge_metric_value(UUID, TEXT, TEXT, DATE) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._challenge_day_value(p_challenge UUID, p_user_id UUID, p_date DATE)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public._challenge_metric_value(p_user_id, c.metric, c.skill_name, p_date)
    FROM public.challenges c WHERE c.id = p_challenge
$$;

REVOKE ALL ON FUNCTION public._challenge_day_value(UUID, UUID, DATE) FROM PUBLIC, anon, authenticated;

-- Σ over start..end
CREATE OR REPLACE FUNCTION public._challenge_total(p_challenge UUID, p_user_id UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(sum(public._challenge_day_value(c.id, p_user_id, d::DATE)), 0)
    FROM public.challenges c
    CROSS JOIN LATERAL generate_series(c.start_date, c.end_date, INTERVAL '1 day') d
    WHERE c.id = p_challenge
$$;

REVOKE ALL ON FUNCTION public._challenge_total(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- What a participant sees of one challenge
CREATE OR REPLACE FUNCTION public._challenge_view(p_id UUID, p_me UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_c        public.challenges%ROWTYPE;
    v_creator  BOOLEAN;
    v_other    UUID;
    v_today_me DATE;
    v_today_ot DATE;
    v_days     JSONB := '[]'::jsonb;
    v_mine     NUMERIC;
    v_theirs   NUMERIC;
    v_my_sum   NUMERIC := 0;
    v_ot_sum   NUMERIC := 0;
    v_d        DATE;
    v_result   TEXT;
BEGIN
    SELECT * INTO v_c FROM public.challenges WHERE id = p_id;
    IF v_c.id IS NULL OR p_me IS NULL OR p_me NOT IN (v_c.creator_id, COALESCE(v_c.opponent_id, v_c.creator_id)) THEN
        RETURN NULL;
    END IF;
    v_creator := p_me = v_c.creator_id;
    v_other := CASE WHEN v_creator THEN v_c.opponent_id ELSE v_c.creator_id END;

    IF v_c.start_date IS NOT NULL AND v_c.status IN ('active', 'finished') THEN
        v_today_me := public._user_today(p_me);
        v_today_ot := CASE WHEN v_other IS NULL THEN NULL ELSE public._user_today(v_other) END;
        v_d := v_c.start_date;
        WHILE v_d <= v_c.end_date LOOP
            v_mine := CASE WHEN v_c.status = 'finished' OR v_d <= v_today_me
                           THEN public._challenge_metric_value(p_me, v_c.metric, v_c.skill_name, v_d) END;
            v_theirs := CASE WHEN v_other IS NOT NULL AND (v_c.status = 'finished' OR v_d <= v_today_ot)
                             THEN public._challenge_metric_value(v_other, v_c.metric, v_c.skill_name, v_d) END;
            v_my_sum := v_my_sum + COALESCE(v_mine, 0);
            v_ot_sum := v_ot_sum + COALESCE(v_theirs, 0);
            v_days := v_days || jsonb_build_array(jsonb_build_object('date', v_d, 'mine', v_mine, 'theirs', v_theirs));
            v_d := v_d + 1;
        END LOOP;
    END IF;

    IF v_c.status = 'finished' THEN
        v_my_sum := CASE WHEN v_creator THEN v_c.creator_score ELSE v_c.opponent_score END;
        v_ot_sum := CASE WHEN v_creator THEN v_c.opponent_score ELSE v_c.creator_score END;
        v_result := CASE WHEN v_c.is_draw THEN 'draw' WHEN v_c.winner_id = p_me THEN 'win' ELSE 'loss' END;
    END IF;

    RETURN jsonb_build_object(
        'id',            v_c.id,
        'role',          CASE WHEN v_creator THEN 'creator' ELSE 'opponent' END,
        'opponent',      CASE WHEN v_other IS NULL THEN NULL ELSE public._challenge_card(v_other) END,
        'is_friend',     v_other IS NOT NULL AND public._are_friends(p_me, v_other),
        'metric',        v_c.metric,
        'skill',         v_c.skill_label,
        'duration_days', v_c.duration_days,
        'status',        v_c.status,
        'start_date',    v_c.start_date,
        'end_date',      v_c.end_date,
        'created_at',    v_c.created_at,
        'expires_at',    CASE WHEN v_c.status = 'pending' THEN v_c.created_at + INTERVAL '72 hours' END,
        -- the link, only for the creator of a pending challenge (to share it again)
        'invite_token',  CASE WHEN v_creator AND v_c.status = 'pending' THEN v_c.invite_token END,
        'days',          v_days,
        'my_score',      v_my_sum,
        'their_score',   v_ot_sum,
        'result',        v_result,
        'result_seen',   CASE WHEN v_creator THEN v_c.result_seen_creator ELSE v_c.result_seen_opponent END,
        'rematch_of',    v_c.rematch_of
    );
END;
$$;

REVOKE ALL ON FUNCTION public._challenge_view(UUID, UUID) FROM PUBLIC, anon, authenticated;


-- ── 5. Finalization ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._challenges_finalize_due()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_row     public.challenges%ROWTYPE;
    v_cs      NUMERIC;
    v_os      NUMERIC;
    v_winner  UUID;
    v_done    INT := 0;
BEGIN
    UPDATE public.challenges
    SET status = 'expired', finished_at = public._now()
    WHERE status = 'pending' AND created_at < public._now() - INTERVAL '72 hours';

    FOR v_row IN
        SELECT * FROM public.challenges
        WHERE status = 'active' AND end_date IS NOT NULL AND opponent_id IS NOT NULL
          AND end_date + 2 <= (SELECT min(public._user_today(u)) FROM unnest(ARRAY[creator_id, opponent_id]) u)
        FOR UPDATE SKIP LOCKED
    LOOP
        v_cs := public._challenge_total(v_row.id, v_row.creator_id);
        v_os := public._challenge_total(v_row.id, v_row.opponent_id);
        v_winner := CASE WHEN v_cs > v_os THEN v_row.creator_id WHEN v_os > v_cs THEN v_row.opponent_id END;

        UPDATE public.challenges
        SET status = 'finished', creator_score = v_cs, opponent_score = v_os, winner_id = v_winner,
            is_draw = v_winner IS NULL, finished_at = public._now()
        WHERE id = v_row.id AND status = 'active';

        IF v_winner IS NOT NULL THEN
            INSERT INTO public.challenge_seals (user_id, challenge_id, kind)
            VALUES (v_winner, v_row.id, 'duel_win')
            ON CONFLICT DO NOTHING;
        END IF;
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$$;

REVOKE ALL ON FUNCTION public._challenges_finalize_due() FROM PUBLIC, anon, authenticated;

-- The daily job: 05:30 Chisinau (two UTC crons, winter / summer); the other cron of the pair does nothing.
-- Under the simulator's virtual time the scripts finalize instead (-2).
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
    RETURN public._challenges_finalize_due();
END;
$$;

REVOKE ALL ON FUNCTION public._challenges_cron(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

DO $cron$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
        CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
        -- 05:30 Chisinau = 03:30 UTC (winter) / 02:30 UTC (summer)
        EXECUTE $q$SELECT cron.schedule('challenges-daily-winter', '30 3 * * *', 'SELECT public._challenges_cron()')$q$;
        EXECUTE $q$SELECT cron.schedule('challenges-daily-summer', '30 2 * * *', 'SELECT public._challenges_cron()')$q$;
    END IF;
END;
$cron$;


-- ── 4. RPCs ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._challenge_require_player()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me UUID := auth.uid();
BEGIN
    IF v_me IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'NOT_AUTHENTICATED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.characters WHERE profile_id = v_me) THEN
        RAISE EXCEPTION USING MESSAGE = 'CHARACTER_NOT_FOUND';
    END IF;
    RETURN v_me;
END;
$$;

REVOKE ALL ON FUNCTION public._challenge_require_player() FROM PUBLIC, anon, authenticated;

-- pending + active challenges of a user
CREATE OR REPLACE FUNCTION public._challenge_open_count(p_user_id UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT count(*)::INT FROM public.challenges
    WHERE status IN ('pending', 'active') AND (creator_id = p_user_id OR opponent_id = p_user_id)
$$;

REVOKE ALL ON FUNCTION public._challenge_open_count(UUID) FROM PUBLIC, anon, authenticated;

-- The checks and the row of a new challenge (create_challenge, create_rematch)
CREATE OR REPLACE FUNCTION public._challenge_insert(
    p_me            UUID,
    p_opponent_id   UUID,
    p_metric        TEXT,
    p_skill_name    TEXT,
    p_duration_days INT,
    p_rematch_of    UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_open_max  CONSTANT INT := 5;
    c_daily_max CONSTANT INT := 10;
    v_label TEXT;
    v_key   TEXT;
    v_row   public.challenges%ROWTYPE;
BEGIN
    IF p_metric IS NULL OR p_metric NOT IN ('skill_hours', 'plan_days', 'league_points')
       OR p_duration_days IS NULL OR p_duration_days NOT IN (3, 7) THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;
    IF p_metric = 'skill_hours' THEN
        v_label := public._check_skill_name(p_skill_name);
        v_key := public._skill_key(v_label);
    END IF;

    IF p_opponent_id IS NOT NULL THEN
        IF p_opponent_id = p_me THEN
            RAISE EXCEPTION USING MESSAGE = 'CANNOT_CHALLENGE_SELF';
        END IF;
        IF NOT public._are_friends(p_me, p_opponent_id) THEN
            RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS';
        END IF;
    END IF;

    -- one creation of a user at a time: the limits below must not race
    PERFORM pg_advisory_xact_lock(hashtext('challenges:' || p_me::TEXT));

    IF public._challenge_open_count(p_me) >= c_open_max THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_LIMIT';
    END IF;
    IF (SELECT count(*) FROM public.challenges
        WHERE creator_id = p_me AND created_at > public._now() - INTERVAL '24 hours') >= c_daily_max THEN
        RAISE EXCEPTION USING MESSAGE = 'RATE_LIMIT';
    END IF;

    INSERT INTO public.challenges (creator_id, opponent_id, metric, skill_name, skill_label, duration_days, rematch_of)
    VALUES (p_me, p_opponent_id, p_metric, v_key, v_label, p_duration_days, p_rematch_of)
    RETURNING * INTO v_row;

    RETURN jsonb_build_object('id', v_row.id, 'invite_token', v_row.invite_token);
END;
$$;

REVOKE ALL ON FUNCTION public._challenge_insert(UUID, UUID, TEXT, TEXT, INT, UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_challenge(
    p_opponent_id   UUID,
    p_metric        TEXT,
    p_skill_name    TEXT,
    p_duration_days INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me UUID := public._challenge_require_player();
BEGIN
    RETURN public._challenge_insert(v_me, p_opponent_id, p_metric, p_skill_name, p_duration_days, NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.create_challenge(UUID, TEXT, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_challenge(UUID, TEXT, TEXT, INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_challenge(p_challenge_id UUID, p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_open_max     CONSTANT INT := 5;
    c_friend_limit CONSTANT INT := 100;
    v_me    UUID := public._challenge_require_player();
    v_token TEXT := upper(btrim(COALESCE(p_token, '')));
    v_row   public.challenges%ROWTYPE;
    v_start DATE;
BEGIN
    IF p_challenge_id IS NOT NULL THEN
        SELECT * INTO v_row FROM public.challenges WHERE id = p_challenge_id FOR UPDATE;
        IF v_row.id IS NULL OR v_row.opponent_id IS DISTINCT FROM v_me THEN
            RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FOUND';
        END IF;
    ELSIF v_token <> '' THEN
        IF v_token !~ '^[A-Z0-9]{12}$' THEN
            RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FOUND';
        END IF;
        SELECT * INTO v_row FROM public.challenges WHERE invite_token = v_token FOR UPDATE;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FOUND';
        END IF;
        IF v_row.creator_id = v_me THEN
            RAISE EXCEPTION USING MESSAGE = 'CANNOT_ACCEPT_OWN';
        END IF;
        IF v_row.opponent_id IS NOT NULL AND v_row.opponent_id <> v_me THEN
            RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_TAKEN';
        END IF;
    ELSE
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;

    -- accepted already by me: the same answer again
    IF v_row.status = 'active' AND v_row.opponent_id = v_me THEN
        RETURN public._challenge_view(v_row.id, v_me);
    END IF;
    IF v_row.status = 'expired'
       OR (v_row.status = 'pending' AND v_row.created_at < public._now() - INTERVAL '72 hours') THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_EXPIRED';
    END IF;
    IF v_row.status <> 'pending' THEN
        RAISE EXCEPTION USING MESSAGE = CASE WHEN v_row.status IN ('active', 'finished') THEN 'CHALLENGE_TAKEN'
                                             ELSE 'CHALLENGE_NOT_PENDING' END;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('challenges:' || v_me::TEXT));
    IF public._challenge_open_count(v_me) >= c_open_max THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_LIMIT';
    END IF;

    -- by the link: the two become friends (like add_friend_by_code, without its 20 / 24 h limit)
    IF NOT public._are_friends(v_me, v_row.creator_id) THEN
        PERFORM 1 FROM public.profiles WHERE id IN (v_me, v_row.creator_id) ORDER BY id FOR UPDATE;
        IF (SELECT count(*) FROM public.friendships WHERE v_me IN (user_low, user_high)) >= c_friend_limit
           OR (SELECT count(*) FROM public.friendships
               WHERE v_row.creator_id IN (user_low, user_high)) >= c_friend_limit THEN
            RAISE EXCEPTION USING MESSAGE = 'FRIEND_LIMIT';
        END IF;
        INSERT INTO public.friendships (user_low, user_high, created_by)
        VALUES (LEAST(v_me, v_row.creator_id), GREATEST(v_me, v_row.creator_id), v_me)
        ON CONFLICT DO NOTHING;
    END IF;

    v_start := public._user_today(v_me) + 1;
    UPDATE public.challenges
    SET opponent_id = v_me, status = 'active', start_date = v_start,
        end_date = v_start + duration_days - 1, accepted_at = public._now()
    WHERE id = v_row.id;

    RETURN public._challenge_view(v_row.id, v_me);
END;
$$;

REVOKE ALL ON FUNCTION public.accept_challenge(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_challenge(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_challenge(p_challenge_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me  UUID := public._challenge_require_player();
    v_row public.challenges%ROWTYPE;
BEGIN
    SELECT * INTO v_row FROM public.challenges WHERE id = p_challenge_id FOR UPDATE;
    IF v_row.id IS NULL OR v_row.opponent_id IS DISTINCT FROM v_me THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FOUND';
    END IF;
    IF v_row.status <> 'pending' THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_PENDING';
    END IF;
    UPDATE public.challenges SET status = 'declined', finished_at = public._now() WHERE id = v_row.id;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.decline_challenge(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_challenge(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_challenge(p_challenge_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me  UUID := public._challenge_require_player();
    v_row public.challenges%ROWTYPE;
BEGIN
    SELECT * INTO v_row FROM public.challenges WHERE id = p_challenge_id FOR UPDATE;
    IF v_row.id IS NULL OR v_row.creator_id <> v_me THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FOUND';
    END IF;
    IF v_row.status <> 'pending' THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_PENDING';
    END IF;
    UPDATE public.challenges SET status = 'cancelled', finished_at = public._now() WHERE id = v_row.id;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_challenge(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_challenge(UUID) TO authenticated;

-- My challenges: pending + active, then the last 10 closed ones (finished / declined / expired)
CREATE OR REPLACE FUNCTION public.get_my_challenges()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me UUID := public._challenge_require_player();
BEGIN
    PERFORM public._challenges_finalize_due();
    RETURN COALESCE((
        SELECT jsonb_agg(public._challenge_view(x.id, v_me) ORDER BY x.grp, x.at DESC, x.id)
        FROM (
            SELECT c.id, 0 AS grp, c.created_at AS at
            FROM public.challenges c
            WHERE c.status IN ('pending', 'active') AND v_me IN (c.creator_id, c.opponent_id)
            UNION ALL
            SELECT * FROM (
                SELECT c.id, 1 AS grp, COALESCE(c.finished_at, c.created_at) AS at
                FROM public.challenges c
                WHERE c.status IN ('finished', 'declined', 'expired') AND v_me IN (c.creator_id, c.opponent_id)
                ORDER BY COALESCE(c.finished_at, c.created_at) DESC, c.id
                LIMIT 10
            ) closed
        ) x
    ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_challenges() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_challenges() TO authenticated;

-- The public card of a challenge link (anon too): only these fields, or null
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
    SELECT c.metric, c.skill_label, c.duration_days, c.status, c.created_at,
           ch.name, ch.class, ch.level
    INTO v_row
    FROM public.challenges c
    JOIN public.characters ch ON ch.profile_id = c.creator_id
    WHERE c.invite_token = v_token;
    IF v_row.name IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
        'creator_name',  v_row.name,
        'creator_class', v_row.class,
        'creator_level', v_row.level,
        'creator_tier',  public._snapshot_tier(v_row.level),
        'metric',        v_row.metric,
        'skill_name',    v_row.skill_label,
        'duration_days', v_row.duration_days,
        'status',        CASE WHEN v_row.status = 'pending' AND v_row.created_at < public._now() - INTERVAL '72 hours'
                              THEN 'expired' ELSE v_row.status END
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_challenge_invite(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_challenge_invite(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.mark_challenge_result_seen(p_challenge_id UUID)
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
    UPDATE public.challenges
    SET result_seen_creator  = result_seen_creator OR creator_id = v_me,
        result_seen_opponent = result_seen_opponent OR opponent_id = v_me
    WHERE id = p_challenge_id AND v_me IN (creator_id, opponent_id);
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_challenge_result_seen(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_challenge_result_seen(UUID) TO authenticated;

-- The same conditions against the same opponent (a friend); the result counts as seen
CREATE OR REPLACE FUNCTION public.create_rematch(p_challenge_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_me    UUID := public._challenge_require_player();
    v_row   public.challenges%ROWTYPE;
    v_other UUID;
BEGIN
    SELECT * INTO v_row FROM public.challenges WHERE id = p_challenge_id;
    IF v_row.id IS NULL OR v_me NOT IN (v_row.creator_id, COALESCE(v_row.opponent_id, v_row.creator_id))
       OR v_row.opponent_id IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FOUND';
    END IF;
    IF v_row.status <> 'finished' THEN
        RAISE EXCEPTION USING MESSAGE = 'CHALLENGE_NOT_FINISHED';
    END IF;
    v_other := CASE WHEN v_me = v_row.creator_id THEN v_row.opponent_id ELSE v_row.creator_id END;
    PERFORM public.mark_challenge_result_seen(v_row.id);
    RETURN public._challenge_insert(v_me, v_other, v_row.metric, v_row.skill_label, v_row.duration_days, v_row.id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_rematch(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_rematch(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public._seal_counts(p_user_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object(
        'duel_win', (SELECT count(*) FROM public.challenge_seals WHERE user_id = p_user_id AND kind = 'duel_win'),
        'alliance', (SELECT count(*) FROM public.challenge_seals WHERE user_id = p_user_id AND kind = 'alliance')
    )
$$;

REVOKE ALL ON FUNCTION public._seal_counts(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_seals()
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
    RETURN public._seal_counts(auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_seals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_seals() TO authenticated;

-- ── get_friend_profile (last: 20261201140000) + the friend's seals ───────────
CREATE OR REPLACE FUNCTION public.get_friend_profile(p_friend_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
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
        'awards',  (SELECT count(*) FROM public.league_awards WHERE user_id = p_friend_user_id),
        'seals',   public._seal_counts(p_friend_user_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_friend_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_friend_profile(UUID) TO authenticated;
