// Where `$…$` is a formula: one rule for the editor (languages/markdown/
// syntax.js), the export (inlineRules.js) and the blog sync (foldMarkdown.js).
//
// The next $ closes it, with no backslash before it and no $ after it, unless
// that $ looks like the start of another formula: a space, an opening bracket
// or quote, or a dash before it, and something other than a space or closing
// punctuation after it. So in `$F(0)=0. If $x$ grows`, where the first formula
// is not closed yet, the first $ is text and `$x$` is still a formula. A space
// on both sides still closes (`$ x $ is`), as it does while `$x + $` is typed.
export const INLINE_MATH = /^\$([^$]*?[^$\\])(?!(?<=[\s(["“‘—–])\$[^\s$.,;:!?)\]}"”’])\$(?!\$)/
