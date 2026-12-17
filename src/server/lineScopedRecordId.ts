/**
 * Ids like `v2drum-INQ26-00019-L3-v1` name a cable line by its line number. Line numbers are positions:
 * the Technical Office (and Sales) can reorder the cables of a version, so another line may later hold
 * number 3 and build the very same id. Such ids are unique in the database, so that second line would
 * fail to save. This keeps the familiar id whenever it is free and, only when it is already taken, adds
 * a short piece of the line's own id, which never changes and belongs to that line alone.
 */
export async function freeLineScopedId(base: string, lineId: string, taken: (id: string) => Promise<boolean>): Promise<string> {
  if (!(await taken(base))) return base;
  return `${base}-${lineId.slice(-8)}`;
}
