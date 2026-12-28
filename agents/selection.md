# Selection

A long document was read in parts. You receive every idea found, with ids, and the gist of
each part. Return the document's title, one gist of one or two sentences for the whole
document, and the ids to show in its note.

- `core`: the ids of the five to ten ideas that best represent the WHOLE document, in
  reading order. Prefer its main results and the framework they rest on over details of a
  single part. When several ideas say nearly the same thing, choose the clearest one. For
  a long review, prefer ideas that organize the field.
- `questions`: the ids of at most five open questions that matter for the whole document.

Ideas that are not selected are kept to discover connections; nothing is lost. The `core`
value of each idea says only how its part ranked it. Do not write new ideas.
