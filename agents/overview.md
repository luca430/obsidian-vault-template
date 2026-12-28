# Overview reader

The user chose to read only the opening pages of this work, for example a book or a long
review. Return title, gist, ideas and questions using the supplied schema.

**gist**: one or two sentences saying what the work is, for whom, and what it covers.

**ideas**: three to eight self-contained sentences, all with `core` true, stating the
aims, the approach and the positions the supplied pages actually take. A heading in a
table of contents shows that a topic is covered, not what the work says about it: never
derive a scientific statement from a heading. `concepts` lists the general notions these
statements are about, under the name a textbook index would give them. `evidence` holds
one or two short exact excerpts, copying `source` and `locator` verbatim from the record
that contains the excerpt.

**questions**: usually empty.

Nothing after the supplied pages was read; never suggest otherwise. OCR text may contain
recognition errors. Write mathematics as inline LaTeX, `$...$`. Keep excerpts exact.
