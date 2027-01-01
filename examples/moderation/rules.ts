/** What a post can be removed for. The review queue and the action both use this list. */
export const RULES = {
  spam: "Advertising or the same post many times",
  scam: "Trying to get money or passwords",
  harassment: "Attacking or threatening someone",
  private: "Shares someone's private details",
  unrelated: "Nothing to do with this community",
};
export type Rule = keyof typeof RULES;
export const ruleNames = Object.keys(RULES) as [Rule, ...Rule[]];
