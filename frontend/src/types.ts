export type ThemeId = "dark-pro" | "zed-minimal" | "rustacean" | "high-contrast" | "light";

export interface IdeSettings {
  theme: ThemeId;
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: "off" | "on";
  minimap: boolean;
  inlayHints: boolean;
  vimMode: boolean;
  autoSave: boolean;
  autoSaveDelayMs: number;
  formatOnSave: boolean;
  clippyOnSave: boolean;
  inlineErrorLens: boolean;
  defaultProfile: "debug" | "release";
  customRustflags: string;
  cargoFeatures: string;
  allFeatures: boolean;
  rustAnalyzerPath: string;
  showTargetDir: boolean;
  recentWorkspaces: string[];
  lastWorkspace: string | null;
}

export interface FileNode {
  name: string;
  path: string;
  kind: "dir" | "file";
  size: number;
  extension: string;
  children?: FileNode[];
}

export interface CargoTargetInfo {
  name: string;
  kind: string[];
  srcPath: string;
}

export interface CargoDepInfo {
  name: string;
  req: string;
  kind: string | null;
}

export interface CargoPackageInfo {
  name: string;
  version: string;
  edition: string;
  manifestPath: string;
  targets: CargoTargetInfo[];
  dependencies: CargoDepInfo[];
}

export interface WorkspaceInfo {
  path: string;
  name: string;
  isCargoWorkspace: boolean;
  isGitRepo: boolean;
  packages: CargoPackageInfo[];
  recentWorkspaces: string[];
  metadataError: string | null;
}

export interface ToolchainInfo {
  rustcVersion: string;
  cargoVersion: string;
  rustAnalyzerVersion: string;
  hasClippy: boolean;
  hasRustfmt: boolean;
  hasMiri: boolean;
  hasMsvcLinker: boolean;
  linkerSource: string;
  installedTargets: string[];
  toolchains: string[];
}

export interface DiagnosticItem {
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  severity: string;
  code: string | null;
  message: string;
  rendered: string;
  label: string | null;
  suggestedReplacement: string | null;
  source?: "rustc" | "rust-analyzer";
}

export interface TestResultItem {
  name: string;
  status: "ok" | "failed" | "ignored";
}

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
}

export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
}

export interface GitStatusResponse {
  isRepo: boolean;
  branch: string;
  changes: GitFileChange[];
}

export interface DirectDependency {
  package: string;
  manifestPath: string;
  name: string;
  spec: string;
  section: string;
}

export interface DepGraphNode {
  id: string;
  name: string;
  version: string;
  isWorkspaceMember: boolean;
  dependencies: string[];
}

export interface DependenciesOverview {
  direct: DirectDependency[];
  graph: DepGraphNode[];
  treeText: string;
}

export interface DirEntryItem {
  name: string;
  path: string;
  isCargo: boolean;
}

export interface BrowseResponse {
  current: string;
  parent: string | null;
  dirs: DirEntryItem[];
  shortcuts: DirEntryItem[];
}

export interface OpenTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  dirty: boolean;
  language: string;
  jumpTo?: { line: number; column: number; nonce: number };
}

export interface MacroExpansionResult {
  name: string;
  expansion: string;
}

export interface LspSymbol {
  name: string;
  kind: number;
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  selectionRange: { start: { line: number; character: number }; end: { line: number; character: number } };
  children?: LspSymbol[];
}
