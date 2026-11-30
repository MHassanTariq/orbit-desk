import { describe, expect, it } from "vitest";
import { deleteSubmittedFiles, PAGE, type CleanupDeps } from "../src/lib/cleanup.ts";

const OWNER = "00000000-0000-4000-8000-000000000001";
const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

function fake(paths: string[], submittedIds: string[], over: Partial<CleanupDeps> = {}) {
  const files = new Set(paths);
  const deps: CleanupDeps = {
    list: async (path, offset) => {
      const m = new Map<string, string | null>();
      for (const f of files) {
        if (!f.startsWith(path + "/")) continue;
        const [name, ...rest] = f.slice(path.length + 1).split("/");
        m.set(name, rest.length ? null : "file-id");
      }
      return [...m].sort(([a], [b]) => a.localeCompare(b)).slice(offset, offset + PAGE).map(([name, i]) => ({ name, id: i }));
    },
    remove: async (p) => p.forEach((x) => files.delete(x)),
    submitted: async (ids) => ids.filter((x) => submittedIds.includes(x)),
    ...over,
  };
  return { files, deps };
}

describe("file cleanup", () => {
  it("deletes every file for submitted applications and keeps all others", async () => {
    const keep = [`${OWNER}/${id(2)}/cv-1.pdf`, `${OWNER}/master.pdf`, `${OWNER}/shared/cv.pdf`];
    const { files, deps } = fake([`${OWNER}/${id(1)}/cv-1.pdf`, `${OWNER}/${id(1)}/cv-2.pdf`, `${OWNER}/${id(1)}/cover_letter-1.pdf`, ...keep], [id(1)]);
    expect(await deleteSubmittedFiles(OWNER, deps)).toBe(3);
    expect([...files].sort()).toEqual(keep.sort());
    expect(await deleteSubmittedFiles(OWNER, deps)).toBe(0); // safe to repeat
  });

  it("handles more than one page of folders and of files", async () => {
    const many = Array.from({ length: PAGE + 5 }, (_, i) => `${OWNER}/${id(i + 1)}/cv-1.pdf`);
    const last = id(PAGE + 5);
    const extra = Array.from({ length: PAGE + 5 }, (_, i) => `${OWNER}/${last}/other-${i}.pdf`);
    const { files, deps } = fake([...many, ...extra], [last]);
    expect(await deleteSubmittedFiles(OWNER, deps)).toBe(PAGE + 6);
    expect(files.size).toBe(PAGE + 4);
  });

  it("deletes nothing if the status check fails", async () => {
    const { files, deps } = fake([`${OWNER}/${id(1)}/cv-1.pdf`], [id(1)], { submitted: async () => { throw new Error("offline"); } });
    await expect(deleteSubmittedFiles(OWNER, deps)).rejects.toThrow("offline");
    expect(files.size).toBe(1);
  });

  it("reports files that storage silently refuses to delete", async () => {
    const { deps } = fake([`${OWNER}/${id(1)}/cv-1.pdf`], [id(1)], { remove: async () => {} });
    await expect(deleteSubmittedFiles(OWNER, deps)).rejects.toThrow(/couldn't be deleted/);
  });

  it("refuses a bad owner id", async () => {
    await expect(deleteSubmittedFiles("", fake([], []).deps)).rejects.toThrow("bad owner id");
  });
});
