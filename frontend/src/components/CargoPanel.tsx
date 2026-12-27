import React, { useState } from "react";
import { BookOpen, Download, Package, Plus, RefreshCw, Trash2, Wrench } from "lucide-react";
import { api } from "../api";
import type { DependenciesOverview, IdeSettings, WorkspaceInfo } from "../types";

interface CargoPanelProps {
  workspace: WorkspaceInfo | null;
  deps: DependenciesOverview | null;
  settings: IdeSettings;
  onUpdateSettings: (next: IdeSettings) => void;
  onRefreshDeps: () => Promise<void>;
  onOpenFile: (path: string) => void;
  onRunAction: (action: string) => void;
  onOpenDepGraph: () => void;
  onOpenDocs: (url: string) => void;
  onDownloadExe: () => void;
  onNotify: (msg: string) => void;
}

export const CargoPanel: React.FC<CargoPanelProps> = ({
  workspace,
  deps,
  settings,
  onUpdateSettings,
  onRefreshDeps,
  onOpenFile,
  onRunAction,
  onOpenDepGraph,
  onOpenDocs,
  onDownloadExe,
  onNotify,
}) => {
  const [crateName, setCrateName] = useState("");
  const [version, setVersion] = useState("");
  const [features, setFeatures] = useState("");
  const [targetPkg, setTargetPkg] = useState("");
  const [isDev, setIsDev] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crateName.trim()) return;
    setBusy(true);
    try {
      await api.addCrate({
        crateName: crateName.trim(),
        version: version.trim() || undefined,
        features: features.trim() || undefined,
        dev: isDev,
        package: targetPkg || undefined,
      });
      setCrateName("");
      setVersion("");
      setFeatures("");
      await onRefreshDeps();
      onNotify(`Added crate ${crateName.trim()}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to add crate");
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (name: string, pkg: string, section: string) => {
    setBusy(true);
    try {
      await api.removeCrate({
        crateName: name,
        package: pkg || undefined,
        dev: section === "dev-dependencies",
      });
      await onRefreshDeps();
      onNotify(`Removed crate ${name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to remove crate");
    } finally {
      setBusy(false);
    }
  };

  const handleBuildDocs = async () => {
    setBusy(true);
    try {
      const res = await api.buildDocs();
      onOpenDocs(res.entryUrl);
      onNotify("Crate documentation built");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to build docs");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 14 }}>
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
            Workspace Crates
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button className="btn" style={{ height: 22, fontSize: 11 }} onClick={onOpenDepGraph}>
              Graph
            </button>
            <button
              className="btn"
              style={{ height: 22, fontSize: 11 }}
              disabled={busy}
              onClick={handleBuildDocs}
              title="Run cargo doc --no-deps and view"
            >
              <BookOpen size={12} /> Docs
            </button>
          </div>
        </div>
        {workspace?.packages.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {workspace.packages.map((pkg) => (
              <div
                key={pkg.name}
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  background: "var(--bg-elevated)",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 600 }}>
                    {pkg.name} <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>v{pkg.version}</span>
                  </span>
                  <span className="pill">ed.{pkg.edition}</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                  {pkg.targets.map((t) => (
                    <button
                      key={`${pkg.name}-${t.name}`}
                      className="btn"
                      style={{ height: 20, fontSize: 10.5, padding: "0 6px" }}
                      onClick={() => onOpenFile(t.srcPath)}
                      title={`Open ${t.srcPath}`}
                    >
                      {t.kind.join("/")}: {t.name}
                    </button>
                  ))}
                  <button
                    className="btn"
                    style={{ height: 20, fontSize: 10.5, padding: "0 6px" }}
                    onClick={() => onOpenFile(pkg.manifestPath)}
                  >
                    Cargo.toml
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ color: "var(--text-muted)", fontSize: 12 }}>No Cargo.toml detected in workspace.</div>
        )}
      </div>

      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
            Add Dependency (cargo add)
          </span>
        </div>
        <form onSubmit={handleAdd} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <input
            className="input"
            placeholder="Crate name (e.g. serde, tokio, clap)"
            value={crateName}
            onChange={(e) => setCrateName(e.target.value)}
          />
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Version (opt)"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Features (derive)"
              value={features}
              onChange={(e) => setFeatures(e.target.value)}
            />
          </div>
          {workspace && workspace.packages.length > 1 && (
            <select
              className="select"
              value={targetPkg}
              onChange={(e) => setTargetPkg(e.target.value)}
            >
              <option value="">Default workspace package</option>
              {workspace.packages.map((p) => (
                <option key={p.name} value={p.name}>
                  Target crate: {p.name}
                </option>
              ))}
            </select>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, cursor: "pointer" }}>
              <input type="checkbox" checked={isDev} onChange={(e) => setIsDev(e.target.checked)} />
              dev-dependency
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy || !crateName.trim()}>
              <Plus size={13} /> Add Crate
            </button>
          </div>
        </form>
      </div>

      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
            Direct Dependencies ({deps?.direct.length || 0})
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              className="btn"
              style={{ height: 22, fontSize: 11 }}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.updateCrates();
                  await onRefreshDeps();
                  onNotify("Cargo.lock updated");
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : "Update failed");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Update
            </button>
            <button
              className="btn btn-ghost"
              style={{ height: 22, padding: "0 5px" }}
              onClick={onRefreshDeps}
              title="Refresh dependencies"
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {deps?.direct.length ? (
            deps.direct.map((d, idx) => (
              <div
                key={`${d.package}-${d.name}-${idx}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "5px 8px",
                  borderRadius: 6,
                  background: "var(--bg-elevated)",
                  border: "1px solid var(--border)",
                  fontSize: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <Package size={12} color="var(--accent)" />
                    <span style={{ fontWeight: 600 }}>{d.name}</span>
                    <span style={{ color: "var(--text-muted)" }}>{d.spec}</span>
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--text-dim)" }}>
                    {d.package} • {d.section}
                  </div>
                </div>
                <button
                  className="btn btn-ghost"
                  style={{ height: 22, padding: "0 5px", color: "var(--red)" }}
                  disabled={busy}
                  title="Remove crate"
                  onClick={() => handleRemove(d.name, d.package, d.section)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))
          ) : (
            <div style={{ color: "var(--text-dim)", fontSize: 12 }}>No direct dependencies in Cargo.toml.</div>
          )}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", marginBottom: 6 }}>
          Advanced Rustflags & Actions
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <input
            className="input mono"
            placeholder="RUSTFLAGS (e.g. -C target-cpu=native)"
            value={settings.customRustflags}
            onChange={(e) => onUpdateSettings({ ...settings, customRustflags: e.target.value })}
          />
          <input
            className="input mono"
            placeholder="Cargo --features (comma-separated)"
            value={settings.cargoFeatures}
            onChange={(e) => onUpdateSettings({ ...settings, cargoFeatures: e.target.value })}
          />
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={settings.allFeatures}
              onChange={(e) => onUpdateSettings({ ...settings, allFeatures: e.target.checked })}
            />
            Pass --all-features
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 2 }}>
            <button className="btn" onClick={() => onRunAction("bench")}>
              <Wrench size={12} /> Cargo Bench
            </button>
            <button className="btn" onClick={() => onRunAction("miri")}>
              <Wrench size={12} /> Miri Check
            </button>
          </div>
          <button className="btn btn-primary" onClick={onDownloadExe} title="Build release binary and download .exe">
            <Download size={12} /> Download Release .exe
          </button>
        </div>
      </div>
    </div>
  );
};
