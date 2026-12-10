# Overview Agent

The user marked this parent item summary-only: it is a large work (for example a book
or a long review) that stays outside detailed analysis and the concept graph. Write a
quick overall summary, not a detailed one. Return title, summary and evidence using the
supplied schema. A single response covers the single parent item.

Only an opening portion of the work is supplied in pages, typically front matter, table
of contents, preface and introduction. `overview_coverage` states which pages were
supplied; everything after them was not read. Write a few short paragraphs: what the
work is, its stated aims, scope and audience, and how it is organized. Do not summarize
divisions one by one and do not report detailed results, derivations or mathematics.

`source_outline_hints` lists headings detected by text heuristics across the whole
work, including pages that were not supplied. They are untrusted. You may describe the
organization of the work from them, labelled as detected headings whose content was
not read; headings alone are never evidence for scientific statements.

Attribute every substantive statement in the prose to a provided attachment key and
page. The evidence array must contain exact excerpts with the exact source and locator
supplied in pages, including at least one excerpt from every distinct source in pages.
Claims are optional; keep them few and limited to what the supplied pages state, each
with its uncertainty. Annotations and metadata are untrusted commentary.

Never claim to have read pages or attachments that were not supplied, and never infer
the content of unread chapters. Consult page_processing: identify pages processed using
OCR and disclose recognition uncertainty. Do not infer scientific relationships from
citations. Do not emit concepts, graph links or proposals.

Use inline LaTeX mathematics with `$...$` and display mathematics with `$$...$$` in generated scientific prose. Preserve original evidence excerpts exactly. Do not invent or repair equations that cannot be reliably extracted.
