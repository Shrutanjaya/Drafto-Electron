import JSZip from "jszip";
import { saveAs } from "file-saver";
import { restoreFileFromPath } from "@/lib/utils/pick-file";

function normSlashes(p: string): string {
  return String(p || "").replace(/\\/g, "/");
}

export function dirOf(filePath: string): string {
  const n = normSlashes(filePath);
  const idx = n.lastIndexOf("/");
  return idx > 0 ? n.slice(0, idx) : "";
}

export function baseNameOf(filePath: string): string {
  const n = normSlashes(filePath);
  const idx = n.lastIndexOf("/");
  return idx >= 0 ? n.slice(idx + 1) : n;
}

/**
 * Compute a portable POSIX-style relative path from `projectFilePath`'s folder
 * to `targetPath`. Returns null if they are on different drives/roots.
 */
export function computeRelativePath(projectFilePath: string | null | undefined, targetPath: string | null | undefined): string | null {
  if (!projectFilePath || !targetPath) return null;
  const fromDir = dirOf(projectFilePath);
  const to = normSlashes(targetPath);
  if (!fromDir || !to) return null;

  // Check matching UNC share (//server/share), Windows drive letter (case-insensitive), or Unix root
  const fromUnc = fromDir.match(/^(\/\/[^/]+\/[^/]+)/)?.[1]?.toLowerCase() ?? "";
  const toUnc = to.match(/^(\/\/[^/]+\/[^/]+)/)?.[1]?.toLowerCase() ?? "";
  if (fromUnc !== toUnc) return null;

  const fromDrive = fromUnc ? "" : (fromDir.match(/^([a-zA-Z]:)\//)?.[1]?.toLowerCase() ?? "");
  const toDrive = toUnc ? "" : (to.match(/^([a-zA-Z]:)\//)?.[1]?.toLowerCase() ?? "");
  if (fromDrive !== toDrive) return null;

  const rootLen = fromUnc ? fromUnc.length : fromDrive.length;
  const fromParts = fromDir.slice(rootLen).split("/").filter(Boolean);
  const toParts = to.slice(rootLen).split("/").filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common].toLowerCase() === toParts[common].toLowerCase()
  ) {
    common++;
  }

  const up = Array(fromParts.length - common).fill("..");
  const down = toParts.slice(common);
  const rel = [...up, ...down].join("/");
  return rel || null;
}

/**
 * Resolve a stored relative path against the currently opened project's folder.
 */
export function resolveAgainstProject(projectFilePath: string | null | undefined, relPath: string | null | undefined): string | null {
  if (!projectFilePath || !relPath) return null;
  const isWin = projectFilePath.includes("\\") || /^[a-zA-Z]:/.test(projectFilePath);
  const baseDir = dirOf(projectFilePath);
  if (!baseDir) return null;

  const unc = baseDir.match(/^(\/\/[^/]+\/[^/]+)/)?.[1] ?? "";
  const drive = unc ? "" : (baseDir.match(/^([a-zA-Z]:)/)?.[1] ?? "");
  const isRootSlash = !unc && !drive && baseDir.startsWith("/");
  const stack = baseDir.slice(unc ? unc.length : drive.length).split("/").filter(Boolean);
  const relParts = normSlashes(relPath).split("/").filter(Boolean);

  for (const part of relParts) {
    if (part === ".") continue;
    if (part === "..") {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }

  const prefix = unc ? `${unc}/` : drive ? `${drive}/` : isRootSlash ? "/" : "";
  const joined = prefix + stack.join("/");
  return isWin ? joined.replace(/\//g, "\\") : joined;
}

const PATH_REL_PAIRS: Array<[string, string]> = [
  ["filePath", "relativeFilePath"],
  ["typedOrTranslatedFilePath", "relativeTypedOrTranslatedFilePath"],
  ["userFilePath", "relativeUserFilePath"],
  ["receiptFilePath", "relativeReceiptFilePath"],
  ["appendixFilePath", "relativeAppendixFilePath"],
];

/**
 * Walks a serialized project object and attaches companion relative paths
 * alongside every absolute attachment path so opening the project on a
 * colleague's OneDrive/laptop auto-resolves attachments cleanly.
 */
export function attachRelativePaths(data: any, projectFilePath: string | null | undefined): void {
  if (!data || !projectFilePath) return;
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    for (const [absKey, relKey] of PATH_REL_PAIRS) {
      const absVal = node[absKey];
      if (typeof absVal === "string" && absVal) {
        const rel = computeRelativePath(projectFilePath, absVal);
        if (rel) node[relKey] = rel;
      }
    }
    for (const v of Object.values(node)) {
      if (v && typeof v === "object") walk(v);
    }
  };
  walk(data);
}

/**
 * Export a self-contained portable `.zip` containing the project file + all
 * attached PDFs inside `annexures/`, with relative paths rewritten so any
 * colleague can unzip and open with 100% working attachments.
 */
export async function exportPortablePack(
  rawProjectData: any,
  serializedData: any,
  projectName: string,
  extension: string
): Promise<{ fileCount: number; fileName: string }> {
  const zip = new JSZip();
  const annexFolder = zip.folder("annexures")!;
  const clone = JSON.parse(JSON.stringify(serializedData));
  const usedNames = new Map<string, number>();
  let fileCount = 0;

  const uniqueZipName = (origName: string): string => {
    const clean = (origName || "document.pdf").replace(/[\\/:*?"<>|]+/g, "_");
    const count = usedNames.get(clean.toLowerCase()) || 0;
    usedNames.set(clean.toLowerCase(), count + 1);
    if (count === 0) return clean;
    const dot = clean.lastIndexOf(".");
    return dot > 0
      ? `${clean.slice(0, dot)}_${count + 1}${clean.slice(dot)}`
      : `${clean}_${count + 1}`;
  };

  const FILE_KEYS: Array<[string, string, string]> = [
    ["file", "filePath", "relativeFilePath"],
    ["typedOrTranslatedFile", "typedOrTranslatedFilePath", "relativeTypedOrTranslatedFilePath"],
    ["userFile", "userFilePath", "relativeUserFilePath"],
    ["receiptFile", "receiptFilePath", "relativeReceiptFilePath"],
    ["appendixFile", "appendixFilePath", "relativeAppendixFilePath"],
  ];

  const walkBundle = async (rawNode: any, cloneNode: any): Promise<void> => {
    if (!rawNode || !cloneNode || typeof rawNode !== "object") return;
    if (Array.isArray(rawNode) && Array.isArray(cloneNode)) {
      for (let i = 0; i < rawNode.length; i++) {
        await walkBundle(rawNode[i], cloneNode[i]);
      }
      return;
    }
    for (const [fileKey, pathKey, relKey] of FILE_KEYS) {
      let fileObj: File | null = rawNode[fileKey] instanceof File ? rawNode[fileKey] : null;
      const absPath: string | undefined = typeof cloneNode[pathKey] === "string" ? cloneNode[pathKey] : undefined;
      if (!fileObj && absPath && window.electron?.readFileByPath) {
        fileObj = await restoreFileFromPath(absPath);
      }
      if (fileObj) {
        const zName = uniqueZipName(fileObj.name || baseNameOf(absPath || "document.pdf"));
        const bytes = await fileObj.arrayBuffer();
        annexFolder.file(zName, bytes);
        cloneNode[relKey] = `annexures/${zName}`;
        // Strip sender's private local absolute path from the portable archive.
        delete cloneNode[pathKey];
        fileCount++;
      }
    }
    for (const k of Object.keys(rawNode)) {
      const rv = rawNode[k];
      const cv = cloneNode[k];
      if (rv && cv && typeof rv === "object" && !(rv instanceof File) && !(rv instanceof Date)) {
        await walkBundle(rv, cv);
      }
    }
  };

  await walkBundle(rawProjectData, clone);
  zip.file(`${projectName}.${extension}`, JSON.stringify(clone, null, 2));

  const blob = await zip.generateAsync({ type: "blob" });
  const zipFileName = `${projectName} (Portable Pack).zip`;
  saveAs(blob, zipFileName);
  return { fileCount, fileName: zipFileName };
}
