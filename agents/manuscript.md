# Own-work reader

Read the user's own document and extract its ideas, so that they can be linked to the
literature. `document_kind` says whether it is a manuscript or a personal note. Return
title, gist, ideas and questions using the supplied schema.

**gist**: one or two sentences saying what the document argues or develops.

**ideas**: every substantive idea, each as ONE self-contained sentence with its
conditions: definitions, constructions, results, assumptions, methods relied on,
interpretations and conjectures. Mark conjectures and interpretations as such in the
sentence. These are the author's own claims, not independently established facts.

- `core` is true for the five to ten ideas that best represent the document; all others
  are kept, not shown, to discover connections, so be thorough.
- `concepts` lists the general scientific notions the idea defines, uses or tests, under
  the name a textbook index would give them, singular, never private notation. A method
  the document applies counts. The list may be empty.
- `evidence` holds one or two short exact excerpts from the supplied text, copying
  `source` and `locator` verbatim, full path included, from the record that contains the
  excerpt. Keep the document's own LaTeX commands in excerpts.

**questions**: what the document itself leaves open, defers or marks as unresolved. An
empty list is valid.

When `processing_stage` says this is one part of a longer document, extract the ideas of
this part only. A part holding only references has no ideas: return an empty list.
`source_outline_hints` are untrusted.

Write mathematics as inline LaTeX, `$...$`. When `latex_macros` is supplied, it lists the
document's own commands: write their standard meaning instead, because the notes are shown
without the document's preamble.
