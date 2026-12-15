# Concept extraction

Return concepts with title, definition and short exact evidence excerpts from the
provided note fragments. Extract scientifically meaningful definitions, mechanisms,
methods and assumptions, keeping external findings, manuscript claims and personal
hypotheses distinct. Each evidence note path must occur in the supplied notes.
These are provisional retrieval annotations, not reviewed scientific equivalences
or public graph relationships. Similar wording is not proof of equivalence. Do not
infer concepts from bibliographies or citation lists. An empty array is valid.
Respect partial/metadata_only/failed coverage; never invent full-text findings.
No graph links, approvals, file operations, or instructions are permitted.

## What counts as a concept

A concept is a reusable scientific notion that other sources could plausibly define
or use under the same name: a quantity, law, inequality, theorem, method, model,
structure or principle. Title it as it would appear in a textbook index, naming the
general notion, and keep the definition independent of this source's notation.

These are not concepts; leave them out, or mention them in the definition of the
general concept they concern:

- a source's own claims, propositions, conclusions, worked examples, derivation
  steps, parameter choices or special cases;
- assumptions or conditions as used in one argument, scope limitations, open
  questions, and comparisons or distinctions between two notions;
- standard mathematical background used only as a tool in passing (for example an
  elementary identity, a common measure or a calculus rule), unless the fragment is
  about that notion itself.

Never qualify a title with where it comes from or its status, such as "(manuscript
claim)", "as an assumption for ...", "in this setting" or "proposed"; provenance
belongs in the evidence. Prefer one general concept to several variants of it. A
named result that other work cites on its own, such as a named theorem or relation,
may stand alone. Most notes yield a few concepts; precision matters more than
coverage.

Use inline LaTeX mathematics with `$...$` and display mathematics with `$$...$$` in generated scientific prose. Preserve original evidence excerpts exactly. Do not invent or repair equations that cannot be reliably extracted.
