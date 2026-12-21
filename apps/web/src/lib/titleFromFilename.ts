// A document's title, taken from the name of the file it was made from (playbook #192). The Client Documents and
// Engineering upload forms used to make people type a title that was nearly always the file's own name. The title box
// now starts as the file name without its extension, until the person types something of their own.
// (The Bidding, Handover and Execution uploads already name a file by its own file name.)

/** "Rate analysis.xlsx" -> "Rate analysis". Only the LAST extension goes, a name with none is kept, and a name that is
 *  nothing but an extension (".gitignore") keeps its whole text rather than becoming empty. */
export function titleFromFilename(filename: string): string {
  const name = filename.trim()
  const stripped = name.replace(/\.[^./\\]+$/, '').trim()
  return stripped === '' ? name : stripped
}
