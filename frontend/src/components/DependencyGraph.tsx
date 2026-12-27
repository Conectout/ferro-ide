import React, { useMemo, useState } from "react";
import type { DepGraphNode } from "../types";

interface DependencyGraphProps {
  graph: DepGraphNode[];
  treeText: string;
}

export const DependencyGraph: React.FC<DependencyGraphProps> = ({ graph, treeText }) => {
  const [viewMode, setViewMode] = useState<"visual" | "tree">("visual");
  const [selectedNode, setSelectedNode] = useState<DepGraphNode | null>(null);

  const layout = useMemo(() => {
    const members = graph.filter((n) => n.isWorkspaceMember);
    const externals = graph.filter((n) => !n.isWorkspaceMember).slice(0, 28);
    const all = [...members, ...externals];

    const memberSet = new Set(members.map((m) => m.name));
    const roots = members.filter((m) => m.dependencies.some((d) => memberSet.has(d)));
    const leafMembers = members.filter((m) => !roots.some((r) => r.name === m.name));

    const positions = new Map<string, { x: number; y: number; node: DepGraphNode }>();
    if (roots.length > 0 && leafMembers.length > 0) {
      roots.forEach((n, i) => {
        positions.set(n.name, { x: 110, y: 42 + i * 58, node: n });
      });
      leafMembers.forEach((n, i) => {
        positions.set(n.name, { x: 330, y: 42 + i * 58, node: n });
      });
    } else {
      members.forEach((n, i) => {
        positions.set(n.name, { x: 110, y: 42 + i * 58, node: n });
      });
    }

    const extStartX = roots.length > 0 && leafMembers.length > 0 ? 550 : 330;
    externals.forEach((n, i) => {
      const col = Math.floor(i / 8);
      const row = i % 8;
      positions.set(n.name, {
        x: extStartX + col * 200,
        y: 42 + row * 56,
        node: n,
      });
    });

    const edges: Array<{ from: string; to: string }> = [];
    for (const n of all) {
      for (const dep of n.dependencies) {
        if (positions.has(dep)) {
          edges.push({ from: n.name, to: dep });
        }
      }
    }

    const maxY = Math.max(
      130,
      ...Array.from(positions.values()).map((p) => p.y + 42),
    );
    const maxX = Math.max(
      680,
      extStartX + Math.max(1, Math.ceil(externals.length / 8)) * 200,
    );

    return { positions, edges, width: maxX, height: maxY, truncated: graph.length > all.length };
  }, [graph]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "6px 12px",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-app)",
        }}
      >
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button
            className={`btn ${viewMode === "visual" ? "btn-primary" : ""}`}
            style={{ height: 24, fontSize: 11 }}
            onClick={() => setViewMode("visual")}
          >
            Visual Graph ({graph.length} crates)
          </button>
          <button
            className={`btn ${viewMode === "tree" ? "btn-primary" : ""}`}
            style={{ height: 24, fontSize: 11 }}
            onClick={() => setViewMode("tree")}
          >
            cargo tree Output
          </button>
          {selectedNode && (
            <span className="pill" style={{ marginLeft: 8 }}>
              {selectedNode.name} v{selectedNode.version} ({selectedNode.dependencies.length} deps)
            </span>
          )}
        </div>
        {layout.truncated && viewMode === "visual" && (
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Showing top 28 external crates (switch to cargo tree for full graph)
          </span>
        )}
      </div>

      {viewMode === "tree" ? (
        <pre
          className="mono"
          style={{
            margin: 0,
            padding: 12,
            overflow: "auto",
            flex: 1,
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          {treeText || "No dependency tree available."}
        </pre>
      ) : (
        <div style={{ flex: 1, overflow: "auto", padding: 8 }}>
          {graph.length === 0 ? (
            <div style={{ padding: 12, color: "var(--text-muted)" }}>
              No Cargo dependency graph loaded yet.
            </div>
          ) : (
            <svg width={layout.width} height={layout.height}>
              <defs>
                <marker
                  id="dep-arrow"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <polygon points="0 0, 7 3.5, 0 7" fill="#6b768b" />
                </marker>
              </defs>
              {layout.edges.map((e, idx) => {
                const a = layout.positions.get(e.from);
                const b = layout.positions.get(e.to);
                if (!a || !b) return null;
                const x1 = a.x + 76;
                const y1 = a.y;
                const x2 = b.x - 76;
                const y2 = b.y;
                const cx = (x1 + x2) / 2;
                return (
                  <path
                    key={idx}
                    d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={
                      selectedNode && (selectedNode.name === e.from || selectedNode.name === e.to)
                        ? "var(--accent)"
                        : "rgba(130, 145, 175, 0.38)"
                    }
                    strokeWidth={
                      selectedNode && (selectedNode.name === e.from || selectedNode.name === e.to)
                        ? 2
                        : 1.2
                    }
                    markerEnd="url(#dep-arrow)"
                  />
                );
              })}
              {Array.from(layout.positions.values()).map(({ x, y, node }) => {
                const isSelected = selectedNode?.name === node.name;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${x - 76}, ${y - 20})`}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelectedNode(node)}
                  >
                    <rect
                      width={152}
                      height={40}
                      rx={8}
                      fill={node.isWorkspaceMember ? "var(--accent-soft)" : "var(--bg-elevated)"}
                      stroke={
                        isSelected
                          ? "var(--accent)"
                          : node.isWorkspaceMember
                            ? "var(--accent)"
                            : "var(--border-strong)"
                      }
                      strokeWidth={isSelected ? 2 : 1}
                    />
                    <text
                      x={10}
                      y={17}
                      fill="var(--text)"
                      fontSize="11.5"
                      fontWeight={node.isWorkspaceMember ? "700" : "600"}
                    >
                      {node.name.length > 18 ? `${node.name.slice(0, 16)}..` : node.name}
                    </text>
                    <text x={10} y={32} fill="var(--text-muted)" fontSize="10">
                      v{node.version} {node.isWorkspaceMember ? "• workspace" : ""}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      )}
    </div>
  );
};
