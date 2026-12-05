import { supabase } from "@/shared/api/supabase/client";

import { type Evolution, mapEvolution } from "../model/evolution";

/** «Мой путь»: key frames from the daily snapshots — RPCs only */
export const evolutionRepository = {
  async getMine(): Promise<Evolution | null> {
    const { data, error } = await supabase.rpc("get_my_evolution");
    if (error) throw new Error(error.message);
    return mapEvolution(data);
  },

  /** null — no such handle or the page is private */
  async getPublic(handle: string): Promise<Evolution | null> {
    const { data, error } = await supabase.rpc("get_public_evolution", { p_handle: handle });
    if (error) throw new Error(error.message);
    return mapEvolution(data);
  },
};
