import * as monaco from "monaco-editor";
import { loader } from "@monaco-editor/react";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import type { RustLspClient } from "./lspClient";
import { pathToFileUri, uriToRelPath } from "./api";
import type { ThemeId } from "./types";

let initialized = false;

export function initMonaco() {
  if (initialized) return;
  initialized = true;

  (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker(_: unknown, label: string) {
      if (label === "json") return new jsonWorker();
      if (label === "css" || label === "scss" || label === "less") return new cssWorker();
      if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
      if (label === "typescript" || label === "javascript") return new tsWorker();
      return new editorWorker();
    },
  };

  loader.config({ monaco });

  // Register TOML Monarch syntax highlighting for Cargo.toml
  if (!monaco.languages.getLanguages().some((l) => l.id === "toml")) {
    monaco.languages.register({ id: "toml" });
    monaco.languages.setMonarchTokensProvider("toml", {
      tokenizer: {
        root: [
          [/#.*$/, "comment"],
          [/^\s*\[+[^\]]+\]+/, "type.identifier"],
          [/[A-Za-z0-9_-]+(?=\s*=)/, "key"],
          [/"([^"\\]|\\.)*"/, "string"],
          [/'[^']*'/, "string"],
          [/\b(true|false)\b/, "keyword"],
          [/\b\d+(\.\d+)?\b/, "number"],
          [/[=,{}\[\]]/, "delimiter"],
        ],
      },
    });
  }

  defineThemes();
}

function defineThemes() {
  monaco.editor.defineTheme("ferro-dark-pro", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6A7385", fontStyle: "italic" },
      { token: "keyword", foreground: "CF8E6D", fontStyle: "bold" },
      { token: "type.identifier", foreground: "56B6C2" },
      { token: "identifier", foreground: "D4DAE4" },
      { token: "string", foreground: "98C379" },
      { token: "number", foreground: "D19A66" },
      { token: "key", foreground: "E06C75" },
      { token: "attribute", foreground: "E5C07B" },
    ],
    colors: {
      "editor.background": "#16191F",
      "editor.foreground": "#D4DAE4",
      "editorLineNumber.foreground": "#4B5363",
      "editorLineNumber.activeForeground": "#ABB2BF",
      "editor.selectionBackground": "#2C3A52",
      "editor.lineHighlightBackground": "#1D2129",
      "editorCursor.foreground": "#E88B5B",
      "editorWidget.background": "#1D2027",
      "editorWidget.border": "#2E333E",
      "editorInlayHint.foreground": "#73829A",
      "editorInlayHint.background": "#1E242E",
    },
  });

  monaco.editor.defineTheme("ferro-zed", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "5C6370", fontStyle: "italic" },
      { token: "keyword", foreground: "C678DD" },
      { token: "type.identifier", foreground: "E5C07B" },
      { token: "string", foreground: "98C379" },
      { token: "number", foreground: "D19A66" },
    ],
    colors: {
      "editor.background": "#141519",
      "editor.foreground": "#DCE0E9",
      "editorLineNumber.foreground": "#434853",
      "editor.lineHighlightBackground": "#1A1C22",
      "editorCursor.foreground": "#7CA8FF",
      "editorInlayHint.foreground": "#6D7688",
      "editorInlayHint.background": "#1C1F26",
    },
  });

  monaco.editor.defineTheme("ferro-rustacean", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7C6F64", fontStyle: "italic" },
      { token: "keyword", foreground: "FE8019", fontStyle: "bold" },
      { token: "type.identifier", foreground: "8EC07C" },
      { token: "string", foreground: "B8BB26" },
      { token: "number", foreground: "D3869B" },
    ],
    colors: {
      "editor.background": "#1A1614",
      "editor.foreground": "#EBDBB2",
      "editorLineNumber.foreground": "#665C54",
      "editor.lineHighlightBackground": "#241E1B",
      "editorCursor.foreground": "#FE8019",
      "editorInlayHint.foreground": "#928374",
      "editorInlayHint.background": "#28221F",
    },
  });

  monaco.editor.defineTheme("ferro-high-contrast", {
    base: "hc-black",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#090B0E",
      "editor.lineHighlightBackground": "#141820",
      "editorCursor.foreground": "#FFB86C",
    },
  });

  monaco.editor.defineTheme("ferro-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "keyword", foreground: "A626A4", fontStyle: "bold" },
      { token: "type.identifier", foreground: "0184BC" },
      { token: "string", foreground: "50A14F" },
    ],
    colors: {
      "editor.background": "#FAFAFC",
      "editor.foreground": "#23262F",
      "editor.lineHighlightBackground": "#F0F2F7",
      "editorCursor.foreground": "#D95F28",
      "editorInlayHint.foreground": "#70788A",
      "editorInlayHint.background": "#ECEFF5",
    },
  });
}

export function getMonacoThemeName(theme: ThemeId): string {
  switch (theme) {
    case "zed-minimal":
      return "ferro-zed";
    case "rustacean":
      return "ferro-rustacean";
    case "high-contrast":
      return "ferro-high-contrast";
    case "light":
      return "ferro-light";
    case "dark-pro":
    default:
      return "ferro-dark-pro";
  }
}

export interface LspProviderContext {
  getWorkspaceRoot: () => string;
  getRelPathByModel: (model: monaco.editor.ITextModel) => string | null;
  openFileAt: (relPath: string, line: number, column: number) => void;
  applyWorkspaceEdit: (changes: Record<string, Array<{ range: unknown; newText: string }>>) => Promise<void>;
  inlayHintsEnabled: () => boolean;
}

function mapLspKind(kind?: number): monaco.languages.CompletionItemKind {
  switch (kind) {
    case 2:
    case 3:
      return monaco.languages.CompletionItemKind.Function;
    case 4:
      return monaco.languages.CompletionItemKind.Constructor;
    case 5:
      return monaco.languages.CompletionItemKind.Field;
    case 6:
      return monaco.languages.CompletionItemKind.Variable;
    case 7:
    case 22:
      return monaco.languages.CompletionItemKind.Struct;
    case 8:
      return monaco.languages.CompletionItemKind.Interface;
    case 9:
      return monaco.languages.CompletionItemKind.Module;
    case 10:
      return monaco.languages.CompletionItemKind.Property;
    case 13:
      return monaco.languages.CompletionItemKind.Enum;
    case 14:
      return monaco.languages.CompletionItemKind.Keyword;
    case 15:
      return monaco.languages.CompletionItemKind.Snippet;
    case 20:
      return monaco.languages.CompletionItemKind.EnumMember;
    case 21:
      return monaco.languages.CompletionItemKind.Constant;
    default:
      return monaco.languages.CompletionItemKind.Text;
  }
}

export function registerRustLspProviders(
  lsp: RustLspClient,
  ctx: LspProviderContext,
): monaco.IDisposable[] {
  const disposables: monaco.IDisposable[] = [];

  disposables.push(
    monaco.languages.registerCompletionItemProvider("rust", {
      triggerCharacters: [".", ":", "<", '"'],
      async provideCompletionItems(model, position) {
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return { suggestions: [] };
        try {
          const raw = (await lsp.completion(rel, position.lineNumber - 1, position.column - 1)) as
            | { items?: Array<Record<string, unknown>> }
            | Array<Record<string, unknown>>
            | null;
          const items = Array.isArray(raw) ? raw : raw?.items || [];
          const word = model.getWordUntilPosition(position);
          const defaultRange = new monaco.Range(
            position.lineNumber,
            word.startColumn,
            position.lineNumber,
            word.endColumn,
          );

          const suggestions: monaco.languages.CompletionItem[] = items.slice(0, 120).map((it) => {
            const labelObj = typeof it.label === "object" ? (it.label as Record<string, string>) : null;
            const label = labelObj ? labelObj.label : String(it.label || "");
            const insertText = String(it.insertText || label);
            const isSnippet = it.insertTextFormat === 2;
            const docVal =
              typeof it.documentation === "object" && it.documentation !== null
                ? String((it.documentation as Record<string, unknown>).value || "")
                : typeof it.documentation === "string"
                  ? it.documentation
                  : "";
            return {
              label,
              kind: mapLspKind(typeof it.kind === "number" ? it.kind : undefined),
              detail: it.detail ? String(it.detail) : undefined,
              documentation: docVal ? { value: docVal } : undefined,
              insertText,
              insertTextRules: isSnippet
                ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
                : undefined,
              range: defaultRange,
              sortText: it.sortText ? String(it.sortText) : undefined,
            };
          });
          return { suggestions };
        } catch {
          return { suggestions: [] };
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerHoverProvider("rust", {
      async provideHover(model, position) {
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return null;
        try {
          const res = await lsp.hover(rel, position.lineNumber - 1, position.column - 1);
          if (!res || !res.contents) return null;
          const parts: monaco.IMarkdownString[] = [];
          const pushContent = (c: unknown) => {
            if (typeof c === "string") {
              parts.push({ value: c });
            } else if (typeof c === "object" && c !== null) {
              const obj = c as Record<string, unknown>;
              if (obj.language && obj.value) {
                parts.push({ value: `\`\`\`${obj.language}\n${obj.value}\n\`\`\`` });
              } else if (obj.value) {
                parts.push({ value: String(obj.value) });
              }
            }
          };
          if (Array.isArray(res.contents)) {
            res.contents.forEach(pushContent);
          } else {
            pushContent(res.contents);
          }
          if (parts.length === 0) return null;
          return { contents: parts };
        } catch {
          return null;
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerDefinitionProvider("rust", {
      async provideDefinition(model, position) {
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return null;
        try {
          const raw = await lsp.definition(rel, position.lineNumber - 1, position.column - 1);
          const locs = Array.isArray(raw) ? raw : raw ? [raw] : [];
          const wsRoot = ctx.getWorkspaceRoot();
          const out: monaco.languages.Location[] = [];
          for (const loc of locs as Array<Record<string, unknown>>) {
            const uriStr = String(loc.targetUri || loc.uri || "");
            const range = (loc.targetSelectionRange || loc.targetRange || loc.range) as
              | Record<string, Record<string, number>>
              | undefined;
            if (!uriStr || !range) continue;
            const targetRel = uriToRelPath(wsRoot, uriStr);
            if (targetRel) {
              const targetUri = monaco.Uri.parse(pathToFileUri(wsRoot, targetRel));
              // If target model isn't loaded yet, notify our app so Ctrl+Click opens it cleanly
              if (!monaco.editor.getModel(targetUri)) {
                ctx.openFileAt(
                  targetRel,
                  (range.start?.line ?? 0) + 1,
                  (range.start?.character ?? 0) + 1,
                );
              }
              out.push({
                uri: targetUri,
                range: new monaco.Range(
                  (range.start?.line ?? 0) + 1,
                  (range.start?.character ?? 0) + 1,
                  (range.end?.line ?? 0) + 1,
                  (range.end?.character ?? 0) + 1,
                ),
              });
            }
          }
          return out;
        } catch {
          return null;
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerReferenceProvider("rust", {
      async provideReferences(model, position) {
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return [];
        try {
          const raw = (await lsp.references(rel, position.lineNumber - 1, position.column - 1)) as
            | Array<Record<string, unknown>>
            | null;
          if (!Array.isArray(raw)) return [];
          const wsRoot = ctx.getWorkspaceRoot();
          const out: monaco.languages.Location[] = [];
          for (const loc of raw) {
            const uriStr = String(loc.uri || "");
            const range = loc.range as Record<string, Record<string, number>> | undefined;
            const targetRel = uriToRelPath(wsRoot, uriStr);
            if (targetRel && range) {
              out.push({
                uri: monaco.Uri.parse(pathToFileUri(wsRoot, targetRel)),
                range: new monaco.Range(
                  (range.start?.line ?? 0) + 1,
                  (range.start?.character ?? 0) + 1,
                  (range.end?.line ?? 0) + 1,
                  (range.end?.character ?? 0) + 1,
                ),
              });
            }
          }
          return out;
        } catch {
          return [];
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerRenameProvider("rust", {
      async provideRenameEdits(model, position, newName) {
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return null;
        try {
          const res = await lsp.rename(rel, position.lineNumber - 1, position.column - 1, newName);
          if (!res?.changes) return null;
          const wsRoot = ctx.getWorkspaceRoot();
          const edits: monaco.languages.IWorkspaceTextEdit[] = [];
          for (const [uriStr, textEdits] of Object.entries(res.changes)) {
            const targetRel = uriToRelPath(wsRoot, uriStr);
            if (!targetRel) continue;
            const targetUri = monaco.Uri.parse(pathToFileUri(wsRoot, targetRel));
            for (const te of textEdits) {
              const r = te.range as Record<string, Record<string, number>>;
              edits.push({
                resource: targetUri,
                versionId: undefined,
                textEdit: {
                  range: new monaco.Range(
                    (r.start?.line ?? 0) + 1,
                    (r.start?.character ?? 0) + 1,
                    (r.end?.line ?? 0) + 1,
                    (r.end?.character ?? 0) + 1,
                  ),
                  text: te.newText,
                },
              });
            }
          }
          if (Object.keys(res.changes).length > 1) {
            await ctx.applyWorkspaceEdit(res.changes);
          }
          return { edits };
        } catch {
          return null;
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerCodeActionProvider("rust", {
      async provideCodeActions(model, range) {
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return { actions: [], dispose: () => {} };
        try {
          const raw = await lsp.codeAction(
            rel,
            range.startLineNumber - 1,
            range.startColumn - 1,
            range.endLineNumber - 1,
            range.endColumn - 1,
          );
          const wsRoot = ctx.getWorkspaceRoot();
          const actions: monaco.languages.CodeAction[] = [];
          for (const act of raw) {
            const editObj = act.edit as
              | { changes?: Record<string, Array<{ range: unknown; newText: string }>> }
              | undefined;
            if (!editObj?.changes) continue;
            const edits: monaco.languages.IWorkspaceTextEdit[] = [];
            for (const [uriStr, textEdits] of Object.entries(editObj.changes)) {
              const targetRel = uriToRelPath(wsRoot, uriStr);
              if (!targetRel) continue;
              const targetUri = monaco.Uri.parse(pathToFileUri(wsRoot, targetRel));
              for (const te of textEdits) {
                const r = te.range as Record<string, Record<string, number>>;
                edits.push({
                  resource: targetUri,
                  versionId: undefined,
                  textEdit: {
                    range: new monaco.Range(
                      (r.start?.line ?? 0) + 1,
                      (r.start?.character ?? 0) + 1,
                      (r.end?.line ?? 0) + 1,
                      (r.end?.character ?? 0) + 1,
                    ),
                    text: te.newText,
                  },
                });
              }
            }
            actions.push({
              title: String(act.title || "Apply fix"),
              kind: act.kind ? String(act.kind) : "quickfix",
              edit: { edits },
            });
          }
          return { actions, dispose: () => {} };
        } catch {
          return { actions: [], dispose: () => {} };
        }
      },
    }),
  );

  disposables.push(
    monaco.languages.registerInlayHintsProvider("rust", {
      async provideInlayHints(model, range) {
        if (!ctx.inlayHintsEnabled()) return { hints: [], dispose: () => {} };
        const rel = ctx.getRelPathByModel(model);
        if (!rel || !lsp.isReady()) return { hints: [], dispose: () => {} };
        try {
          const raw = await lsp.inlayHints(rel, range.startLineNumber - 1, range.endLineNumber - 1);
          const hints: monaco.languages.InlayHint[] = [];
          for (const h of raw) {
            const pos = h.position as { line?: number; character?: number } | undefined;
            if (!pos) continue;
            const labelRaw = h.label;
            const label =
              typeof labelRaw === "string"
                ? labelRaw
                : Array.isArray(labelRaw)
                  ? labelRaw.map((p) => (typeof p === "string" ? p : p?.value || "")).join("")
                  : "";
            if (!label) continue;
            hints.push({
              position: {
                lineNumber: (pos.line ?? 0) + 1,
                column: (pos.character ?? 0) + 1,
              },
              label,
              kind:
                h.kind === 1
                  ? monaco.languages.InlayHintKind.Type
                  : monaco.languages.InlayHintKind.Parameter,
              paddingLeft: Boolean(h.paddingLeft),
              paddingRight: Boolean(h.paddingRight),
            });
          }
          return { hints, dispose: () => {} };
        } catch {
          return { hints: [], dispose: () => {} };
        }
      },
    }),
  );

  return disposables;
}
