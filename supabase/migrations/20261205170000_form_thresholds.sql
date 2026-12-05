-- Forms (avatar asset tiers) change at levels 1 / 3 / 10 / 20 / 35 — before: 1 / 3 / 10 / 35 / 50, which left
-- almost a year without a new form after the third one. Mirrors src/entities/character/ui/ModularAvatar/tierFx.ts
-- assetTierForLevel (test: character_snapshots.test.ts, levels 1–80). Every threshold only moves down, so no
-- character or snapshot gets a lower tier. Then the snapshots are recomputed — «Новая форма» in «Мой путь» follows.

CREATE OR REPLACE FUNCTION public._snapshot_tier(p_level INT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN p_level >= 35 THEN 5
        WHEN p_level >= 20 THEN 4
        WHEN p_level >= 10 THEN 3
        WHEN p_level >= 3  THEN 2
        ELSE 1
    END
$$;

REVOKE ALL ON FUNCTION public._snapshot_tier(INT) FROM PUBLIC, anon, authenticated;

UPDATE public.character_snapshots
SET tier = public._snapshot_tier(level)
WHERE tier IS DISTINCT FROM public._snapshot_tier(level);
