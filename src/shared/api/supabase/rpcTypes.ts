/**
 * Result of a quest completion as returned by RPC complete_quest — and, summed over all events, by
 * apply_day_report (same fields, plus its own extras).
 */
export interface QuestCompletionResult {
  xpAwarded: number;
  oldLevel: number;
  newLevel: number;
  attributeGained: number;
  skillXpGained: number;
  skillLevel: number;
  /** relics granted by this credit (RPC key new_relics; mapped by entities/character/model/relics) */
  newRelics?: readonly NewRelicPayload[];
  /** per touched attribute: hours added and the value before/after (scale 1–100; 20261205120000) */
  attributeChanges?: readonly AttributeChangePayload[];
}

/** One attribute of attributeChanges as the server sends it */
export interface AttributeChangePayload {
  code: string;
  hours_added: number;
  old_value: number;
  new_value: number;
}

/** One relic of new_relics as the server sends it */
export interface NewRelicPayload {
  skill_id: string;
  skill_name: string;
  icon: string | null;
  primary_attribute: string | null;
  tier: number;
}
