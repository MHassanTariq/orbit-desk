// Deletes a job's stored files once its application is submitted. Files are
// removed through the Storage API: deleting storage.objects rows with SQL
// would leave the files behind. Runs as the signed-in owner, so RLS applies.
// Database records (job, statuses, answers, history) are kept.
export interface CleanupDeps {
  // Entries directly under a path. Folders have a null id.
  list(path: string, offset: number): Promise<{ name: string; id: string | null }[]>;
  remove(paths: string[]): Promise<void>;
  // Which of these application ids are submitted, read fresh from the database.
  submitted(ids: string[]): Promise<string[]>;
}

export const PAGE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Files live at <owner>/<application>/<file>. Listing storage, not document
// rows, also catches uploads that never became a saved draft.
export async function deleteSubmittedFiles(owner: string, d: CleanupDeps): Promise<number> {
  if (!UUID.test(owner)) throw new Error("bad owner id");
  const ids: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await d.list(owner, offset);
    ids.push(...page.filter((x) => x.id === null && UUID.test(x.name)).map((x) => x.name));
    if (page.length < PAGE) break;
  }
  let deleted = 0;
  for (let i = 0; i < ids.length; i += PAGE) {
    const batch = ids.slice(i, i + PAGE);
    const submitted = new Set(await d.submitted(batch));
    for (const id of batch.filter((x) => submitted.has(x))) deleted += await emptyFolder(`${owner}/${id}`, d);
  }
  return deleted;
}

async function emptyFolder(folder: string, d: CleanupDeps): Promise<number> {
  let deleted = 0;
  let previous = "";
  for (;;) {
    // Always the first page: earlier files are gone after each delete.
    const files = (await d.list(folder, 0)).filter((x) => x.id !== null).map((x) => `${folder}/${x.name}`);
    if (!files.length) return deleted;
    // Storage can skip files it isn't allowed to delete without an error.
    if (files.join() === previous) throw new Error("Some files for submitted applications couldn't be deleted.");
    previous = files.join();
    await d.remove(files);
    deleted += files.length;
  }
}
