import { supabase } from "@/shared/api/supabase/client";

export type OgImageName = "character.png" | "invite.png";

/** og images: the user's own folder of the public bucket `og` (storage policies), then set_og_meta */
export const ogRepository = {
  async upload(userId: string, name: OgImageName, blob: Blob): Promise<void> {
    const { error } = await supabase.storage.from("og").upload(`${userId}/${name}`, blob, {
      upsert: true,
      contentType: "image/png",
      // the middleware caches its HTML for 10 min; messengers cache on their side anyway
      cacheControl: "600",
    });
    if (error) throw new Error(error.message);
  },

  /** The public page was turned off: its preview goes (invite.png stays — invitations use it) */
  async remove(userId: string, name: OgImageName): Promise<void> {
    const { error } = await supabase.storage.from("og").remove([`${userId}/${name}`]);
    if (error) throw new Error(error.message);
  },

  async setMeta(hash: string): Promise<void> {
    const { error } = await supabase.rpc("set_og_meta", { p_hash: hash });
    if (error) throw new Error(error.message);
  },
};
