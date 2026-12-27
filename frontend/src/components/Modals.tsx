import React, { useEffect, useState } from "react";
import { CheckCircle2, Folder, FolderUp, Package, Plus, Search, Terminal, X, XCircle } from "lucide-react";
import { api } from "../api";
import type { BrowseResponse, IdeSettings, ThemeId, ToolchainInfo } from "../types";

export const OpenWorkspaceModal: React.FC<{
  open: boolean;
  recentWorkspaces: string[];
  onClose: () => void;
  onSelect: (path: string) => void;
}> = ({ open, recentWorkspaces, onClose, onSelect }) => {
  const [browse, setBrowse] = useState<BrowseResponse | null>(null);
  const [manualPath, setManualPath] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!open) return;
    setErr("");
    api.browseDirs().then((res) => {
      setBrowse(res);
      setManualPath(res.current);
    }).catch((e) => setErr(String(e)));
  }, [open]);

  if (!open) return null;

  const goTo = async (p?: string) => {
    setErr("");
    try {
      const res = await api.browseDirs(p);
      setBrowse(res);
      setManualPath(res.current);
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Open Rust Project / Workspace Folder</span>
          <button className="btn btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input mono"
              style={{ flex: 1 }}
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              placeholder="C:\path\to\rust\project"
            />
            <button className="btn" onClick={() => goTo(manualPath)}>Browse</button>
            <button className="btn btn-primary" onClick={() => onSelect(manualPath)}>
              Open Folder
            </button>
          </div>

          {err && <div style={{ color: "var(--red)", fontSize: 12 }}>{err}</div>}

          {recentWorkspaces.length > 0 && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>
                RECENT WORKSPACES
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {recentWorkspaces.slice(0, 5).map((rw) => (
                  <button
                    key={rw}
                    className="btn"
                    style={{ justifyContent: "flex-start", height: 26 }}
                    onClick={() => onSelect(rw)}
                  >
                    <Folder size={13} color="var(--accent)" />
                    <span className="mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{rw}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {browse && (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {browse.parent && (
                  <button className="btn" style={{ height: 24, fontSize: 11 }} onClick={() => goTo(browse.parent!)}>
                    <FolderUp size={12} /> Up
                  </button>
                )}
                {browse.shortcuts.map((sc) => (
                  <button
                    key={sc.path}
                    className="btn"
                    style={{ height: 24, fontSize: 11 }}
                    onClick={() => goTo(sc.path)}
                  >
                    {sc.name}
                  </button>
                ))}
              </div>
              <div
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  maxHeight: 240,
                  overflowY: "auto",
                  background: "var(--bg-input)",
                }}
              >
                {browse.dirs.map((d) => (
                  <div
                    key={d.path}
                    className="tree-row"
                    style={{ padding: "4px 10px", justifyContent: "space-between" }}
                    onClick={() => goTo(d.path)}
                    onDoubleClick={() => onSelect(d.path)}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Folder size={14} color={d.isCargo ? "var(--accent)" : "#e5b567"} />
                      <span>{d.name}</span>
                    </div>
                    {d.isCargo && <span className="pill">Cargo.toml</span>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={() => onSelect(manualPath)}>
            Open Current Folder
          </button>
        </div>
      </div>
    </div>
  );
};

export const NewProjectModal: React.FC<{
  open: boolean;
  defaultParent: string;
  onClose: () => void;
  onCreated: (body: { parentDir: string; name: string; kind: "bin" | "lib" | "workspace"; edition: string }) => Promise<void>;
}> = ({ open, defaultParent, onClose, onCreated }) => {
  const [name, setName] = useState("my_rust_app");
  const [parentDir, setParentDir] = useState(defaultParent);
  const [kind, setKind] = useState<"bin" | "lib" | "workspace">("bin");
  const [edition, setEdition] = useState("2024");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setErr("");
      if (defaultParent) {
        setParentDir(defaultParent);
      } else {
        api.browseDirs().then((res) => setParentDir(res.current)).catch(() => {});
      }
    }
  }, [open, defaultParent]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await onCreated({ parentDir, name, kind, edition });
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>New Rust Project / Cargo Workspace</span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>
        <form onSubmit={submit}>
          <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--text-muted)" }}>
                Project Name
              </label>
              <input className="input mono" style={{ width: "100%" }} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--text-muted)" }}>
                Parent Directory
              </label>
              <input className="input mono" style={{ width: "100%" }} value={parentDir} onChange={(e) => setParentDir(e.target.value)} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--text-muted)" }}>
                  Template Type
                </label>
                <select className="select" style={{ width: "100%" }} value={kind} onChange={(e) => setKind(e.target.value as "bin" | "lib" | "workspace")}>
                  <option value="bin">Binary Application (--bin)</option>
                  <option value="lib">Library Crate (--lib)</option>
                  <option value="workspace">Multi-Crate Workspace (core + app)</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--text-muted)" }}>
                  Rust Edition
                </label>
                <select className="select" style={{ width: "100%" }} value={edition} onChange={(e) => setEdition(e.target.value)}>
                  <option value="2024">2024 (Latest)</option>
                  <option value="2021">2021</option>
                </select>
              </div>
            </div>
            {err && <div style={{ color: "var(--red)", fontSize: 12 }}>{err}</div>}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Plus size={14} /> {busy ? "Creating..." : "Create & Open"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<{
  open: boolean;
  settings: IdeSettings;
  toolchain: ToolchainInfo | null;
  onClose: () => void;
  onSave: (next: IdeSettings) => void;
}> = ({ open, settings, toolchain, onClose, onSave }) => {
  const [tab, setTab] = useState<"appearance" | "editor" | "cargo" | "toolchain">("appearance");
  const [draft, setDraft] = useState<IdeSettings>(settings);

  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 720 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>IDE Settings & Preferences</span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ display: "flex", borderBottom: "1px solid var(--border)", padding: "0 16px", gap: 6 }}>
          {(["appearance", "editor", "cargo", "toolchain"] as const).map((t) => (
            <button
              key={t}
              className={`bottom-tab ${tab === t ? "active" : ""}`}
              style={{ height: 36, textTransform: "capitalize" }}
              onClick={() => setTab(t)}
            >
              {t === "toolchain" ? "Toolchain Status" : t}
            </button>
          ))}
        </div>
        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {tab === "appearance" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                    IDE Color Theme
                  </label>
                  <select
                    className="select"
                    style={{ width: "100%" }}
                    value={draft.theme}
                    onChange={(e) => setDraft({ ...draft, theme: e.target.value as ThemeId })}
                  >
                    <option value="dark-pro">RustRover / VS Code Dark Pro</option>
                    <option value="zed-minimal">Zed Minimalist Charcoal</option>
                    <option value="rustacean">Warm Rustacean Dark</option>
                    <option value="high-contrast">High Contrast Dark</option>
                    <option value="light">Clean Light Theme</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                    Editor Font Size (px)
                  </label>
                  <input
                    className="input"
                    type="number"
                    min={10}
                    max={26}
                    style={{ width: "100%" }}
                    value={draft.fontSize}
                    onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) || 14 })}
                  />
                </div>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                  Font Family
                </label>
                <input
                  className="input mono"
                  style={{ width: "100%" }}
                  value={draft.fontFamily}
                  onChange={(e) => setDraft({ ...draft, fontFamily: e.target.value })}
                />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.minimap} onChange={(e) => setDraft({ ...draft, minimap: e.target.checked })} />
                  Show Code Minimap
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.wordWrap === "on"} onChange={(e) => setDraft({ ...draft, wordWrap: e.target.checked ? "on" : "off" })} />
                  Word Wrap
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.inlineErrorLens} onChange={(e) => setDraft({ ...draft, inlineErrorLens: e.target.checked })} />
                  Inline Error Diagnostics Lens
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.showTargetDir} onChange={(e) => setDraft({ ...draft, showTargetDir: e.target.checked })} />
                  Show target/ directory in Explorer
                </label>
              </div>
            </>
          )}

          {tab === "editor" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                    Tab Size
                  </label>
                  <select
                    className="select"
                    style={{ width: "100%" }}
                    value={draft.tabSize}
                    onChange={(e) => setDraft({ ...draft, tabSize: Number(e.target.value) })}
                  >
                    <option value={2}>2 spaces</option>
                    <option value={4}>4 spaces (Rust standard)</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                    Auto-save Delay (ms)
                  </label>
                  <input
                    className="input"
                    type="number"
                    min={300}
                    step={100}
                    style={{ width: "100%" }}
                    value={draft.autoSaveDelayMs}
                    onChange={(e) => setDraft({ ...draft, autoSaveDelayMs: Number(e.target.value) || 1200 })}
                  />
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.inlayHints} onChange={(e) => setDraft({ ...draft, inlayHints: e.target.checked })} />
                  rust-analyzer Inlay Type & Parameter Hints
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.vimMode} onChange={(e) => setDraft({ ...draft, vimMode: e.target.checked })} />
                  Vim Keybindings Mode
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.autoSave} onChange={(e) => setDraft({ ...draft, autoSave: e.target.checked })} />
                  Auto-Save Dirty Files
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.formatOnSave} onChange={(e) => setDraft({ ...draft, formatOnSave: e.target.checked })} />
                  Format with rustfmt on Save
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={draft.clippyOnSave} onChange={(e) => setDraft({ ...draft, clippyOnSave: e.target.checked })} />
                  Clippy Hints on Save
                </label>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                  rust-analyzer Executable Path
                </label>
                <input
                  className="input mono"
                  style={{ width: "100%" }}
                  value={draft.rustAnalyzerPath}
                  onChange={(e) => setDraft({ ...draft, rustAnalyzerPath: e.target.value })}
                />
              </div>
            </>
          )}

          {tab === "cargo" && (
            <>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                  Default Build Profile
                </label>
                <select
                  className="select"
                  style={{ width: "100%" }}
                  value={draft.defaultProfile}
                  onChange={(e) => setDraft({ ...draft, defaultProfile: e.target.value as "debug" | "release" })}
                >
                  <option value="debug">Debug (Fast compile + debug symbols)</option>
                  <option value="release">Release (--release optimized)</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                  Custom RUSTFLAGS
                </label>
                <input
                  className="input mono"
                  style={{ width: "100%" }}
                  placeholder="e.g. -C target-cpu=native -D warnings"
                  value={draft.customRustflags}
                  onChange={(e) => setDraft({ ...draft, customRustflags: e.target.value })}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
                  Default Cargo Features
                </label>
                <input
                  className="input mono"
                  style={{ width: "100%" }}
                  placeholder="feature1,feature2"
                  value={draft.cargoFeatures}
                  onChange={(e) => setDraft({ ...draft, cargoFeatures: e.target.value })}
                />
              </div>
              <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                <input type="checkbox" checked={draft.allFeatures} onChange={(e) => setDraft({ ...draft, allFeatures: e.target.checked })} />
                Enable --all-features by default
              </label>
            </>
          )}

          {tab === "toolchain" && toolchain && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div className="pill" style={{ padding: "8px 10px", borderRadius: 6, justifyContent: "space-between" }}>
                  <span>rustc</span>
                  <span className="mono">{toolchain.rustcVersion}</span>
                </div>
                <div className="pill" style={{ padding: "8px 10px", borderRadius: 6, justifyContent: "space-between" }}>
                  <span>cargo</span>
                  <span className="mono">{toolchain.cargoVersion}</span>
                </div>
                <div className="pill" style={{ padding: "8px 10px", borderRadius: 6, justifyContent: "space-between" }}>
                  <span>rust-analyzer</span>
                  <span className="mono">{toolchain.rustAnalyzerVersion}</span>
                </div>
                <div className="pill" style={{ padding: "8px 10px", borderRadius: 6, justifyContent: "space-between" }}>
                  <span>MSVC Linker</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    {toolchain.hasMsvcLinker ? <CheckCircle2 size={14} color="var(--green)" /> : <XCircle size={14} color="var(--red)" />}
                    {toolchain.hasMsvcLinker ? "Ready" : "Missing"}
                  </span>
                </div>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Linker source: <span className="mono">{toolchain.linkerSource}</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <span className={`pill ${toolchain.hasClippy ? "pill-ok" : "pill-warn"}`}>
                  Clippy: {toolchain.hasClippy ? "Installed" : "Missing"}
                </span>
                <span className={`pill ${toolchain.hasRustfmt ? "pill-ok" : "pill-warn"}`}>
                  Rustfmt: {toolchain.hasRustfmt ? "Installed" : "Missing"}
                </span>
                <span className={`pill ${toolchain.hasMiri ? "pill-ok" : ""}`}>
                  Miri: {toolchain.hasMiri ? "Installed" : "Nightly optional"}
                </span>
              </div>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4 }}>
                  INSTALLED TARGETS
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {toolchain.installedTargets.map((t) => (
                    <span key={t} className="pill mono">{t}</span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Save Preferences
          </button>
        </div>
      </div>
    </div>
  );
};

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  category: string;
  run: () => void;
}

export const CommandPaletteModal: React.FC<{
  open: boolean;
  mode: "commands" | "files";
  commands: PaletteCommand[];
  files: string[];
  onClose: () => void;
  onOpenFile: (path: string) => void;
}> = ({ open, mode, commands, files, onClose, onOpenFile }) => {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open, mode]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filteredFiles = files.filter((f) => f.toLowerCase().includes(q)).slice(0, 40);
  const filteredCmds = commands.filter(
    (c) => c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q),
  );

  return (
    <div className="modal-backdrop" style={{ alignItems: "flex-start", paddingTop: 72 }} onClick={onClose}>
      <div className="modal" style={{ width: 600 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8 }}>
          <Search size={15} color="var(--text-muted)" />
          <input
            autoFocus
            className="input"
            style={{ flex: 1, border: "none", background: "transparent", fontSize: 13.5 }}
            placeholder={mode === "files" ? "Quick Open file by name..." : "Type an IDE command..."}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter") {
                if (mode === "files" && filteredFiles[0]) {
                  onOpenFile(filteredFiles[0]);
                  onClose();
                } else if (mode === "commands" && filteredCmds[0]) {
                  filteredCmds[0].run();
                  onClose();
                }
              }
            }}
          />
        </div>
        <div style={{ maxHeight: 360, overflowY: "auto", padding: 6 }}>
          {mode === "files"
            ? filteredFiles.map((f) => (
                <div
                  key={f}
                  className="tree-row"
                  style={{ height: 30, padding: "0 10px", borderRadius: 6 }}
                  onClick={() => {
                    onOpenFile(f);
                    onClose();
                  }}
                >
                  <Package size={13} color="var(--accent)" />
                  <span className="mono" style={{ fontSize: 12 }}>{f}</span>
                </div>
              ))
            : filteredCmds.map((c) => (
                <div
                  key={c.id}
                  className="tree-row"
                  style={{ height: 32, padding: "0 10px", borderRadius: 6, justifyContent: "space-between" }}
                  onClick={() => {
                    c.run();
                    onClose();
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Terminal size={13} color="var(--accent)" />
                    <span style={{ color: "var(--text-muted)", fontSize: 11 }}>{c.category}:</span>
                    <span>{c.label}</span>
                  </div>
                  {c.shortcut && <span className="pill mono">{c.shortcut}</span>}
                </div>
              ))}
        </div>
      </div>
    </div>
  );
};

export const ExplainErrorModal: React.FC<{
  code: string | null;
  text: string;
  onClose: () => void;
}> = ({ code, text, onClose }) => {
  if (!code) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 720 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Rust Compiler Explanation: {code}</span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body">
          <pre className="mono" style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 12.5, lineHeight: 1.55 }}>
            {text}
          </pre>
        </div>
        <div className="modal-footer">
          <button className="btn btn-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
};
