import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Settings2,
  Trash2,
} from "lucide-react";
import type { FileNode } from "../types";

interface FileTreeProps {
  nodes: FileNode[];
  selectedPath: string | null;
  onOpenFile: (path: string) => void;
  onCreateEntry: (parentPath: string, kind: "file" | "dir") => void;
  onRenameEntry: (path: string) => void;
  onDeleteEntry: (path: string) => void;
}

function getFileIcon(node: FileNode, expanded: boolean) {
  if (node.kind === "dir") {
    return expanded ? (
      <FolderOpen size={14} color="#e5b567" />
    ) : (
      <Folder size={14} color="#e5b567" />
    );
  }
  const lower = node.name.toLowerCase();
  if (lower === "cargo.toml" || lower === "cargo.lock") {
    return <Settings2 size={14} color="#e47843" />;
  }
  if (lower.endsWith(".rs")) {
    return <FileCode2 size={14} color="#e47843" />;
  }
  if (lower.endsWith(".json") || lower.endsWith(".toml")) {
    return <FileJson size={14} color="#58a6ff" />;
  }
  return <FileText size={14} color="var(--text-muted)" />;
}

export const FileTree: React.FC<FileTreeProps> = ({
  nodes,
  selectedPath,
  onOpenFile,
  onCreateEntry,
  onRenameEntry,
  onDeleteEntry,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    src: true,
    crates: true,
  });

  const toggle = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !(prev[path] ?? false) }));
  };

  const renderNode = (node: FileNode, depth: number) => {
    const isDir = node.kind === "dir";
    const isOpen = expanded[node.path] ?? depth === 0;
    const isSelected = selectedPath === node.path;

    return (
      <div key={node.path}>
        <div
          className={`tree-row ${isSelected ? "selected" : ""}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => {
            if (isDir) {
              toggle(node.path);
            } else {
              onOpenFile(node.path);
            }
          }}
        >
          <span style={{ width: 14, display: "inline-flex", justifyContent: "center" }}>
            {isDir ? (
              isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />
            ) : null}
          </span>
          {getFileIcon(node, isOpen)}
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              fontWeight: node.name === "Cargo.toml" ? 600 : 400,
            }}
          >
            {node.name}
          </span>
          <div className="tree-actions" onClick={(e) => e.stopPropagation()}>
            {isDir && (
              <>
                <button
                  className="btn-ghost"
                  style={{ border: "none", padding: 2, cursor: "pointer", color: "var(--text-muted)" }}
                  title="New file here"
                  onClick={() => onCreateEntry(node.path, "file")}
                >
                  <FilePlus size={12} />
                </button>
                <button
                  className="btn-ghost"
                  style={{ border: "none", padding: 2, cursor: "pointer", color: "var(--text-muted)" }}
                  title="New folder here"
                  onClick={() => onCreateEntry(node.path, "dir")}
                >
                  <FolderPlus size={12} />
                </button>
              </>
            )}
            <button
              className="btn-ghost"
              style={{ border: "none", padding: 2, cursor: "pointer", color: "var(--text-muted)" }}
              title="Rename"
              onClick={() => onRenameEntry(node.path)}
            >
              <Pencil size={12} />
            </button>
            <button
              className="btn-ghost"
              style={{ border: "none", padding: 2, cursor: "pointer", color: "var(--red)" }}
              title="Delete"
              onClick={() => onDeleteEntry(node.path)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
        {isDir && isOpen && node.children?.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return <div>{nodes.map((n) => renderNode(n, 0))}</div>;
};
