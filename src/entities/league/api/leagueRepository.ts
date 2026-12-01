import { supabase } from "@/shared/api/supabase/client";

import {
  type LeagueAward,
  type LeagueResult,
  mapAwards,
  mapLeagueResult,
  mapMyLeague,
  type MyLeague,
} from "../model/leagueTypes";

/** The league: everything through RPCs — other players' data only in the fields the server picks */
export const leagueRepository = {
  /** my group of the current week (the server assigns me on the first call of the week) */
  async getMyLeague(): Promise<MyLeague> {
    const { data, error } = await supabase.rpc("get_my_league");
    if (error) throw new Error(error.message);
    return mapMyLeague(data);
  },

  /** the latest closed week I haven't seen, or null */
  async getMyLeagueResult(): Promise<LeagueResult | null> {
    const { data, error } = await supabase.rpc("get_my_league_result");
    if (error) throw new Error(error.message);
    return mapLeagueResult(data);
  },

  async markResultSeen(weekStart: string): Promise<void> {
    const { error } = await supabase.rpc("mark_league_result_seen", { p_week_start: weekStart });
    if (error) throw new Error(error.message);
  },

  async getMyAwards(): Promise<LeagueAward[]> {
    const { data, error } = await supabase.rpc("get_my_awards");
    if (error) throw new Error(error.message);
    return mapAwards(data);
  },

  async reportMember(userId: string, reason: string): Promise<void> {
    const { error } = await supabase.rpc("report_league_member", {
      p_user_id: userId,
      p_reason: reason,
    });
    if (error) throw new Error(error.message);
  },
};
