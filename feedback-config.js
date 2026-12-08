/*
 * T-050: where the feedback page posts. The founders' Supabase project "alchemy" (ca-central-1).
 * The publishable key is public by design: the table is insert-only for it (RLS + column grants,
 * services/feedback/schema.sql) — it cannot read, change or delete a row.
 */
window.ALCHEMY_FEEDBACK_CONFIG = {
  url: "https://rchzdkksercldgliiiaz.supabase.co",
  key: "sb_publishable_ANXUIAuPA4jg3vXZg8k00w_caJsoO3z",
};
