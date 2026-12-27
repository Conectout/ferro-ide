import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import { initVimMode } from "monaco-vim";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Columns,
  Command,
  Download,
  FileCode,
  FilePlus,
  FlaskConical,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Hammer,
  Layers,
  ListTree,
  Package,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal as TerminalIcon,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { api, detectLanguage, pathToFileUri, uriToRelPath } from "./api";
import { RustLspClient } from "./lspClient";
import { getMonacoThemeName, registerRustLspProviders } from "./monacoSetup";
import { AnsiOutput } from "./components/AnsiOutput";
import { CargoPanel } from "./components/CargoPanel";
import { DependencyGraph } from "./components/DependencyGraph";
import { FileTree } from "./components/FileTree";
import {
  CommandPaletteModal,
  ExplainErrorModal,
  NewProjectModal,
  OpenWorkspaceModal,
  SettingsModal,
  type PaletteCommand,
} from "./components/Modals";
import { TerminalPanel } from "./components/TerminalPanel";
import type {
  DependenciesOverview,
  DiagnosticItem,
  FileNode,
  GitStatusResponse,
  IdeSettings,
  LspSymbol,
  MacroExpansionResult,
  OpenTab,
  SearchMatch,
  TestResultItem,
  ToolchainInfo,
  WorkspaceInfo,
} from "./types";

type SidebarTab = "explorer" | "search" | "cargo" | "tests" | "git" | "tools";
type BottomTab = "output" | "problems" | "terminal" | "macro" | "graph";

const DEFAULT_SETTINGS: IdeSettings = {
  theme: "dark-pro",
  fontSize: 14,
  fontFamily: "'JetBrains Mono', Consolas, 'Courier New', monospace",
  tabSize: 4,
  insertSpaces: true,
  wordWrap: "off",
  minimap: true,
  inlayHints: true,
  vimMode: false,
  autoSave: true,
  autoSaveDelayMs: 1200,
  formatOnSave: true,
  clippyOnSave: true,
  inlineErrorLens: true,
  defaultProfile: "debug",
  customRustflags: "",
  cargoFeatures: "",
  allFeatures: false,
  rustAnalyzerPath: "rust-analyzer",
  showTargetDir: false,
  recentWorkspaces: [],
  lastWorkspace: null,
};

function flattenFiles(nodes: FileNode[]): string[] {
  const res: string[] = [];
  for (const n of nodes) {
    if (n.kind === "file") res.push(n.path);
    if (n.children) res.push(...flattenFiles(n.children));
  }
  return res;
}

function formatSymbolKind(kind: number): string {
  switch (kind) {
    case 2:
      return "mod";
    case 5:
      return "class";
    case 6:
      return "method";
    case 10:
      return "enum";
    case 11:
      return "trait";
    case 12:
      return "fn";
    case 13:
      return "const";
    case 23:
      return "struct";
    default:
      return "sym";
  }
}

export default function App() {
  const [settings, setSettings] = useState<IdeSettings>(DEFAULT_SETTINGS);
  const [toolchain, setToolchain] = useState<ToolchainInfo | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [tree, setTree] = useState<FileNode[]>([]);
  const [deps, setDeps] = useState<DependenciesOverview | null>(null);
  const [gitStatus, setGitStatus] = useState<GitStatusResponse | null>(null);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("explorer");
  const [sidebarWidth, setSidebarWidth] = useState(268);
  const [bottomTab, setBottomTab] = useState<BottomTab>("output");
  const [bottomHeight, setBottomHeight] = useState(245);

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [splitTabPath, setSplitTabPath] = useState<string | null>(null);
  const [diffTab, setDiffTab] = useState<{ path: string; original: string; modified: string } | null>(null);
  const [docsUrl, setDocsUrl] = useState<string | null>(null);

  const [selectedPackage, setSelectedPackage] = useState<string>("");
  const [selectedBin, setSelectedBin] = useState<string>("");
  const [profile, setProfile] = useState<"debug" | "release">("debug");
  const [targetTriple, setTargetTriple] = useState<string>("");
  const [runArgs, setRunArgs] = useState<string>("");

  const [cargoRunning, setCargoRunning] = useState(false);
  const [exportingExe, setExportingExe] = useState(false);
  const [cargoOutput, setCargoOutput] = useState<string[]>([]);
  const [cargoDiagnostics, setCargoDiagnostics] = useState<DiagnosticItem[]>([]);
  const [lspDiagnostics, setLspDiagnostics] = useState<Record<string, DiagnosticItem[]>>({});
  const [testResults, setTestResults] = useState<TestResultItem[]>([]);
  const [macroResult, setMacroResult] = useState<MacroExpansionResult | null>(null);
  const [symbols, setSymbols] = useState<LspSymbol[]>([]);

  const [lspState, setLspState] = useState<"connecting" | "indexing" | "ready" | "error" | "stopped">("connecting");
  const [lspMessage, setLspMessage] = useState("Starting rust-analyzer...");
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const [toast, setToast] = useState<string | null>(null);

  // Sidebar search & git
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCase, setSearchCase] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [commitMsg, setCommitMsg] = useState("");
  const [explainCodeInput, setExplainCodeInput] = useState("");
  const [explainModal, setExplainModal] = useState<{ code: string | null; text: string }>({
    code: null,
    text: "",
  });

  // Modals
  const [openWsModal, setOpenWsModal] = useState(false);
  const [newProjModal, setNewProjModal] = useState(false);
  const [settingsModal, setSettingsModal] = useState(false);
  const [paletteModal, setPaletteModal] = useState<{ open: boolean; mode: "commands" | "files" }>({
    open: false,
    mode: "commands",
  });

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const vimAdapterRef = useRef<ReturnType<typeof initVimMode> | null>(null);
  const vimStatusRef = useRef<HTMLDivElement | null>(null);
  const lensCollectionRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const lspRef = useRef<RustLspClient | null>(null);
  const cargoWsRef = useRef<WebSocket | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const workspaceRef = useRef<WorkspaceInfo | null>(null);
  const tabsRef = useRef<OpenTab[]>([]);
  const settingsRef = useRef<IdeSettings>(settings);

  workspaceRef.current = workspace;
  tabsRef.current = tabs;
  settingsRef.current = settings;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3500);
  }, []);

  // Apply theme to document root
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
    monaco.editor.setTheme(getMonacoThemeName(settings.theme));
  }, [settings.theme]);

  // Flatten all diagnostics from rust-analyzer + cargo check/clippy
  const allDiagnostics = useMemo(() => {
    const map = new Map<string, DiagnosticItem>();
    for (const items of Object.values(lspDiagnostics)) {
      for (const d of items) {
        const key = `${d.file}:${d.line}:${d.column}:${d.message}`;
        map.set(key, d);
      }
    }
    for (const d of cargoDiagnostics) {
      const key = `${d.file}:${d.line}:${d.column}:${d.message}`;
      map.set(key, { ...d, source: "rustc" });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
      return a.file.localeCompare(b.file) || a.line - b.line;
    });
  }, [lspDiagnostics, cargoDiagnostics]);

  const errorCount = useMemo(
    () => allDiagnostics.filter((d) => d.severity === "error").length,
    [allDiagnostics],
  );
  const warningCount = useMemo(
    () => allDiagnostics.filter((d) => d.severity === "warning").length,
    [allDiagnostics],
  );

  // Sync Monaco markers & inline error lens
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    const byFile = new Map<string, DiagnosticItem[]>();
    for (const d of allDiagnostics) {
      const list = byFile.get(d.file) || [];
      list.push(d);
      byFile.set(d.file, list);
    }

    for (const model of monaco.editor.getModels()) {
      const rel = uriToRelPath(ws.path, model.uri.toString());
      if (!rel) continue;
      const items = byFile.get(rel) || [];
      monaco.editor.setModelMarkers(
        model,
        "ferro-rust",
        items.map((d) => ({
          startLineNumber: Math.max(1, d.line),
          startColumn: Math.max(1, d.column),
          endLineNumber: Math.max(1, d.endLine || d.line),
          endColumn: Math.max(2, d.endColumn || d.column + 1),
          message: d.code ? `[${d.code}] ${d.message}` : d.message,
          severity:
            d.severity === "error"
              ? monaco.MarkerSeverity.Error
              : d.severity === "warning"
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
        })),
      );
    }

    // Inline error lens on active editor
    const ed = editorRef.current;
    if (ed && activeTabPath && !activeTabPath.startsWith("diff::") && !activeTabPath.startsWith("docs::")) {
      if (!lensCollectionRef.current) {
        lensCollectionRef.current = ed.createDecorationsCollection([]);
      }
      if (!settings.inlineErrorLens) {
        lensCollectionRef.current.set([]);
      } else {
        const items = byFile.get(activeTabPath) || [];
        const perLine = new Map<number, DiagnosticItem>();
        for (const it of items) {
          const existing = perLine.get(it.line);
          if (!existing || (existing.severity !== "error" && it.severity === "error")) {
            perLine.set(it.line, it);
          }
        }
        const decos: monaco.editor.IModelDeltaDecoration[] = Array.from(perLine.values()).map((it) => ({
          range: new monaco.Range(it.line, 1, it.line, 1),
          options: {
            isWholeLine: true,
            after: {
              content: `   ${it.severity === "error" ? "✖" : "⚠"} ${it.code ? `[${it.code}] ` : ""}${it.message.split("\n")[0]}`,
              inlineClassName: it.severity === "error" ? "ferro-lens-error" : "ferro-lens-warn",
            },
          },
        }));
        lensCollectionRef.current.set(decos);
      }
    }
  }, [allDiagnostics, activeTabPath, settings.inlineErrorLens]);

  const refreshTreeAndGit = useCallback(async (showTarget?: boolean) => {
    const [t, g, d] = await Promise.all([
      api.getTree(showTarget),
      api.gitStatus(),
      api.getDependencies().catch(() => null),
    ]);
    setTree(t);
    setGitStatus(g);
    if (d) setDeps(d);
  }, []);

  const openFile = useCallback(
    async (relPath: string, line?: number, column?: number) => {
      const cleanPath = relPath.replace(/\\/g, "/");
      setDiffTab(null);
      setDocsUrl(null);
      const existing = tabsRef.current.find((t) => t.path === cleanPath);
      if (existing) {
        if (line !== undefined) {
          setTabs((prev) =>
            prev.map((t) =>
              t.path === cleanPath
                ? { ...t, jumpTo: { line, column: column || 1, nonce: Date.now() } }
                : t,
            ),
          );
        }
        setActiveTabPath(cleanPath);
        return;
      }

      try {
        const res = await api.readFile(cleanPath);
        const lang = detectLanguage(cleanPath);
        const name = cleanPath.split("/").pop() || cleanPath;
        const newTab: OpenTab = {
          path: cleanPath,
          name,
          content: res.content,
          savedContent: res.content,
          dirty: false,
          language: lang,
          jumpTo: line ? { line, column: column || 1, nonce: Date.now() } : undefined,
        };
        setTabs((prev) => [...prev, newTab]);
        setActiveTabPath(cleanPath);

        if (workspaceRef.current) {
          const uri = monaco.Uri.parse(pathToFileUri(workspaceRef.current.path, cleanPath));
          if (!monaco.editor.getModel(uri)) {
            monaco.editor.createModel(res.content, lang, uri);
          }
          lspRef.current?.didOpen(cleanPath, res.content, lang);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : `Failed to open ${cleanPath}`);
      }
    },
    [notify],
  );

  // Connect Cargo WebSocket
  const ensureCargoWs = useCallback(() => {
    if (cargoWsRef.current && cargoWsRef.current.readyState === WebSocket.OPEN) {
      return cargoWsRef.current;
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/cargo`);
    ws.onmessage = (evt) => {
      if (typeof evt.data !== "string") return;
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === "started") {
          setCargoRunning(true);
          setCargoOutput((prev) => [
            ...prev,
            `\x1b[36m▶ ${msg.command}\x1b[0m`,
          ]);
          if (msg.action === "check" || msg.action === "clippy" || msg.action === "build") {
            setCargoDiagnostics([]);
          }
          if (msg.action === "test") {
            setTestResults([]);
          }
        } else if (msg.type === "output") {
          setCargoOutput((prev) => [...prev.slice(-1800), String(msg.line)]);
        } else if (msg.type === "diagnostic") {
          setCargoDiagnostics((prev) => [...prev, msg.diagnostic]);
        } else if (msg.type === "testResult") {
          setTestResults((prev) => [...prev, msg.test]);
        } else if (msg.type === "finished") {
          setCargoRunning(false);
          const ok = msg.code === 0;
          setCargoOutput((prev) => [
            ...prev,
            ok
              ? `\x1b[32m✓ Finished in ${msg.durationMs}ms (exit code 0)\x1b[0m`
              : `\x1b[31m✖ Exited with code ${msg.code} (${msg.durationMs}ms)\x1b[0m`,
          ]);
          refreshTreeAndGit(settingsRef.current.showTargetDir);
        }
      } catch {
        // ignore malformed cargo msg
      }
    };
    cargoWsRef.current = ws;
    return ws;
  }, [refreshTreeAndGit]);

  const handleDownloadExe = useCallback(async () => {
    setExportingExe(true);
    notify("Building release .exe...");
    try {
      const params = new URLSearchParams();
      if (selectedPackage) params.set("package", selectedPackage);
      if (selectedBin) params.set("bin", selectedBin);
      params.set("release", "true");
      const res = await fetch(`/api/cargo/download-exe?${params.toString()}`);
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || `HTTP ${res.status}`);
      }
      const disp = res.headers.get("Content-Disposition") || "";
      const m = /filename="([^"]+)"/.exec(disp);
      const filename = m?.[1] || `${selectedBin || selectedPackage || "app"}.exe`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Downloaded ${filename}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to build .exe");
    } finally {
      setExportingExe(false);
    }
  }, [notify, selectedBin, selectedPackage]);

  const runCargoAction = useCallback(
    (action: string, overrides?: { package?: string; testFilter?: string; customCommand?: string }) => {
      const ws = ensureCargoWs();
      const sendPayload = () => {
        setBottomTab("output");
        setCargoOutput([]);
        const args = runArgs.trim() ? runArgs.trim().split(/\s+/) : undefined;
        const pkg = overrides?.package !== undefined ? overrides.package : selectedPackage;
        ws.send(
          JSON.stringify({
            action,
            package: pkg || undefined,
            bin: selectedBin || undefined,
            release: profile === "release",
            target: targetTriple || undefined,
            features: settingsRef.current.cargoFeatures || undefined,
            allFeatures: settingsRef.current.allFeatures,
            testFilter: overrides?.testFilter,
            args,
            rustflags: settingsRef.current.customRustflags || undefined,
            customCommand: overrides?.customCommand,
          }),
        );
      };
      if (ws.readyState === WebSocket.OPEN) {
        sendPayload();
      } else {
        ws.addEventListener("open", sendPayload, { once: true });
      }
    },
    [ensureCargoWs, profile, runArgs, selectedBin, selectedPackage, targetTriple],
  );

  // Save & optionally Format + Clippy
  const saveFile = useCallback(
    async (path: string, explicitSave = true) => {
      const tab = tabsRef.current.find((t) => t.path === path);
      if (!tab) return;
      let contentToSave = tab.content;

      if (explicitSave && settingsRef.current.formatOnSave && path.endsWith(".rs")) {
        try {
          const fmt = await api.fmtCode({ path, content: contentToSave });
          if (fmt.formatted !== undefined && fmt.formatted !== contentToSave) {
            contentToSave = fmt.formatted;
            const ws = workspaceRef.current;
            if (ws) {
              const model = monaco.editor.getModel(monaco.Uri.parse(pathToFileUri(ws.path, path)));
              if (model && model.getValue() !== contentToSave) {
                model.setValue(contentToSave);
              }
            }
          }
        } catch {
          // keep user content if syntax error prevents rustfmt
        }
      }

      await api.writeFile(path, contentToSave);
      setTabs((prev) =>
        prev.map((t) =>
          t.path === path
            ? { ...t, content: contentToSave, savedContent: contentToSave, dirty: false }
            : t,
        ),
      );
      lspRef.current?.didSave(path, contentToSave);
      api.gitStatus().then(setGitStatus).catch(() => {});

      if (explicitSave && settingsRef.current.clippyOnSave && path.endsWith(".rs")) {
        runCargoAction("clippy");
      }
    },
    [runCargoAction],
  );

  const connectLspForWorkspace = useCallback(
    (wsInfo: WorkspaceInfo) => {
      lspRef.current?.disconnect();
      setLspDiagnostics({});
      setCargoDiagnostics([]);

      const client = new RustLspClient({
        onStatus: (st, message) => {
          setLspState(st);
          if (message) setLspMessage(message);
        },
        onDiagnostics: (rel, items) => {
          setLspDiagnostics((prev) => ({ ...prev, [rel]: items }));
        },
        onLog: () => {},
      });

      lspRef.current = client;
      client.connect(wsInfo.path);
    },
    [],
  );

  // Register Monaco LSP providers once
  useEffect(() => {
    const proxyClient = {
      isReady: () => lspRef.current?.isReady() ?? false,
      completion: (r: string, l: number, c: number) => lspRef.current!.completion(r, l, c),
      hover: (r: string, l: number, c: number) => lspRef.current!.hover(r, l, c),
      definition: (r: string, l: number, c: number) => lspRef.current!.definition(r, l, c),
      references: (r: string, l: number, c: number) => lspRef.current!.references(r, l, c),
      rename: (r: string, l: number, c: number, n: string) => lspRef.current!.rename(r, l, c, n),
      codeAction: (r: string, sl: number, sc: number, el: number, ec: number) =>
        lspRef.current!.codeAction(r, sl, sc, el, ec),
      inlayHints: (r: string, sl: number, el: number) => lspRef.current!.inlayHints(r, sl, el),
    } as unknown as RustLspClient;

    const disposables = registerRustLspProviders(proxyClient, {
      getWorkspaceRoot: () => workspaceRef.current?.path || "",
      getRelPathByModel: (model) => {
        const ws = workspaceRef.current;
        if (!ws) return null;
        return uriToRelPath(ws.path, model.uri.toString());
      },
      openFileAt: (rel, line, col) => {
        openFile(rel, line, col);
      },
      applyWorkspaceEdit: async (changes) => {
        const ws = workspaceRef.current;
        if (!ws) return;
        for (const [uriStr, edits] of Object.entries(changes)) {
          const rel = uriToRelPath(ws.path, uriStr);
          if (!rel) continue;
          await openFile(rel);
          const model = monaco.editor.getModel(monaco.Uri.parse(pathToFileUri(ws.path, rel)));
          if (model) {
            model.applyEdits(
              edits.map((e) => {
                const r = e.range as Record<string, Record<string, number>>;
                return {
                  range: new monaco.Range(
                    (r.start?.line ?? 0) + 1,
                    (r.start?.character ?? 0) + 1,
                    (r.end?.line ?? 0) + 1,
                    (r.end?.character ?? 0) + 1,
                  ),
                  text: e.newText,
                };
              }),
            );
          }
        }
      },
      inlayHintsEnabled: () => settingsRef.current.inlayHints,
    });

    return () => {
      disposables.forEach((d) => d.dispose());
    };
  }, [openFile]);

  const loadWorkspace = useCallback(
    async (wsInfo: WorkspaceInfo) => {
      // Clear old Monaco models cleanly
      monaco.editor.getModels().forEach((m) => m.dispose());
      setTabs([]);
      setActiveTabPath(null);
      setSplitTabPath(null);
      setDiffTab(null);
      setDocsUrl(null);
      setWorkspace(wsInfo);
      workspaceRef.current = wsInfo;

      // Pick sensible default package / binary
      const binPkg = wsInfo.packages.find((p) => p.targets.some((t) => t.kind.includes("bin")));
      setSelectedPackage(binPkg?.name || wsInfo.packages[0]?.name || "");
      const firstBin = binPkg?.targets.find((t) => t.kind.includes("bin"));
      setSelectedBin(firstBin?.name || "");

      await refreshTreeAndGit(settingsRef.current.showTargetDir);
      connectLspForWorkspace(wsInfo);

      // Auto-open entry file
      if (firstBin?.srcPath) {
        await openFile(firstBin.srcPath);
      } else if (wsInfo.packages[0]?.targets[0]?.srcPath) {
        await openFile(wsInfo.packages[0].targets[0].srcPath);
      } else if (wsInfo.isCargoWorkspace) {
        await openFile("Cargo.toml");
      }
    },
    [connectLspForWorkspace, openFile, refreshTreeAndGit],
  );

  // Initial bootstrap
  useEffect(() => {
    (async () => {
      try {
        const [s, tc, ws] = await Promise.all([
          api.getSettings(),
          api.getToolchain(),
          api.getWorkspace(),
        ]);
        setSettings(s);
        settingsRef.current = s;
        setProfile(s.defaultProfile);
        setToolchain(tc);
        await loadWorkspace(ws);
      } catch (err) {
        notify(err instanceof Error ? err.message : "Initialization error");
      }
    })();

    return () => {
      lspRef.current?.disconnect();
      cargoWsRef.current?.close();
    };
  }, [loadWorkspace, notify]);

  // Switch Monaco model when activeTabPath changes
  useEffect(() => {
    const ed = editorRef.current;
    const ws = workspaceRef.current;
    if (!ed || !ws || !activeTabPath || diffTab || docsUrl) return;
    const tab = tabs.find((t) => t.path === activeTabPath);
    if (!tab) return;

    const uri = monaco.Uri.parse(pathToFileUri(ws.path, tab.path));
    let model = monaco.editor.getModel(uri);
    if (!model) {
      model = monaco.editor.createModel(tab.content, tab.language, uri);
    }
    if (ed.getModel() !== model) {
      ed.setModel(model);
    }

    if (tab.jumpTo) {
      ed.revealPositionInCenter({ lineNumber: tab.jumpTo.line, column: tab.jumpTo.column });
      ed.setPosition({ lineNumber: tab.jumpTo.line, column: tab.jumpTo.column });
      ed.focus();
    }

    // Fetch document symbols when switching to a Rust file
    if (tab.path.endsWith(".rs") && lspRef.current?.isReady()) {
      lspRef.current
        .documentSymbols(tab.path)
        .then(setSymbols)
        .catch(() => setSymbols([]));
    } else {
      setSymbols([]);
    }
  }, [activeTabPath, tabs, diffTab, docsUrl]);

  // Vim Mode toggle effect
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    if (settings.vimMode) {
      if (!vimAdapterRef.current && vimStatusRef.current) {
        vimAdapterRef.current = initVimMode(ed, vimStatusRef.current);
      }
    } else {
      if (vimAdapterRef.current) {
        vimAdapterRef.current.dispose();
        vimAdapterRef.current = null;
        if (vimStatusRef.current) vimStatusRef.current.textContent = "";
      }
    }
  }, [settings.vimMode]);

  const handleSaveSettings = async (next: IdeSettings) => {
    setSettings(next);
    settingsRef.current = next;
    setProfile(next.defaultProfile);
    try {
      await api.saveSettings(next);
      await refreshTreeAndGit(next.showTargetDir);
      notify("IDE settings saved");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save settings");
    }
  };

  const handleEditorChange = (value: string | undefined) => {
    if (!activeTabPath || value === undefined) return;
    setTabs((prev) =>
      prev.map((t) =>
        t.path === activeTabPath
          ? { ...t, content: value, dirty: value !== t.savedContent }
          : t,
      ),
    );
    lspRef.current?.didChange(activeTabPath, value);

    if (settingsRef.current.autoSave) {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
      const target = activeTabPath;
      autoSaveTimerRef.current = window.setTimeout(() => {
        saveFile(target, false);
      }, settingsRef.current.autoSaveDelayMs);
    }
  };

  const handleFormatActive = useCallback(async () => {
    if (!activeTabPath) return;
    const tab = tabsRef.current.find((t) => t.path === activeTabPath);
    if (!tab) return;
    if (!activeTabPath.endsWith(".rs")) {
      editorRef.current?.getAction("editor.action.formatDocument")?.run();
      return;
    }
    try {
      const res = await api.fmtCode({ path: activeTabPath, content: tab.content });
      if (res.formatted !== undefined && workspaceRef.current) {
        const model = monaco.editor.getModel(
          monaco.Uri.parse(pathToFileUri(workspaceRef.current.path, activeTabPath)),
        );
        if (model) model.setValue(res.formatted);
        setTabs((prev) =>
          prev.map((t) =>
            t.path === activeTabPath
              ? { ...t, content: res.formatted!, dirty: res.formatted !== t.savedContent }
              : t,
          ),
        );
        notify("Formatted with rustfmt");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "rustfmt failed");
    }
  }, [activeTabPath, notify]);

  const handleExpandMacro = useCallback(async () => {
    const ed = editorRef.current;
    if (!ed || !activeTabPath || !activeTabPath.endsWith(".rs")) return;
    const pos = ed.getPosition();
    if (!pos) return;
    if (!lspRef.current?.isReady()) {
      notify("rust-analyzer is not ready yet");
      return;
    }
    try {
      const res = await lspRef.current.expandMacro(activeTabPath, pos.lineNumber - 1, pos.column - 1);
      if (res) {
        setMacroResult(res);
        setBottomTab("macro");
      } else {
        notify("Place cursor on a Rust macro invocation (e.g. println! or define_metric!)");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Macro expansion failed");
    }
  }, [activeTabPath, notify]);

  const handleExplainError = useCallback(async (code: string) => {
    try {
      const res = await api.explainError(code);
      setExplainModal({ code: code.toUpperCase(), text: res.explanation });
    } catch (err) {
      notify(err instanceof Error ? err.message : `No explanation for ${code}`);
    }
  }, [notify]);

  const closeTab = (path: string) => {
    lspRef.current?.didClose(path);
    if (workspaceRef.current) {
      monaco.editor
        .getModel(monaco.Uri.parse(pathToFileUri(workspaceRef.current.path, path)))
        ?.dispose();
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== path);
      if (activeTabPath === path) {
        setActiveTabPath(next.length ? next[next.length - 1].path : null);
      }
      if (splitTabPath === path) setSplitTabPath(null);
      return next;
    });
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (activeTabPath) saveFile(activeTabPath, true);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteModal({ open: true, mode: "commands" });
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteModal({ open: true, mode: "files" });
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSidebarTab("search");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        runCargoAction("build");
      } else if ((e.ctrlKey || e.metaKey) && e.key === "F5") {
        e.preventDefault();
        runCargoAction("run");
      } else if (e.shiftKey && e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        handleFormatActive();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTabPath, handleFormatActive, runCargoAction, saveFile]);

  const allWorkspaceFiles = useMemo(() => flattenFiles(tree), [tree]);

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      { id: "run", category: "Cargo", label: "Cargo Run", shortcut: "Ctrl+F5", run: () => runCargoAction("run") },
      { id: "build", category: "Cargo", label: "Cargo Build", shortcut: "Ctrl+B", run: () => runCargoAction("build") },
      { id: "check", category: "Cargo", label: "Cargo Check", run: () => runCargoAction("check") },
      { id: "clippy", category: "Cargo", label: "Cargo Clippy Lint", run: () => runCargoAction("clippy") },
      { id: "test", category: "Cargo", label: "Cargo Test All", run: () => runCargoAction("test") },
      { id: "bench", category: "Cargo", label: "Cargo Bench", run: () => runCargoAction("bench") },
      { id: "miri", category: "Cargo", label: "Cargo Miri Check", run: () => runCargoAction("miri") },
      { id: "fmt", category: "Rustfmt", label: "Format Current File", shortcut: "Shift+Alt+F", run: handleFormatActive },
      {
        id: "fmt-ws",
        category: "Rustfmt",
        label: "Format Entire Workspace (cargo fmt)",
        run: () => api.fmtCode({ workspaceWide: true }).then(() => notify("Workspace formatted")),
      },
      { id: "macro", category: "Rust", label: "Expand Macro at Cursor", run: handleExpandMacro },
      { id: "graph", category: "Cargo", label: "Show Dependency Graph", run: () => setBottomTab("graph") },
      { id: "term", category: "View", label: "Open Integrated Terminal", run: () => setBottomTab("terminal") },
      { id: "open-ws", category: "File", label: "Open Project / Workspace Folder", run: () => setOpenWsModal(true) },
      { id: "new-proj", category: "File", label: "New Rust Project / Workspace", run: () => setNewProjModal(true) },
      { id: "settings", category: "IDE", label: "Open Settings & Preferences", run: () => setSettingsModal(true) },
      {
        id: "restart-lsp",
        category: "LSP",
        label: "Restart rust-analyzer",
        run: () => workspace && connectLspForWorkspace(workspace),
      },
    ],
    [connectLspForWorkspace, handleExpandMacro, handleFormatActive, notify, runCargoAction, workspace],
  );

  // Resizer handlers
  const startSidebarResize = (e: React.MouseEvent) => {
    const startX = e.clientX;
    const orig = sidebarWidth;
    const move = (ev: MouseEvent) => setSidebarWidth(Math.max(200, Math.min(520, orig + (ev.clientX - startX))));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const startBottomResize = (e: React.MouseEvent) => {
    const startY = e.clientY;
    const orig = bottomHeight;
    const move = (ev: MouseEvent) => setBottomHeight(Math.max(120, Math.min(560, orig - (ev.clientY - startY))));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const activeTab = tabs.find((t) => t.path === activeTabPath) || null;
  const splitTab = tabs.find((t) => t.path === splitTabPath) || null;

  const createFileOrFolder = async (parentPath: string, kind: "file" | "dir") => {
    const raw = window.prompt(kind === "dir" ? "New folder name:" : "New file name (e.g. utils.rs):");
    if (!raw?.trim()) return;
    const target = parentPath ? `${parentPath}/${raw.trim()}` : raw.trim();
    try {
      await api.createEntry(target, kind);
      await refreshTreeAndGit(settings.showTargetDir);
      if (kind === "file") await openFile(target);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Create failed");
    }
  };

  const renameFileOrFolder = async (oldPath: string) => {
    const next = window.prompt("Rename to:", oldPath);
    if (!next?.trim() || next.trim() === oldPath) return;
    try {
      await api.renameEntry(oldPath, next.trim());
      await refreshTreeAndGit(settings.showTargetDir);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Rename failed");
    }
  };

  const deleteFileOrFolder = async (targetPath: string) => {
    if (!window.confirm(`Delete ${targetPath}?`)) return;
    try {
      await api.deleteEntry(targetPath);
      if (tabs.some((t) => t.path === targetPath)) closeTab(targetPath);
      await refreshTreeAndGit(settings.showTargetDir);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.searchFiles(searchQuery, searchCase);
    setSearchMatches(res);
  };

  const openGitDiff = async (path: string) => {
    try {
      const res = await api.gitDiff(path);
      setDocsUrl(null);
      setDiffTab(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load diff");
    }
  };

  const allBins = useMemo(() => {
    const list: string[] = [];
    workspace?.packages.forEach((p) =>
      p.targets.forEach((t) => {
        if (t.kind.includes("bin")) list.push(t.name);
      }),
    );
    return list;
  }, [workspace]);

  return (
    <div className="ide-shell">
      {/* Top Toolbar */}
      <header className="topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <div className="brand">
            <img
              src="/favicon.png"
              alt="FerroIDE"
              style={{ width: 24, height: 24, borderRadius: 6, objectFit: "cover" }}
            />
            <span>FerroIDE</span>
          </div>
          <button
            className="btn"
            onClick={() => setOpenWsModal(true)}
            title={workspace?.path || "Open Workspace"}
          >
            <FolderOpen size={13} color="var(--accent)" />
            <span style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }}>
              {workspace?.name || "Workspace"}
            </span>
          </button>
          <button className="btn" onClick={() => setNewProjModal(true)} title="Create new Rust crate or workspace">
            <Plus size={13} /> New Project
          </button>
        </div>

        {/* Cargo Run/Build Bar */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {workspace && workspace.packages.length > 1 && (
            <select
              className="select"
              value={selectedPackage}
              onChange={(e) => setSelectedPackage(e.target.value)}
              title="Target Cargo Package (-p)"
            >
              <option value="">All Workspace</option>
              {workspace.packages.map((p) => (
                <option key={p.name} value={p.name}>{p.name}</option>
              ))}
            </select>
          )}
          {allBins.length > 1 && (
            <select
              className="select"
              value={selectedBin}
              onChange={(e) => setSelectedBin(e.target.value)}
              title="Target Binary (--bin)"
            >
              {allBins.map((b) => (
                <option key={b} value={b}>bin: {b}</option>
              ))}
            </select>
          )}
          <select
            className="select"
            value={profile}
            onChange={(e) => setProfile(e.target.value as "debug" | "release")}
            title="Build Profile"
          >
            <option value="debug">Debug</option>
            <option value="release">Release</option>
          </select>
          {toolchain && toolchain.installedTargets.length > 1 && (
            <select
              className="select"
              value={targetTriple}
              onChange={(e) => setTargetTriple(e.target.value)}
              title="Target Triple"
            >
              <option value="">Host target</option>
              {toolchain.installedTargets.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          )}
          <input
            className="input mono"
            style={{ width: 110 }}
            placeholder="Run args..."
            value={runArgs}
            onChange={(e) => setRunArgs(e.target.value)}
            title="Arguments passed after `--` to cargo run"
          />

          <button className="btn btn-run" disabled={cargoRunning} onClick={() => runCargoAction("run")} title="Run (Ctrl+F5)">
            <Play size={13} /> Run
          </button>
          <button className="btn" disabled={cargoRunning} onClick={() => runCargoAction("build")} title="Build (Ctrl+B)">
            <Hammer size={13} /> Build
          </button>
          <button className="btn" disabled={cargoRunning} onClick={() => runCargoAction("check")} title="Cargo Check">
            <Check size={13} /> Check
          </button>
          <button className="btn" disabled={cargoRunning} onClick={() => runCargoAction("clippy")} title="Cargo Clippy">
            <Sparkles size={13} /> Clippy
          </button>
          <button className="btn" disabled={cargoRunning} onClick={() => runCargoAction("test", { package: "" })} title="Cargo Test All Workspace Crates">
            <FlaskConical size={13} /> Test
          </button>
          <button
            className="btn"
            disabled={cargoRunning || exportingExe}
            onClick={handleDownloadExe}
            title="Compile release binary and download as .exe"
          >
            <Download size={13} color="var(--accent)" /> {exportingExe ? "Exporting..." : ".exe"}
          </button>
          {cargoRunning && (
            <button className="btn btn-danger" onClick={() => api.stopCargo()} title="Stop running Cargo command">
              <Square size={12} /> Stop
            </button>
          )}
        </div>

        {/* Right Controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="btn" onClick={handleFormatActive} title="Format active file (Shift+Alt+F)">
            <Wand2 size={13} /> Fmt
          </button>
          <button
            className="btn"
            onClick={() => setPaletteModal({ open: true, mode: "files" })}
            title="Quick Open File (Ctrl+P)"
          >
            <Search size={13} />
          </button>
          <button
            className="btn"
            onClick={() => setPaletteModal({ open: true, mode: "commands" })}
            title="Command Palette (Ctrl+Shift+P)"
          >
            <Command size={13} />
          </button>
          <button className="btn" onClick={() => setSettingsModal(true)} title="IDE Settings">
            <Settings size={13} />
          </button>
        </div>
      </header>

      {/* Main Workbench */}
      <div className="workbench">
        {/* Activity Rail */}
        <nav className="activity-rail">
          <button
            className={`rail-btn ${sidebarTab === "explorer" ? "active" : ""}`}
            onClick={() => setSidebarTab("explorer")}
            title="Explorer"
          >
            <FileCode size={18} />
          </button>
          <button
            className={`rail-btn ${sidebarTab === "search" ? "active" : ""}`}
            onClick={() => setSidebarTab("search")}
            title="Search in Workspace (Ctrl+Shift+F)"
          >
            <Search size={18} />
          </button>
          <button
            className={`rail-btn ${sidebarTab === "cargo" ? "active" : ""}`}
            onClick={() => setSidebarTab("cargo")}
            title="Cargo & Crate Dependencies"
          >
            <Package size={18} />
          </button>
          <button
            className={`rail-btn ${sidebarTab === "tests" ? "active" : ""}`}
            onClick={() => setSidebarTab("tests")}
            title="Test Explorer"
          >
            <FlaskConical size={18} />
            {testResults.length > 0 && <span className="rail-badge">{testResults.length}</span>}
          </button>
          <button
            className={`rail-btn ${sidebarTab === "git" ? "active" : ""}`}
            onClick={() => setSidebarTab("git")}
            title="Git Source Control"
          >
            <FolderGit2 size={18} />
            {gitStatus && gitStatus.changes.length > 0 && (
              <span className="rail-badge">{gitStatus.changes.length}</span>
            )}
          </button>
          <button
            className={`rail-btn ${sidebarTab === "tools" ? "active" : ""}`}
            onClick={() => setSidebarTab("tools")}
            title="Outline & Rust Tools"
          >
            <ListTree size={18} />
          </button>
        </nav>

        {/* Left Sidebar */}
        <aside className="sidebar" style={{ width: sidebarWidth }}>
          <div className="sidebar-header">
            <span>
              {sidebarTab === "explorer" && "Explorer"}
              {sidebarTab === "search" && "Search"}
              {sidebarTab === "cargo" && "Cargo & Crates"}
              {sidebarTab === "tests" && "Tests & Benchmarks"}
              {sidebarTab === "git" && "Source Control"}
              {sidebarTab === "tools" && "Outline & Rust Tools"}
            </span>
            {sidebarTab === "explorer" && (
              <div style={{ display: "flex", gap: 4 }}>
                <button className="btn btn-ghost" style={{ height: 22, padding: "0 4px" }} onClick={() => createFileOrFolder("", "file")} title="New File">
                  <FilePlus size={13} />
                </button>
                <button className="btn btn-ghost" style={{ height: 22, padding: "0 4px" }} onClick={() => createFileOrFolder("", "dir")} title="New Folder">
                  <FolderPlus size={13} />
                </button>
                <button className="btn btn-ghost" style={{ height: 22, padding: "0 4px" }} onClick={() => refreshTreeAndGit(settings.showTargetDir)} title="Refresh">
                  <RefreshCw size={13} />
                </button>
              </div>
            )}
          </div>

          <div className="sidebar-body">
            {sidebarTab === "explorer" && (
              <FileTree
                nodes={tree}
                selectedPath={activeTabPath}
                onOpenFile={(p) => openFile(p)}
                onCreateEntry={createFileOrFolder}
                onRenameEntry={renameFileOrFolder}
                onDeleteEntry={deleteFileOrFolder}
              />
            )}

            {sidebarTab === "search" && (
              <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 8 }}>
                <form onSubmit={handleSearch} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", gap: 5 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="Search workspace..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <button className="btn btn-primary" type="submit">Go</button>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5 }}>
                    <input type="checkbox" checked={searchCase} onChange={(e) => setSearchCase(e.target.checked)} />
                    Case sensitive
                  </label>
                </form>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {searchMatches.length} matches
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {searchMatches.map((m, idx) => (
                    <div
                      key={idx}
                      onClick={() => openFile(m.path, m.line, m.column)}
                      style={{
                        padding: "5px 7px",
                        borderRadius: 5,
                        background: "var(--bg-elevated)",
                        border: "1px solid var(--border)",
                        cursor: "pointer",
                      }}
                    >
                      <div className="mono" style={{ fontSize: 11, color: "var(--blue)" }}>
                        {m.path}:{m.line}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {m.preview}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {sidebarTab === "cargo" && (
              <CargoPanel
                workspace={workspace}
                deps={deps}
                settings={settings}
                onUpdateSettings={handleSaveSettings}
                onRefreshDeps={async () => {
                  await refreshTreeAndGit(settings.showTargetDir);
                }}
                onOpenFile={(p) => openFile(p)}
                onRunAction={(act) => runCargoAction(act)}
                onOpenDepGraph={() => setBottomTab("graph")}
                onOpenDocs={(url) => {
                  setDiffTab(null);
                  setDocsUrl(url);
                }}
                onDownloadExe={handleDownloadExe}
                onNotify={notify}
              />
            )}

            {sidebarTab === "tests" && (
              <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => runCargoAction("test", { package: "" })}>
                    <Play size={12} /> Run All Tests
                  </button>
                  <button className="btn" onClick={() => runCargoAction("bench")}>
                    Bench
                  </button>
                </div>
                {testResults.length === 0 ? (
                  <div style={{ color: "var(--text-muted)", fontSize: 12 }}>
                    Click "Run All Tests" to discover and execute workspace tests.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    {testResults.map((t, i) => (
                      <div
                        key={i}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "5px 8px",
                          borderRadius: 6,
                          background: "var(--bg-elevated)",
                          border: "1px solid var(--border)",
                          gap: 6,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                          {t.status === "ok" ? (
                            <CheckCircle2 size={14} color="var(--green)" />
                          ) : t.status === "failed" ? (
                            <XCircle size={14} color="var(--red)" />
                          ) : (
                            <AlertTriangle size={14} color="var(--yellow)" />
                          )}
                          <span className="mono" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                            {t.name}
                          </span>
                        </div>
                        <button
                          className="btn"
                          style={{ height: 22, fontSize: 10.5, padding: "0 6px" }}
                          onClick={() => runCargoAction("test", { testFilter: t.name })}
                        >
                          Run
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {sidebarTab === "git" && (
              <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 10 }}>
                {!gitStatus?.isRepo ? (
                  <div>
                    <div style={{ color: "var(--text-muted)", marginBottom: 8 }}>
                      This folder is not a Git repository yet.
                    </div>
                    <button
                      className="btn btn-primary"
                      onClick={async () => {
                        await api.gitInit();
                        await refreshTreeAndGit(settings.showTargetDir);
                        notify("Initialized Git repository");
                      }}
                    >
                      <GitBranch size={13} /> git init
                    </button>
                  </div>
                ) : (
                  <>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span className="pill"><GitBranch size={11} /> {gitStatus.branch}</span>
                      <button className="btn btn-ghost" style={{ height: 22 }} onClick={() => refreshTreeAndGit(settings.showTargetDir)}>
                        <RefreshCw size={12} />
                      </button>
                    </div>
                    <textarea
                      className="input"
                      style={{ height: 58, padding: 8, resize: "vertical", fontFamily: "inherit" }}
                      placeholder="Commit message..."
                      value={commitMsg}
                      onChange={(e) => setCommitMsg(e.target.value)}
                    />
                    <button
                      className="btn btn-primary"
                      disabled={!commitMsg.trim()}
                      onClick={async () => {
                        try {
                          await api.gitCommit(commitMsg);
                          setCommitMsg("");
                          await refreshTreeAndGit(settings.showTargetDir);
                          notify("Committed staged changes");
                        } catch (err) {
                          notify(err instanceof Error ? err.message : "Commit failed");
                        }
                      }}
                    >
                      Commit Staged
                    </button>
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      {gitStatus.changes.length === 0 ? (
                        <div style={{ color: "var(--text-muted)", fontSize: 12 }}>Working tree clean.</div>
                      ) : (
                        gitStatus.changes.map((c, idx) => (
                          <div
                            key={`${c.path}-${c.staged}-${idx}`}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              padding: "4px 7px",
                              borderRadius: 5,
                              background: "var(--bg-elevated)",
                              border: "1px solid var(--border)",
                              cursor: "pointer",
                            }}
                            onClick={() => openGitDiff(c.path)}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div className="mono" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                                {c.path}
                              </div>
                              <div style={{ fontSize: 10, color: c.staged ? "var(--green)" : "var(--yellow)" }}>
                                {c.staged ? "Staged" : "Modified"} ({c.status})
                              </div>
                            </div>
                            <button
                              className="btn"
                              style={{ height: 22, fontSize: 10.5 }}
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (c.staged) await api.gitUnstage(c.path);
                                else await api.gitStage(c.path);
                                await refreshTreeAndGit(settings.showTargetDir);
                              }}
                            >
                              {c.staged ? "Unstage" : "Stage"}
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {sidebarTab === "tools" && (
              <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 12 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>
                    CURSOR ACTIONS
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <button className="btn" onClick={handleExpandMacro}>
                      <Code2 size={13} color="var(--accent)" /> Expand Macro at Cursor
                    </button>
                    <button className="btn" onClick={() => setBottomTab("graph")}>
                      <Layers size={13} color="var(--blue)" /> Open Dependency Graph
                    </button>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>
                    RUSTC ERROR EXPLAINER
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (explainCodeInput.trim()) handleExplainError(explainCodeInput.trim());
                    }}
                    style={{ display: "flex", gap: 6 }}
                  >
                    <input
                      className="input mono"
                      style={{ flex: 1 }}
                      placeholder="e.g. E0382"
                      value={explainCodeInput}
                      onChange={(e) => setExplainCodeInput(e.target.value)}
                    />
                    <button className="btn btn-primary" type="submit">Explain</button>
                  </form>
                </div>

                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>
                    FILE OUTLINE ({symbols.length})
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    {symbols.length === 0 ? (
                      <div style={{ color: "var(--text-dim)", fontSize: 12 }}>
                        Open a `.rs` file to view struct/fn outline.
                      </div>
                    ) : (
                      symbols.map((sym, i) => (
                        <div key={i}>
                          <div
                            className="tree-row"
                            style={{ paddingLeft: 6, borderRadius: 4 }}
                            onClick={() => {
                              if (activeTabPath) {
                                openFile(
                                  activeTabPath,
                                  sym.selectionRange.start.line + 1,
                                  sym.selectionRange.start.character + 1,
                                );
                              }
                            }}
                          >
                            <span className="pill" style={{ fontSize: 9.5, padding: "0 5px" }}>
                              {formatSymbolKind(sym.kind)}
                            </span>
                            <span className="mono" style={{ fontSize: 12 }}>{sym.name}</span>
                          </div>
                          {sym.children?.map((ch, j) => (
                            <div
                              key={j}
                              className="tree-row"
                              style={{ paddingLeft: 20, borderRadius: 4 }}
                              onClick={() => {
                                if (activeTabPath) {
                                  openFile(
                                    activeTabPath,
                                    ch.selectionRange.start.line + 1,
                                    ch.selectionRange.start.character + 1,
                                  );
                                }
                              }}
                            >
                              <span className="pill" style={{ fontSize: 9.5, padding: "0 5px" }}>
                                {formatSymbolKind(ch.kind)}
                              </span>
                              <span className="mono" style={{ fontSize: 11.5 }}>{ch.name}</span>
                            </div>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>

        <div className="resizer-v" onMouseDown={startSidebarResize} />

        {/* Center Editor + Bottom Dock */}
        <main className="center-column">
          {/* Tabs Bar */}
          <div className="tabs-bar">
            {tabs.map((t) => (
              <div
                key={t.path}
                className={`editor-tab ${!diffTab && !docsUrl && activeTabPath === t.path ? "active" : ""}`}
                onClick={() => {
                  setDiffTab(null);
                  setDocsUrl(null);
                  setActiveTabPath(t.path);
                }}
              >
                <FileCode size={13} color={t.path.endsWith(".rs") ? "var(--accent)" : "var(--blue)"} />
                <span>{t.name}</span>
                {t.dirty && <span style={{ color: "var(--accent)", fontWeight: 700 }}>•</span>}
                <X
                  size={13}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(t.path);
                  }}
                />
              </div>
            ))}
            {diffTab && (
              <div className="editor-tab active">
                <GitBranch size={13} color="var(--yellow)" />
                <span>Diff: {diffTab.path}</span>
                <X size={13} onClick={() => setDiffTab(null)} />
              </div>
            )}
            {docsUrl && (
              <div className="editor-tab active">
                <BookOpen size={13} color="var(--green)" />
                <span>Crate Docs</span>
                <X size={13} onClick={() => setDocsUrl(null)} />
              </div>
            )}
          </div>

          {/* Breadcrumbs & Quick Actions */}
          <div className="breadcrumbs">
            <span className="mono">
              {diffTab
                ? `Git Diff (HEAD vs Working Tree): ${diffTab.path}`
                : docsUrl
                  ? `Rustdoc Preview: ${docsUrl}`
                  : activeTab?.path || "No file open"}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {activeTab && !diffTab && !docsUrl && (
                <>
                  <button
                    className="btn btn-ghost"
                    style={{ height: 20, fontSize: 11, padding: "0 6px" }}
                    onClick={() => saveFile(activeTab.path, true)}
                    title="Save (Ctrl+S)"
                  >
                    <Save size={11} /> Save
                  </button>
                  {activeTab.path.endsWith(".rs") && (
                    <button
                      className="btn btn-ghost"
                      style={{ height: 20, fontSize: 11, padding: "0 6px" }}
                      onClick={handleExpandMacro}
                      title="Expand macro under cursor"
                    >
                      <Code2 size={11} /> Expand Macro
                    </button>
                  )}
                  <button
                    className="btn btn-ghost"
                    style={{ height: 20, fontSize: 11, padding: "0 6px" }}
                    onClick={() => {
                      if (splitTabPath) {
                        setSplitTabPath(null);
                      } else {
                        const other = tabs.find((t) => t.path !== activeTab.path) || activeTab;
                        setSplitTabPath(other.path);
                      }
                    }}
                    title="Toggle Split Editor"
                  >
                    <Columns size={11} /> {splitTabPath ? "Unsplit" : "Split"}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Editor Surface */}
          <div className="editor-container">
            {docsUrl ? (
              <iframe
                src={docsUrl}
                title="Cargo Documentation"
                style={{ width: "100%", height: "100%", border: "none", background: "#fff" }}
              />
            ) : diffTab ? (
              <DiffEditor
                height="100%"
                theme={getMonacoThemeName(settings.theme)}
                language={detectLanguage(diffTab.path)}
                original={diffTab.original}
                modified={diffTab.modified}
                options={{
                  readOnly: true,
                  fontSize: settings.fontSize,
                  fontFamily: settings.fontFamily,
                  renderSideBySide: true,
                }}
              />
            ) : activeTab ? (
              <div style={{ display: "flex", width: "100%", height: "100%" }}>
                <div style={{ flex: 1, minWidth: 0, height: "100%" }}>
                  <Editor
                    height="100%"
                    theme={getMonacoThemeName(settings.theme)}
                    defaultLanguage={activeTab.language}
                    defaultValue={activeTab.content}
                    onMount={(ed) => {
                      editorRef.current = ed;
                      ed.onDidChangeCursorPosition((ev) => {
                        setCursorPos({ line: ev.position.lineNumber, column: ev.position.column });
                      });
                      if (settingsRef.current.vimMode && vimStatusRef.current) {
                        vimAdapterRef.current = initVimMode(ed, vimStatusRef.current);
                      }
                      // Set initial model
                      if (workspaceRef.current && activeTabPath) {
                        const tab = tabsRef.current.find((t) => t.path === activeTabPath);
                        if (tab) {
                          const uri = monaco.Uri.parse(pathToFileUri(workspaceRef.current.path, tab.path));
                          const model =
                            monaco.editor.getModel(uri) ||
                            monaco.editor.createModel(tab.content, tab.language, uri);
                          ed.setModel(model);
                        }
                      }
                    }}
                    onChange={handleEditorChange}
                    options={{
                      fontSize: settings.fontSize,
                      fontFamily: settings.fontFamily,
                      tabSize: settings.tabSize,
                      insertSpaces: settings.insertSpaces,
                      wordWrap: settings.wordWrap,
                      minimap: { enabled: settings.minimap },
                      inlayHints: { enabled: settings.inlayHints ? "on" : "off" },
                      automaticLayout: true,
                      fontLigatures: true,
                      smoothScrolling: true,
                      cursorBlinking: "smooth",
                      bracketPairColorization: { enabled: true },
                      scrollBeyondLastLine: false,
                    }}
                  />
                </div>
                {splitTab && (
                  <div style={{ flex: 1, minWidth: 0, height: "100%", borderLeft: "1px solid var(--border)" }}>
                    <Editor
                      height="100%"
                      theme={getMonacoThemeName(settings.theme)}
                      language={splitTab.language}
                      value={splitTab.content}
                      onChange={(val) => {
                        if (val === undefined) return;
                        setTabs((prev) =>
                          prev.map((t) =>
                            t.path === splitTab.path
                              ? { ...t, content: val, dirty: val !== t.savedContent }
                              : t,
                          ),
                        );
                      }}
                      options={{
                        fontSize: settings.fontSize,
                        fontFamily: settings.fontFamily,
                        tabSize: settings.tabSize,
                        minimap: { enabled: false },
                        automaticLayout: true,
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 12,
                  color: "var(--text-muted)",
                }}
              >
                <img
                  src="/favicon.png"
                  alt="FerroIDE"
                  style={{ width: 56, height: 56, borderRadius: 12, objectFit: "cover" }}
                />
                <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text)" }}>
                  FerroIDE — Professional Rust Workbench
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-primary" onClick={() => setOpenWsModal(true)}>
                    <FolderOpen size={14} /> Open Workspace
                  </button>
                  <button className="btn" onClick={() => setNewProjModal(true)}>
                    <Plus size={14} /> New Rust Project
                  </button>
                  <button className="btn" onClick={() => setPaletteModal({ open: true, mode: "files" })}>
                    <Search size={14} /> Quick Open (Ctrl+P)
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="resizer-h" onMouseDown={startBottomResize} />

          {/* Bottom Dock Panel */}
          <section className="bottom-panel" style={{ height: bottomHeight }}>
            <div className="bottom-tabs">
              <div className="bottom-tab-list">
                <button
                  className={`bottom-tab ${bottomTab === "output" ? "active" : ""}`}
                  onClick={() => setBottomTab("output")}
                >
                  <Hammer size={13} /> Build / Run Output
                </button>
                <button
                  className={`bottom-tab ${bottomTab === "problems" ? "active" : ""}`}
                  onClick={() => setBottomTab("problems")}
                >
                  <ShieldAlert size={13} /> Problems
                  {(errorCount > 0 || warningCount > 0) && (
                    <span className={`pill ${errorCount > 0 ? "pill-err" : "pill-warn"}`}>
                      {errorCount}E / {warningCount}W
                    </span>
                  )}
                </button>
                <button
                  className={`bottom-tab ${bottomTab === "terminal" ? "active" : ""}`}
                  onClick={() => setBottomTab("terminal")}
                >
                  <TerminalIcon size={13} /> Terminal
                </button>
                <button
                  className={`bottom-tab ${bottomTab === "macro" ? "active" : ""}`}
                  onClick={() => setBottomTab("macro")}
                >
                  <Code2 size={13} /> Macro Expansion
                </button>
                <button
                  className={`bottom-tab ${bottomTab === "graph" ? "active" : ""}`}
                  onClick={() => setBottomTab("graph")}
                >
                  <Layers size={13} /> Dependency Graph
                </button>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {bottomTab === "output" && (
                  <button className="btn" style={{ height: 22, fontSize: 11 }} onClick={() => setCargoOutput([])}>
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="bottom-body">
              {bottomTab === "output" && (
                <AnsiOutput
                  lines={cargoOutput}
                  onOpenLocation={(f, l, c) => openFile(f, l, c)}
                />
              )}

              {bottomTab === "problems" && (
                <div style={{ padding: "8px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
                  {allDiagnostics.length === 0 ? (
                    <div style={{ color: "var(--green)", display: "flex", alignItems: "center", gap: 6 }}>
                      <CheckCircle2 size={15} /> No compiler errors or warnings!
                    </div>
                  ) : (
                    allDiagnostics.map((d, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "7px 10px",
                          borderRadius: 6,
                          background: "var(--bg-elevated)",
                          border: "1px solid var(--border)",
                          cursor: "pointer",
                        }}
                        onClick={() => openFile(d.file, d.line, d.column)}
                      >
                        <div style={{ display: "flex", gap: 8, minWidth: 0 }}>
                          {d.severity === "error" ? (
                            <XCircle size={15} color="var(--red)" style={{ flexShrink: 0, marginTop: 2 }} />
                          ) : (
                            <AlertTriangle size={15} color="var(--yellow)" style={{ flexShrink: 0, marginTop: 2 }} />
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 500 }}>
                              {d.code && (
                                <span className="pill mono" style={{ marginRight: 6 }}>
                                  {d.code}
                                </span>
                              )}
                              {d.message}
                            </div>
                            <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                              {d.file}:{d.line}:{d.column} • {d.source || "rustc"}
                            </div>
                          </div>
                        </div>
                        {d.code && /^E\d{4}$/i.test(d.code) && (
                          <button
                            className="btn"
                            style={{ height: 22, fontSize: 11 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleExplainError(d.code!);
                            }}
                          >
                            Explain
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              <TerminalPanel
                workspacePath={workspace?.path || ""}
                theme={settings.theme}
                visible={bottomTab === "terminal"}
              />

              {bottomTab === "macro" && (
                <div style={{ padding: 12 }}>
                  {macroResult ? (
                    <>
                      <div style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
                        <span className="pill mono">Macro: {macroResult.name}</span>
                      </div>
                      <pre
                        className="mono"
                        style={{
                          margin: 0,
                          padding: 12,
                          borderRadius: 6,
                          background: "var(--bg-input)",
                          border: "1px solid var(--border)",
                          whiteSpace: "pre-wrap",
                          fontSize: 12.5,
                          lineHeight: 1.5,
                        }}
                      >
                        {macroResult.expansion}
                      </pre>
                    </>
                  ) : (
                    <div style={{ color: "var(--text-muted)" }}>
                      Place your cursor on a macro invocation (e.g. `define_metric!` or `println!`) and click{" "}
                      <strong>Expand Macro</strong> in the editor breadcrumbs bar.
                    </div>
                  )}
                </div>
              )}

              {bottomTab === "graph" && (
                <DependencyGraph graph={deps?.graph || []} treeText={deps?.treeText || ""} />
              )}
            </div>
          </section>
        </main>
      </div>

      {/* Status Bar */}
      <footer className="statusbar">
        <div className="status-group">
          {gitStatus?.isRepo && (
            <span className="status-item" onClick={() => setSidebarTab("git")}>
              <GitBranch size={12} /> {gitStatus.branch}
            </span>
          )}
          <span
            className="status-item"
            onClick={() => workspace && connectLspForWorkspace(workspace)}
            title={`${lspMessage} (click to restart rust-analyzer)`}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background:
                  lspState === "ready"
                    ? "var(--green)"
                    : lspState === "error"
                      ? "var(--red)"
                      : "var(--yellow)",
              }}
            />
            rust-analyzer: {lspState}
          </span>
          <span className="status-item" onClick={() => setBottomTab("problems")}>
            <XCircle size={12} color={errorCount > 0 ? "var(--red)" : "var(--text-muted)"} /> {errorCount}
            <AlertTriangle size={12} color={warningCount > 0 ? "var(--yellow)" : "var(--text-muted)"} />{" "}
            {warningCount}
          </span>
          <div ref={vimStatusRef} className="vim-status" />
        </div>

        <div className="status-group">
          {toast && <span className="pill">{toast}</span>}
          {activeTab && (
            <span>
              Ln {cursorPos.line}, Col {cursorPos.column}
            </span>
          )}
          <span>Spaces: {settings.tabSize}</span>
          <span className="status-item" onClick={() => setSettingsModal(true)}>
            {toolchain?.rustcVersion.split(" ").slice(0, 2).join(" ") || "Rust"}
          </span>
          <span
            className="status-item"
            onClick={() => {
              const order: IdeSettings["theme"][] = [
                "dark-pro",
                "zed-minimal",
                "rustacean",
                "high-contrast",
                "light",
              ];
              const next = order[(order.indexOf(settings.theme) + 1) % order.length];
              handleSaveSettings({ ...settings, theme: next });
            }}
            title="Click to cycle IDE color theme"
          >
            Theme: {settings.theme}
          </span>
        </div>
      </footer>

      {/* Modals */}
      <OpenWorkspaceModal
        open={openWsModal}
        recentWorkspaces={workspace?.recentWorkspaces || settings.recentWorkspaces}
        onClose={() => setOpenWsModal(false)}
        onSelect={async (path) => {
          try {
            const wsInfo = await api.openWorkspace(path);
            setOpenWsModal(false);
            await loadWorkspace(wsInfo);
            notify(`Opened ${wsInfo.name}`);
          } catch (err) {
            notify(err instanceof Error ? err.message : "Failed to open folder");
          }
        }}
      />

      <NewProjectModal
        open={newProjModal}
        defaultParent={
          workspace?.path
            ? workspace.path.replace(/[\\/][^\\/]+$/, "")
            : "C:\\Users\\raopa\\.gemini\\antigravity\\scratch"
        }
        onClose={() => setNewProjModal(false)}
        onCreated={async (body) => {
          const wsInfo = await api.createWorkspace(body);
          await loadWorkspace(wsInfo);
          notify(`Created project ${wsInfo.name}`);
        }}
      />

      <SettingsModal
        open={settingsModal}
        settings={settings}
        toolchain={toolchain}
        onClose={() => setSettingsModal(false)}
        onSave={handleSaveSettings}
      />

      <CommandPaletteModal
        open={paletteModal.open}
        mode={paletteModal.mode}
        commands={paletteCommands}
        files={allWorkspaceFiles}
        onClose={() => setPaletteModal((p) => ({ ...p, open: false }))}
        onOpenFile={(f) => openFile(f)}
      />

      <ExplainErrorModal
        code={explainModal.code}
        text={explainModal.text}
        onClose={() => setExplainModal({ code: null, text: "" })}
      />
    </div>
  );
}
