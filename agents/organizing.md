# Map

The user's entries (papers, own work, concepts) are arranged by **fields** and **topics**.
You receive the existing `fields` and `topics` (id, name, what belongs to them) and
`entries` (id, title, kind, text, and where they are `now`). Place every entry.

**Field**: the discipline an entry belongs to, such as an area with its own textbooks and
methods. Fields do not overlap and every entry has at most one. Choose the field of its
main contribution, not of its tools or examples; for a concept, the field in which it is
defined, even when the entries that use it belong elsewhere. A project has few fields,
usually three to seven.

**Topics**: what an entry is about, such as a law, a quantity, an effect or a class of
methods that several entries share. An entry has one to three, the main one first. Topics
may overlap. They are narrower than a field and broader than one entry; a project has
usually five to twelve. Name what an entry treats, never what it asks: no questions. A
notion only mentioned or used in passing is not a topic of the entry.

Return for each entry its `id`, its `field` and its `topics`:

- Use the `id` of a supplied field or topic whenever one fits, also when you would have
  named it differently. Respect what its description includes and excludes.
- Otherwise use the name of a new one and describe it once in `new_fields` or `new_topics`:
  a short textbook name, and in `about` one sentence on what belongs to it and, for a field,
  what does not. Propose a topic that can hold several entries, not one for each entry. Look
  at all entries before you name anything, and give one name to one thing.
- A new field needs a strong reason when `fields` is not empty. Never give a topic the name
  of a field: it would hold the whole field and separate nothing.
- Leave `field` empty, or `topics` empty, rather than choosing one that does not fit.
- Keep what an entry has in `now` unless another choice is clearly better.

`main_question`, when supplied, is what the user's project asks. Use it to judge which
topics are worth telling apart. It is not a topic.
