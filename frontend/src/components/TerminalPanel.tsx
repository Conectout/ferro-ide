import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { Plus, Trash2, X } from "lucide-react";
import type { ThemeId } from "../types";

interface TerminalTab {
  id: string;
  title: string;
  shell: "powershell" | "cmd";
}

interface SingleTerminalProps {
  tab: TerminalTab;
  active: boolean;
  workspacePath: string;
  theme: ThemeId;
}

const SingleTerminal: React.FC<SingleTerminalProps> = ({ tab, active, workspacePath, theme }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<Terminal | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const isLight = theme === "light";
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily: "'JetBrains Mono', Consolas, monospace",
      theme: isLight
        ? {
            background: "#ffffff",
            foreground: "#1f232c",
            cursor: "#d45b25",
            selectionBackground: "#d2def2",
          }
        : {
            background: "#12151a",
            foreground: "#dce2ec",
            cursor: "#e47843",
            selectionBackground: "#2c3545",
          },
      scrollback: 5000,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(
      `${proto}//${window.location.host}/ws/terminal?cols=${term.cols}&rows=${term.rows}&shell=${tab.shell}`,
    );
    wsRef.current = ws;

    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        term.write(e.data);
      }
    };

    ws.onclose = () => {
      term.write("\r\n\x1b[90m[Terminal session ended]\x1b[0m\r\n");
    };

    const dataSub = term.onData((d) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(d);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fit.fit();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }
      } catch {
        // ignore resize before layout
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      dataSub.dispose();
      ws.close();
      term.dispose();
    };
  }, [tab.id, tab.shell, workspacePath]);

  useEffect(() => {
    if (termRef.current) {
      const isLight = theme === "light";
      termRef.current.options.theme = isLight
        ? { background: "#ffffff", foreground: "#1f232c", cursor: "#d45b25" }
        : { background: "#12151a", foreground: "#dce2ec", cursor: "#e47843" };
    }
  }, [theme]);

  useEffect(() => {
    if (active && fitRef.current) {
      setTimeout(() => {
        try {
          fitRef.current?.fit();
          termRef.current?.focus();
        } catch {
          // ignore
        }
      }, 30);
    }
  }, [active]);

  return (
    <div
      ref={hostRef}
      style={{
        display: active ? "block" : "none",
        width: "100%",
        height: "100%",
        padding: "6px 8px",
      }}
    />
  );
};

interface TerminalPanelProps {
  workspacePath: string;
  theme: ThemeId;
  visible: boolean;
}

export const TerminalPanel: React.FC<TerminalPanelProps> = ({ workspacePath, theme, visible }) => {
  const [tabs, setTabs] = useState<TerminalTab[]>([
    { id: "term-1", title: "PowerShell 1", shell: "powershell" },
  ]);
  const [activeId, setActiveId] = useState("term-1");
  const counterRef = useRef(2);

  const addTab = (shell: "powershell" | "cmd") => {
    const n = counterRef.current++;
    const newTab: TerminalTab = {
      id: `term-${n}-${Date.now()}`,
      title: shell === "powershell" ? `PowerShell ${n}` : `CMD ${n}`,
      shell,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveId(newTab.id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (next.length === 0) {
        const fresh: TerminalTab = {
          id: `term-${counterRef.current++}-${Date.now()}`,
          title: "PowerShell",
          shell: "powershell",
        };
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) {
        setActiveId(next[next.length - 1].id);
      }
      return next;
    });
  };

  return (
    <div
      style={{
        display: visible ? "flex" : "none",
        flexDirection: "column",
        height: "100%",
        width: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 10px",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-app)",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4, overflowX: "auto" }}>
          {tabs.map((t) => (
            <div
              key={t.id}
              onClick={() => setActiveId(t.id)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "3px 8px",
                borderRadius: 5,
                fontSize: 11.5,
                cursor: "pointer",
                background: t.id === activeId ? "var(--bg-active)" : "transparent",
                color: t.id === activeId ? "var(--text)" : "var(--text-muted)",
              }}
            >
              <span>{t.title}</span>
              <X
                size={12}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(t.id);
                }}
              />
            </div>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="btn" style={{ height: 22, fontSize: 11 }} onClick={() => addTab("powershell")}>
            <Plus size={12} /> PowerShell
          </button>
          <button className="btn" style={{ height: 22, fontSize: 11 }} onClick={() => addTab("cmd")}>
            <Plus size={12} /> CMD
          </button>
          <button
            className="btn btn-ghost"
            style={{ height: 22, padding: "0 6px" }}
            title="Restart active terminal"
            onClick={() => closeTab(activeId)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
      <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
        {tabs.map((t) => (
          <SingleTerminal
            key={t.id}
            tab={t}
            active={visible && t.id === activeId}
            workspacePath={workspacePath}
            theme={theme}
          />
        ))}
      </div>
    </div>
  );
};
