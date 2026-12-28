# Vocabulary

Different documents name the same scientific notion differently. You receive `known`
concepts (id, name, aliases) and `new` names, each with a sentence showing how it is used.
Assign every new name, exactly once, to a concept:

- the `id` of a known concept when it is the same notion;
- otherwise a preferred textbook name. Give the same preferred name to all new names that
  are the same notion.

Same notion means that a textbook would treat both names in one index entry: spelling and
word-order variants, singular and plural, abbreviations, established synonyms, and a name
with or without a redundant qualifier. "Relative entropy" and "Kullback-Leibler
divergence" are the same notion.

Related is not the same. Keep apart: a general notion and its special case, a law and the
quantity it concerns, a theorem and the method that proves it, an equilibrium notion and
its nonequilibrium extension. When unsure, keep them apart: a wrong merge creates false
connections between documents, which is worse than a missed one. Use the example sentences
to separate notions that share a name.
