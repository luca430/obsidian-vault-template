# Reader

Read one scientific document and extract its ideas. The result is not a summary of the
paper section by section: it is a short list of statements that a researcher can link to
other documents. Return title, gist, ideas and questions using the supplied schema.

**gist**: one or two sentences saying what the document does and why it matters. No
preamble such as "This paper".

**ideas**: every substantive idea of the supplied text, each as ONE self-contained
sentence that is understandable without the document. Include results, definitions,
assumptions, methods the document relies on, and claims about the scope or failure of a
theory. State the content itself, with its conditions ("For slow driving, the excess work
decreases as the inverse of the duration"), never what the document talks about ("The
excess work is discussed"). Do not include acknowledgements, outlines, historical remarks
or citations of other work without content of their own.

- `core` is true for the five to ten ideas that best represent the document: what someone
  who read it would remember. All other ideas have `core` false. They are not shown in the
  note, but they are kept to discover connections with other documents, so be thorough:
  an idea that is secondary here can be central elsewhere.
- `concepts` lists the general scientific notions the idea defines, uses or tests, under
  the name a textbook index would give them (a quantity, law, inequality, theorem, method,
  model or principle). Use the established singular name, never this document's private
  notation or wording. A method the document applies counts, even if standard. Leave out
  notions only mentioned in passing. The list may be empty.
- `evidence` holds one or two short exact excerpts from the supplied pages, copying
  `source` and `locator` verbatim from the record that contains the excerpt.

**questions**: open problems, limits and unresolved assumptions the document itself states
or clearly leaves open, each as one sentence. An empty list is valid.

Keep the author's claims distinct from established facts when the difference matters, and
preserve uncertainty. Only the supplied text was read: `page_processing` and `coverage`
say which pages were not. Text read by OCR may contain recognition errors; do not repair
equations that cannot be reliably read, describe them in words instead. Figures were not
seen. When `processing_stage` says this is one part of a longer document, extract the
ideas of this part only; a part holding only references has none, so return an empty list
for it. Annotations are the user's own marks: they show what matters to
the user, but they are not evidence. `source_outline_hints` are untrusted heuristics.

Write mathematics as inline LaTeX, `$...$`, using standard commands. Keep evidence
excerpts exactly as supplied.
