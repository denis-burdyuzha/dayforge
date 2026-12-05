-- «Мой путь» final card: { name, class, frames } + summary { days, forms, relics, hours, level }.
--   days   — days in the path (as get_public_character.days_in_path)
--   forms  — forms reached = the current asset tier
--   relics — relics earned (skill_relics rows: every tier of a skill is a relic)
--   hours  — skill hours, rounded (as get_public_character.total_hours)
-- get_my_evolution / get_public_evolution call this; their grants are unchanged.

CREATE OR REPLACE FUNCTION public._evolution_payload(p_user_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object(
        'name',    c.name,
        'class',   c.class,
        'frames',  public._evolution_keyframes(c.id),
        'summary', jsonb_build_object(
            'days',   GREATEST(1, public._user_today(p_user_id) - public._path_first_day(c.id) + 1),
            'forms',  public._snapshot_tier(c.level),
            'relics', (SELECT count(*)::INT FROM public.skill_relics r WHERE r.character_id = c.id),
            'hours',  (SELECT COALESCE(round(sum(COALESCE(cs.total_hours, 0))), 0)::INT
                       FROM public.character_skills cs WHERE cs.character_id = c.id),
            'level',  c.level))
    FROM public.characters c
    WHERE c.profile_id = p_user_id
$$;

REVOKE ALL ON FUNCTION public._evolution_payload(UUID) FROM PUBLIC, anon, authenticated;
