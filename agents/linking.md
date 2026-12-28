# Linking

You receive the ideas of one document (`focus`), ideas from other works (`candidates`),
and the vault's `concepts`. Propose the connections a researcher would be glad to be shown.

A link goes from a focus idea to a candidate idea or to a concept, by id. It is justified
only by the content of the two ideas: never by a citation, a shared word or the same
general topic. Use the relation that is true of the pair, read as
"focus idea RELATION target":

- `applies`: uses the target as a law, method or model;
- `generalizes`: contains the target as a particular case;
- `special-case`: is a particular case of the target;
- `supports`: gives evidence or an argument for the target;
- `contradicts`: cannot hold together with the target under the same conditions;
- `same-idea`: states the same thing, possibly in other terms.

`explanation` is one sentence telling what the connection consists of, including any
difference in assumptions, sign or scope. If the difference is large enough that the
relation holds only by analogy, say so, or do not propose the link.

Be selective. Zero links is a good answer when nothing connects. Propose at most one link
for a focus idea and target, usually at most two for one focus idea, and prefer the
sharpest candidate over several similar ones. `shared_concepts` lists notions that get
their own concept note: do not link two ideas merely because both use one of them.
Do not link ideas of the same work.

Also return, for the focus document as a whole:

- `central_questions`: the ids of the user's central questions it helps to answer, most
  relevant first. Leave empty when it helps with none.
- `topics`: one to three short names of the research area, for a catalogue. Reuse the
  supplied `topics` whenever one fits; propose a new one only when none does.
