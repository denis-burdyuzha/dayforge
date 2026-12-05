import { supabase } from "@/shared/api/supabase/client";

import { mapPublicCharacter, type PublicCharacter } from "../model/publicCharacter";

/** Handle and the public character page — RPCs only (the server picks the public fields) */
export const publicCharacterRepository = {
  /** null — no such handle or the page is private */
  async getPublicCharacter(handle: string): Promise<PublicCharacter | null> {
    const { data, error } = await supabase.rpc("get_public_character", { p_handle: handle });
    if (error) throw new Error(error.message);
    return mapPublicCharacter(data);
  },

  async setHandle(handle: string): Promise<string> {
    const { data, error } = await supabase.rpc("set_handle", { p_handle: handle });
    if (error) throw new Error(error.message);
    return String((data as { handle?: string } | null)?.handle ?? handle);
  },

  async suggestHandle(): Promise<string | null> {
    const { data, error } = await supabase.rpc("suggest_handle");
    if (error) throw new Error(error.message);
    const h = (data as { handle?: string | null } | null)?.handle;
    return typeof h === "string" && h ? h : null;
  },
};
