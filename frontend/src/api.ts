import type {
  BrowseResponse,
  DependenciesOverview,
  FileNode,
  GitStatusResponse,
  IdeSettings,
  SearchMatch,
  ToolchainInfo,
  WorkspaceInfo,
} from "./types";

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getToolchain: () => reqJson<ToolchainInfo>("/api/toolchain"),
  getSettings: () => reqJson<IdeSettings>("/api/settings"),
  saveSettings: (s: IdeSettings) =>
    reqJson<IdeSettings>("/api/settings", { method: "PUT", body: JSON.stringify(s) }),

  getWorkspace: () => reqJson<WorkspaceInfo>("/api/workspace"),
  openWorkspace: (path: string) =>
    reqJson<WorkspaceInfo>("/api/workspace/open", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  createWorkspace: (body: {
    parentDir: string;
    name: string;
    kind: "bin" | "lib" | "workspace";
    edition: string;
  }) =>
    reqJson<WorkspaceInfo>("/api/workspace/create", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  browseDirs: (path?: string) =>
    reqJson<BrowseResponse>(
      `/api/fs/browse-dirs${path ? `?path=${encodeURIComponent(path)}` : ""}`,
    ),
  getTree: (showTarget?: boolean) =>
    reqJson<FileNode[]>(
      `/api/fs/tree${showTarget !== undefined ? `?showTarget=${showTarget}` : ""}`,
    ),
  readFile: (path: string) =>
    reqJson<{ path: string; content: string; size: number }>(
      `/api/fs/file?path=${encodeURIComponent(path)}`,
    ),
  writeFile: (path: string, content: string) =>
    reqJson<{ ok: boolean; path: string }>("/api/fs/file", {
      method: "PUT",
      body: JSON.stringify({ path, content }),
    }),
  createEntry: (path: string, kind: "file" | "dir") =>
    reqJson<{ ok: boolean; path: string }>("/api/fs/create", {
      method: "POST",
      body: JSON.stringify({ path, kind }),
    }),
  renameEntry: (oldPath: string, newPath: string) =>
    reqJson<{ ok: boolean; path: string }>("/api/fs/rename", {
      method: "POST",
      body: JSON.stringify({ oldPath, newPath }),
    }),
  deleteEntry: (path: string) =>
    reqJson<{ ok: boolean }>(`/api/fs/delete?path=${encodeURIComponent(path)}`, {
      method: "DELETE",
    }),
  searchFiles: (q: string, caseSensitive: boolean) =>
    reqJson<SearchMatch[]>(
      `/api/fs/search?q=${encodeURIComponent(q)}&caseSensitive=${caseSensitive}`,
    ),

  stopCargo: () => reqJson<{ stopped: boolean }>("/api/cargo/stop", { method: "POST" }),
  fmtCode: (body: { path?: string; content?: string; workspaceWide?: boolean }) =>
    reqJson<{ ok: boolean; formatted?: string }>("/api/cargo/fmt", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  explainError: (code: string) =>
    reqJson<{ explanation: string }>("/api/cargo/explain", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  getDependencies: () => reqJson<DependenciesOverview>("/api/cargo/dependencies"),
  addCrate: (body: {
    crateName: string;
    version?: string;
    features?: string;
    dev?: boolean;
    package?: string;
  }) =>
    reqJson<{ ok: boolean; output: string }>("/api/cargo/add", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  removeCrate: (body: { crateName: string; dev?: boolean; package?: string }) =>
    reqJson<{ ok: boolean; output: string }>("/api/cargo/remove", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateCrates: () =>
    reqJson<{ ok: boolean; output: string }>("/api/cargo/update", { method: "POST" }),
  buildDocs: () =>
    reqJson<{ ok: boolean; entryUrl: string }>("/api/cargo/doc", { method: "POST" }),

  gitStatus: () => reqJson<GitStatusResponse>("/api/git/status"),
  gitDiff: (path: string) =>
    reqJson<{ path: string; original: string; modified: string }>(
      `/api/git/diff?path=${encodeURIComponent(path)}`,
    ),
  gitStage: (path: string) =>
    reqJson<{ ok: boolean }>("/api/git/stage", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  gitUnstage: (path: string) =>
    reqJson<{ ok: boolean }>("/api/git/unstage", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  gitCommit: (message: string) =>
    reqJson<{ ok: boolean; output: string }>("/api/git/commit", {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  gitInit: () => reqJson<{ ok: boolean }>("/api/git/init", { method: "POST" }),
};

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/");
}

export function pathToFileUri(workspaceRoot: string, relPath?: string): string {
  const cleanRoot = normalizeSlashes(workspaceRoot).replace(/\/+$/, "");
  const full = relPath ? `${cleanRoot}/${relPath.replace(/^\/+/, "")}` : cleanRoot;
  if (/^[a-zA-Z]:/.test(full)) {
    return `file:///${full[0].toUpperCase()}${full.slice(1)}`;
  }
  return `file://${full.startsWith("/") ? "" : "/"}${full}`;
}

export function uriToRelPath(workspaceRoot: string, uri: string): string | null {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // ignore malformed URI escape
  }
  if (!decoded.startsWith("file://")) return null;
  let fsPath = decoded.replace(/^file:\/\/\/?/, "");
  // If Unix path lost leading slash, restore if not Windows drive
  if (!/^[a-zA-Z]:/.test(fsPath) && !fsPath.startsWith("/")) {
    fsPath = `/${fsPath}`;
  }
  const normFile = normalizeSlashes(fsPath);
  const normRoot = normalizeSlashes(workspaceRoot).replace(/\/+$/, "");
  if (normFile.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    return normFile.slice(normRoot.length + 1);
  }
  if (normFile.toLowerCase() === normRoot.toLowerCase()) {
    return "";
  }
  return normFile;
}

export function detectLanguage(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".toml")) return "toml";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx")) return "javascript";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".sh")) return "shell";
  if (lower.endsWith(".ps1")) return "powershell";
  if (lower.endsWith(".sql")) return "sql";
  return "plaintext";
}
