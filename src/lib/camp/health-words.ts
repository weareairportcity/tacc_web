/**
 * True when what someone typed in the health box means "nothing": "None",
 * "N/A", "nil", "no please", "No conditions"… Only the whole answer counts, so
 * "no allergies but asthma" is still a condition.
 */
const NOTHING =
  /^(none|non|nil|nill|null|na|n a|nope|no|no please|no thanks|nothing|nothing at all|not applicable|not any|none at all|none so far|none known|no known|fine|healthy|i am healthy|im healthy|i m healthy|no (known |health |medical |known health |known medical )?(conditions?|issues?|problems?|illness(es)?|allergies)( please)?)$/;

export function saysNothing(notes: string) {
  const t = notes
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z]+/g, " ")
    .trim();
  return t === "" || NOTHING.test(t);
}
