-- Simulator support for challenges and alliances (docs/ai-context/simulator.md, challenges.md):
-- 1. sim_act_as (last: 20261203140000) + actions add_friend, create_challenge, accept_challenge, join_alliance.
-- 2. sim_finalize_challenges() — the daily finalizers of challenges and alliances at _now() (the cron skips virtual
--    time); returns how many changed. service_role only.
-- sim_reset needs nothing new: challenges, alliance members, friendships and seals of bots cascade with their auth
-- users (an alliance created by the owner stays with the owner's member row).

-- ── 1. sim_act_as ───────────────────────────────────────────────────────────
-- A real game action as the user at the moment p_at: auth.uid() = p_user_id and _now() = p_at for this call only.
-- Actions: complete_onboarding {username, character_name, class_id, starting_directions[], local_date?}
--          (+ profiles.created_at = p_at), create_skill {name, attributes[], icon?},
--          create_quest {date, title, start_time?, duration_minutes?, skill_id?}, complete_quest {quest_id},
--          save_daily_report {date, content},
--          + (20261204150000) add_friend {code}, create_challenge {opponent_id, metric, skill_name?, duration_days},
--          accept_challenge {challenge_id}, join_alliance {alliance_id}.
CREATE OR REPLACE FUNCTION public.sim_act_as(
    p_user_id UUID,
    p_action  TEXT,
    p_payload JSONB,
    p_at      TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_sub    TEXT := current_setting('request.jwt.claim.sub', true);
    v_claims TEXT := current_setting('request.jwt.claims', true);
    v_simnow TEXT := current_setting('app.sim_now', true);
    v_p      JSONB := COALESCE(p_payload, '{}'::jsonb);
    v_result JSONB;
BEGIN
    PERFORM public._sim_assert_enabled();
    IF p_user_id IS NULL OR p_at IS NULL THEN
        RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT';
    END IF;

    PERFORM set_config('request.jwt.claim.sub', p_user_id::TEXT, true);
    PERFORM set_config('request.jwt.claims',
                       jsonb_build_object('sub', p_user_id, 'role', 'authenticated')::TEXT, true);
    PERFORM set_config('app.sim_now', p_at::TEXT, true);

    CASE p_action
        WHEN 'complete_onboarding' THEN
            v_result := public.complete_onboarding(
                v_p->>'username', v_p->>'character_name', v_p->>'class_id',
                ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_p->'starting_directions', '[]'::jsonb))),
                COALESCE((v_p->>'local_date')::DATE, public._user_today(p_user_id, p_at)));
            UPDATE public.profiles SET created_at = p_at WHERE id = p_user_id;
            UPDATE public.characters SET created_at = p_at WHERE profile_id = p_user_id;
        WHEN 'create_skill' THEN
            v_result := public.create_skill(
                v_p->>'name',
                ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_p->'attributes', '[]'::jsonb))),
                v_p->>'icon');
        WHEN 'create_quest' THEN
            v_result := public.create_quest(
                (v_p->>'date')::DATE, v_p->>'title', (v_p->>'start_time')::TIME,
                (v_p->>'duration_minutes')::INT, (v_p->>'skill_id')::UUID);
        WHEN 'complete_quest' THEN
            v_result := public.complete_quest((v_p->>'quest_id')::UUID);
        WHEN 'save_daily_report' THEN
            v_result := public.save_daily_report((v_p->>'date')::DATE, v_p->>'content');
        WHEN 'add_friend' THEN
            v_result := public.add_friend_by_code(v_p->>'code');
        WHEN 'create_challenge' THEN
            v_result := public.create_challenge(
                (v_p->>'opponent_id')::UUID, v_p->>'metric', v_p->>'skill_name', (v_p->>'duration_days')::INT);
        WHEN 'accept_challenge' THEN
            v_result := public.accept_challenge((v_p->>'challenge_id')::UUID, NULL);
        WHEN 'join_alliance' THEN
            v_result := public.join_alliance((v_p->>'alliance_id')::UUID);
        ELSE
            RAISE EXCEPTION USING MESSAGE = 'UNKNOWN_ACTION';
    END CASE;

    PERFORM set_config('request.jwt.claim.sub', COALESCE(v_sub, ''), true);
    PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), true);
    PERFORM set_config('app.sim_now', COALESCE(v_simnow, ''), true);
    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.sim_act_as(UUID, TEXT, JSONB, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sim_act_as(UUID, TEXT, JSONB, TIMESTAMPTZ) TO service_role;

-- ── 2. sim_finalize_challenges ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sim_finalize_challenges()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_challenges INT;
    v_alliances  INT;
BEGIN
    PERFORM public._sim_assert_enabled();
    v_challenges := public._challenges_finalize_due();
    v_alliances := public._alliances_finalize_due();
    RETURN jsonb_build_object('challenges', v_challenges, 'alliances', v_alliances);
END;
$$;

REVOKE ALL ON FUNCTION public.sim_finalize_challenges() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sim_finalize_challenges() TO service_role;
