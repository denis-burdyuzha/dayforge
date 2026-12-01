import { supabase } from "@/shared/api/supabase/client";

import { mapWeekReview, type WeekReview } from "../model/weekReviewTypes";

export const weekReviewRepository = {
  async getReview(weekStart: string): Promise<WeekReview> {
    const { data, error } = await supabase.rpc("get_week_review", { p_week_start: weekStart });
    if (error) throw new Error(error.message);
    return mapWeekReview(data);
  },

  /** past weeks with data, newest first (≤ 26) */
  async getList(): Promise<string[]> {
    const { data, error } = await supabase.rpc("get_week_review_list");
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? data.map(String) : [];
  },
};
