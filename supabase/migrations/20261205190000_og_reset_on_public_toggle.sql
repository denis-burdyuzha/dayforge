-- The character preview follows the public page switch (docs/ai-context/public.md).
-- Any change of profiles.public_profile resets og_hash: off — the client deletes og/<user_id>/character.png
-- (invite.png stays: invitations use it, og_updated_at is kept so og_image_owner still points to it); on — the
-- null hash makes the client re-render the images on the next home screen open (ogNeedsRefresh).

CREATE OR REPLACE FUNCTION public._profiles_reset_og_on_public_toggle()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.public_profile IS DISTINCT FROM OLD.public_profile THEN
        NEW.og_hash := NULL;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._profiles_reset_og_on_public_toggle() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_reset_og_on_public_toggle ON public.profiles;
CREATE TRIGGER profiles_reset_og_on_public_toggle
    BEFORE UPDATE OF public_profile ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public._profiles_reset_og_on_public_toggle();
