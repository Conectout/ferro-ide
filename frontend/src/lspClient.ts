import { pathToFileUri, uriToRelPath } from "./api";
import type { DiagnosticItem, LspSymbol, MacroExpansionResult } from "./types";

type PendingReq = {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
};

export interface LspCallbacks {
  onStatus: (state: "connecting" | "indexing" | "ready" | "error" | "stopped", message?: string) => void;
  onDiagnostics: (relPath: string, items: DiagnosticItem[]) => void;
  onLog: (line: string) => void;
}

export class RustLspClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingReq>();
  private openDocs = new Map<string, number>();
  private workspaceRoot = "";
  private ready = false;
  private callbacks: LspCallbacks;

  constructor(callbacks: LspCallbacks) {
    this.callbacks = callbacks;
  }

  connect(workspaceRoot: string) {
    this.disconnect();
    this.workspaceRoot = workspaceRoot;
    this.ready = false;
    this.openDocs.clear();
    this.callbacks.onStatus("connecting", "Starting rust-analyzer...");

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/lsp`);
    this.ws = ws;

    ws.onopen = async () => {
      try {
        const rootUri = pathToFileUri(workspaceRoot);
        await this.sendRequest("initialize", {
          processId: null,
          rootUri,
          workspaceFolders: [{ uri: rootUri, name: workspaceRoot.split(/[/\\]/).pop() || "workspace" }],
          capabilities: {
            textDocument: {
              synchronization: { didSave: true, dynamicRegistration: false },
              completion: {
                completionItem: {
                  snippetSupport: true,
                  documentationFormat: ["markdown", "plaintext"],
                  resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] },
                },
              },
              hover: { contentFormat: ["markdown", "plaintext"] },
              definition: { linkSupport: true },
              references: {},
              rename: { prepareSupport: false },
              codeAction: {
                codeActionLiteralSupport: {
                  codeActionKind: { valueSet: ["quickfix", "refactor", "source"] },
                },
              },
              documentSymbol: { hierarchicalDocumentSymbolSupport: true },
              inlayHint: { dynamicRegistration: false },
              publishDiagnostics: { relatedInformation: true },
            },
            workspace: {
              workspaceFolders: true,
              applyEdit: true,
            },
            experimental: {
              serverStatusNotification: true,
            },
          },
          initializationOptions: {
            checkOnSave: true,
            check: { command: "clippy" },
            inlayHints: {
              bindingModeHints: { enable: true },
              chainingHints: { enable: true },
              closingBraceHints: { enable: true },
              parameterHints: { enable: true },
              typeHints: { enable: true },
            },
          },
        });
        this.sendNotification("initialized", {});
        this.ready = true;
        this.callbacks.onStatus("ready", "rust-analyzer ready");
      } catch (err) {
        this.callbacks.onStatus(
          "error",
          err instanceof Error ? err.message : "Failed to initialize rust-analyzer",
        );
      }
    };

    ws.onmessage = (evt) => {
      if (typeof evt.data !== "string") return;
      try {
        const msg = JSON.parse(evt.data);
        if (typeof msg.id === "number" && !msg.method) {
          const p = this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            if (msg.error) {
              p.reject(new Error(msg.error.message || "LSP error"));
            } else {
              p.resolve(msg.result);
            }
          }
          return;
        }

        if (typeof msg.id === "number" && msg.method) {
          // Server-initiated request (e.g. client/registerCapability or workspace/configuration)
          if (msg.method === "workspace/configuration") {
            this.sendResponse(msg.id, [{}]);
          } else {
            this.sendResponse(msg.id, null);
          }
          return;
        }

        if (msg.method === "textDocument/publishDiagnostics") {
          const uri: string = msg.params?.uri || "";
          const rel = uriToRelPath(this.workspaceRoot, uri);
          if (rel !== null) {
            const rawList: Array<Record<string, unknown>> = msg.params?.diagnostics || [];
            const mapped: DiagnosticItem[] = rawList.map((d) => {
              const range = (d.range || {}) as Record<string, Record<string, number>>;
              const sevNum = typeof d.severity === "number" ? d.severity : 1;
              const severity =
                sevNum === 1 ? "error" : sevNum === 2 ? "warning" : sevNum === 3 ? "info" : "hint";
              return {
                file: rel,
                line: (range.start?.line ?? 0) + 1,
                column: (range.start?.character ?? 0) + 1,
                endLine: (range.end?.line ?? 0) + 1,
                endColumn: (range.end?.character ?? 0) + 1,
                severity,
                code: d.code ? String(d.code) : null,
                message: String(d.message || ""),
                rendered: "",
                label: null,
                suggestedReplacement: null,
                source: "rust-analyzer",
              };
            });
            this.callbacks.onDiagnostics(rel, mapped);
          }
        } else if (msg.method === "experimental/serverStatus") {
          const quiescent = msg.params?.quiescent;
          const health = msg.params?.health;
          const message = msg.params?.message;
          if (health === "error") {
            this.callbacks.onStatus("error", message || "rust-analyzer error");
          } else if (quiescent === false) {
            this.callbacks.onStatus("indexing", message || "rust-analyzer indexing...");
          } else {
            this.callbacks.onStatus("ready", message || "rust-analyzer ready");
          }
        } else if (msg.method === "ferro/lspStatus") {
          this.callbacks.onStatus(
            msg.params?.state === "error" ? "error" : "ready",
            msg.params?.message,
          );
        } else if (msg.method === "ferro/lspLog") {
          if (msg.params?.message) {
            this.callbacks.onLog(String(msg.params.message));
          }
        }
      } catch {
        // ignore malformed LSP frame
      }
    };

    ws.onclose = () => {
      this.ready = false;
      for (const [, p] of this.pending) {
        p.reject(new Error("LSP connection closed"));
      }
      this.pending.clear();
      if (this.ws === ws) {
        this.callbacks.onStatus("stopped", "rust-analyzer disconnected");
      }
    };
  }

  disconnect() {
    this.ready = false;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // ignore
      }
    }
    this.openDocs.clear();
  }

  isReady(): boolean {
    return this.ready && this.ws?.readyState === WebSocket.OPEN;
  }

  private sendRaw(payload: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private sendResponse(id: number, result: unknown) {
    this.sendRaw({ jsonrpc: "2.0", id, result });
  }

  private sendNotification(method: string, params: unknown) {
    this.sendRaw({ jsonrpc: "2.0", method, params });
  }

  sendRequest<T = unknown>(method: string, params: unknown): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("LSP not connected"));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`LSP timeout: ${method}`));
        }
      }, 15000);
      this.pending.set(id, {
        resolve: (v) => {
          window.clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          window.clearTimeout(timer);
          reject(e);
        },
      });
      this.sendRaw({ jsonrpc: "2.0", id, method, params });
    });
  }

  didOpen(relPath: string, text: string, languageId = "rust") {
    if (!this.isReady() || !relPath.endsWith(".rs")) return;
    const uri = pathToFileUri(this.workspaceRoot, relPath);
    if (this.openDocs.has(relPath)) return;
    this.openDocs.set(relPath, 1);
    this.sendNotification("textDocument/didOpen", {
      textDocument: { uri, languageId, version: 1, text },
    });
  }

  didChange(relPath: string, text: string) {
    if (!this.isReady() || !relPath.endsWith(".rs")) return;
    if (!this.openDocs.has(relPath)) {
      this.didOpen(relPath, text);
      return;
    }
    const nextVer = (this.openDocs.get(relPath) || 1) + 1;
    this.openDocs.set(relPath, nextVer);
    const uri = pathToFileUri(this.workspaceRoot, relPath);
    this.sendNotification("textDocument/didChange", {
      textDocument: { uri, version: nextVer },
      contentChanges: [{ text }],
    });
  }

  didSave(relPath: string, text: string) {
    if (!this.isReady() || !relPath.endsWith(".rs")) return;
    const uri = pathToFileUri(this.workspaceRoot, relPath);
    this.sendNotification("textDocument/didSave", {
      textDocument: { uri },
      text,
    });
  }

  didClose(relPath: string) {
    if (!this.isReady() || !this.openDocs.has(relPath)) return;
    this.openDocs.delete(relPath);
    const uri = pathToFileUri(this.workspaceRoot, relPath);
    this.sendNotification("textDocument/didClose", {
      textDocument: { uri },
    });
  }

  async completion(relPath: string, line0: number, col0: number) {
    if (!this.isReady()) return null;
    return this.sendRequest<unknown>("textDocument/completion", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
      position: { line: line0, character: col0 },
    });
  }

  async hover(relPath: string, line0: number, col0: number) {
    if (!this.isReady()) return null;
    return this.sendRequest<{ contents?: unknown; range?: unknown } | null>("textDocument/hover", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
      position: { line: line0, character: col0 },
    });
  }

  async definition(relPath: string, line0: number, col0: number) {
    if (!this.isReady()) return null;
    return this.sendRequest<unknown>("textDocument/definition", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
      position: { line: line0, character: col0 },
    });
  }

  async references(relPath: string, line0: number, col0: number) {
    if (!this.isReady()) return null;
    return this.sendRequest<unknown>("textDocument/references", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
      position: { line: line0, character: col0 },
      context: { includeDeclaration: true },
    });
  }

  async rename(relPath: string, line0: number, col0: number, newName: string) {
    if (!this.isReady()) return null;
    return this.sendRequest<{ changes?: Record<string, Array<{ range: unknown; newText: string }>> } | null>(
      "textDocument/rename",
      {
        textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
        position: { line: line0, character: col0 },
        newName,
      },
    );
  }

  async codeAction(
    relPath: string,
    startLine0: number,
    startCol0: number,
    endLine0: number,
    endCol0: number,
  ) {
    if (!this.isReady()) return [];
    return this.sendRequest<Array<Record<string, unknown>>>("textDocument/codeAction", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
      range: {
        start: { line: startLine0, character: startCol0 },
        end: { line: endLine0, character: endCol0 },
      },
      context: { diagnostics: [] },
    });
  }

  async documentSymbols(relPath: string): Promise<LspSymbol[]> {
    if (!this.isReady()) return [];
    const res = await this.sendRequest<LspSymbol[] | null>("textDocument/documentSymbol", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
    });
    return Array.isArray(res) ? res : [];
  }

  async inlayHints(relPath: string, startLine0: number, endLine0: number) {
    if (!this.isReady()) return [];
    const res = await this.sendRequest<Array<Record<string, unknown>> | null>(
      "textDocument/inlayHint",
      {
        textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
        range: {
          start: { line: startLine0, character: 0 },
          end: { line: endLine0, character: 200 },
        },
      },
    );
    return Array.isArray(res) ? res : [];
  }

  async expandMacro(relPath: string, line0: number, col0: number): Promise<MacroExpansionResult | null> {
    if (!this.isReady()) return null;
    return this.sendRequest<MacroExpansionResult | null>("rust-analyzer/expandMacro", {
      textDocument: { uri: pathToFileUri(this.workspaceRoot, relPath) },
      position: { line: line0, character: col0 },
    });
  }
}
