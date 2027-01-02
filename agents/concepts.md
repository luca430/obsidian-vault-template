# Concept note

A notion is used by several of the user's documents and gets its own note. You receive its
name and `ideas`: the statements of those documents that involve it, with ids. Write the
note from them.

Each section is a list of statements. Every statement is one or two sentences and names in
`sources` the ids of the ideas it rests on. Never add a statement that no supplied idea
supports, even if it is textbook knowledge: the note records what the user's own sources
say. Leave a section empty rather than filling it with weak material.

- `definition`: what the notion is, precise and general, independent of one document's
  notation. If the sources use different conventions (sign, normalization, scope), say so.
- `equations`: its fundamental equations, each with the meaning of its symbols.
- `assumptions`: conditions under which it holds.
- `properties`: its important consequences and properties.
- `applications`: how the user's OWN work uses it or could use it. Only from ideas whose
  `kind` is `own work` or `personal note`; otherwise leave empty.

Point out disagreements between sources instead of averaging them.

`uses` says, for each supplied idea that really involves the notion, how the idea relates
to it, read as "idea RELATION concept" (`applies`, `generalizes`, `special-case`,
`supports`, `contradicts`, or `same-idea` when the idea states the notion itself), with one
sentence of explanation. Leave out ideas that only mention it.

`related` relates this concept to the supplied `concepts`, by id, read as "this concept
RELATION other", only where the ideas support it. It may be empty.

When `existing` is supplied, the note is already written: return only statements that add
something new, and leave the other sections empty.

`main_question`, when supplied, is what the user's project asks. It only helps to judge
which supported statements matter most; it supports none, and the note does not answer it.

Write mathematics as LaTeX, `$...$`, with standard commands.
