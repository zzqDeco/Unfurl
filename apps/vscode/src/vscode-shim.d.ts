declare module "vscode" {
  export interface Disposable {
    dispose(): unknown;
  }

  export interface ExtensionContext {
    readonly extensionPath: string;
    readonly extensionUri: Uri;
    readonly subscriptions: Disposable[];
  }

  export interface Uri {
    readonly fsPath: string;
    readonly path: string;
    toString(): string;
  }

  export namespace Uri {
    export function file(path: string): Uri;
    export function joinPath(base: Uri, ...pathSegments: string[]): Uri;
  }

  export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number);
  }

  export class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position, end: Position);
  }

  export class Selection extends Range {
    constructor(anchor: Position, active: Position);
  }

  export enum ViewColumn {
    Active = -1,
    Beside = -2,
    One = 1,
    Two = 2,
  }

  export enum ColorThemeKind {
    Light = 1,
    Dark = 2,
    HighContrast = 3,
    HighContrastLight = 4,
  }

  export interface TextDocument {
    readonly uri: Uri;
    readonly fileName: string;
    readonly languageId: string;
  }

  export interface TextEditor {
    readonly document: TextDocument;
    selection: Selection;
    revealRange(range: Range, revealType?: number): void;
  }

  export interface Webview {
    html: string;
    readonly cspSource: string;
    asWebviewUri(localResource: Uri): Uri;
    postMessage(message: unknown): Thenable<boolean>;
    onDidReceiveMessage(
      listener: (e: unknown) => unknown,
      thisArgs?: unknown,
      disposables?: Disposable[],
    ): Disposable;
  }

  export interface WebviewPanel extends Disposable {
    readonly webview: Webview;
    title: string;
    reveal(viewColumn?: ViewColumn, preserveFocus?: boolean): void;
    onDidDispose(
      listener: () => unknown,
      thisArgs?: unknown,
      disposables?: Disposable[],
    ): Disposable;
  }

  export interface WorkspaceFolder {
    readonly uri: Uri;
    readonly name: string;
  }

  export namespace window {
    export const activeTextEditor: TextEditor | undefined;
    export const activeColorTheme: { readonly kind: ColorThemeKind };
    export function createWebviewPanel(
      viewType: string,
      title: string,
      showOptions: ViewColumn,
      options?: {
        readonly enableScripts?: boolean;
        readonly retainContextWhenHidden?: boolean;
        readonly localResourceRoots?: readonly Uri[];
      },
    ): WebviewPanel;
    export function showTextDocument(
      document: TextDocument,
      options?: {
        readonly viewColumn?: ViewColumn;
        readonly selection?: Range;
        readonly preserveFocus?: boolean;
      },
    ): Thenable<TextEditor>;
    export function showInformationMessage(message: string): Thenable<string | undefined>;
    export function showWarningMessage(message: string): Thenable<string | undefined>;
    export function showErrorMessage(message: string): Thenable<string | undefined>;
    export function showSaveDialog(options?: {
      readonly defaultUri?: Uri;
      readonly filters?: Readonly<Record<string, readonly string[]>>;
    }): Thenable<Uri | undefined>;
    export function onDidChangeActiveColorTheme(
      listener: (theme: { readonly kind: ColorThemeKind }) => unknown,
    ): Disposable;
  }

  export namespace workspace {
    export const workspaceFolders: readonly WorkspaceFolder[] | undefined;
    export function openTextDocument(uri: Uri): Thenable<TextDocument>;
    export function onDidSaveTextDocument(
      listener: (doc: TextDocument) => unknown,
    ): Disposable;
  }

  export namespace commands {
    export function registerCommand(
      command: string,
      callback: (...args: unknown[]) => unknown,
    ): Disposable;
  }
}
