// What an editor asks of TypeScript, asked from a script: TypeScript's own language server, in a process of its own (the Language Server Protocol).

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Lines and characters count from 0. */
export interface Place {
  line: number;
  character: number;
}
/** Names stay on one line, so `start` and `end` are on the same. */
export interface Edit {
  start: Place;
  end: Place;
  newText: string;
}
/** Files are named by their paths in the project. */
export interface LanguageServer {
  /** Tells it what a file holds from now on, whatever is on the disk. */
  show(file: string, text: string): void;
  /** What renaming the symbol at this place would change, by file: nothing if it can't be renamed. */
  rename(file: string, at: Place, to: string): Promise<Map<string, Edit[]>>;
  /** Where what is named at this place is declared: in two places for the `{ speed }` that gives a field the value of a variable. */
  declarations(file: string, at: Place): Promise<{ file: string; at: Place }[]>;
  stop(): void;
}

interface Message {
  id?: number;
  method?: string;
  params?: any;
  result?: any;
  error?: { message: string };
}

const TSC = fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url));
/** For all that it is asked: then it is stopped, as nobody may be there to do so. */
const MOST_MS = 10 * 60_000;
/** Without this a renamed export is imported under its old name: `import { newName as oldName }`. */
const SETTINGS = { preferences: { useAliasesForRenames: false } };

export async function startLanguageServer(project: string): Promise<LanguageServer> {
  const { ask, tell, stop } = connect(project),
    address = (file: string) => pathToFileURL(path.join(project, file)).href,
    nameOf = (uri: string) => path.relative(project, fileURLToPath(uri)),
    versions = new Map<string, number>();
  await ask('initialize', {
    processId: process.pid,
    rootUri: pathToFileURL(project).href,
    capabilities: { workspace: { configuration: true } },
  });
  tell('initialized', {});
  return {
    show(file, text) {
      const version = (versions.get(file) ?? 0) + 1,
        uri = address(file);
      versions.set(file, version);
      if (version > 1)
        return tell('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
      const languageId = file.endsWith('x') ? 'typescriptreact' : 'typescript';
      tell('textDocument/didOpen', { textDocument: { uri, languageId, version, text } });
    },
    async rename(file, position, newName) {
      const found = await ask('textDocument/rename', { textDocument: { uri: address(file) }, position, newName });
      const byFile = Object.entries<any[]>(found?.changes ?? {});
      return new Map(
        byFile.map(([uri, edits]) => [nameOf(uri), edits.map(({ range, newText }) => ({ ...range, newText }))]),
      );
    },
    async declarations(file, position) {
      const found = (await ask('textDocument/definition', { textDocument: { uri: address(file) }, position })) ?? [];
      return [found].flat().map(({ uri, range }) => ({ file: nameOf(uri), at: range.start }));
    },
    stop,
  };
}

/** The server's process, with a way to ask it something and a way to tell it something. */
function connect(project: string) {
  const server = spawn(process.execPath, [TSC, '--lsp', '--stdio'], {
      timeout: MOST_MS,
      killSignal: 'SIGKILL',
      cwd: project,
      stdio: ['pipe', 'pipe', 'ignore'],
    }),
    waiting = new Map<number, PromiseWithResolvers<any>>();
  const stopped = () => new Error("TypeScript's language server stopped");
  let asked = 0;
  const send = (message: Message) => {
    const text = JSON.stringify({ jsonrpc: '2.0', ...message });
    server.stdin.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
  };
  const receive = ({ id, method, params, result, error }: Message) => {
    if (id === undefined) return;
    if (method)
      return send({ id, result: method === 'workspace/configuration' ? params.items.map(() => SETTINGS) : null });
    if (error) waiting.get(id)?.reject(new Error(`TypeScript: ${error.message}`));
    else waiting.get(id)?.resolve(result);
    waiting.delete(id);
  };
  server.stdout.on('data', messagesFrom(receive));
  server.stdin.on('error', () => {}); // (it stopped: below)
  server.on('exit', () => {
    for (const { reject } of waiting.values()) reject(stopped());
  });
  return {
    ask(method: string, params: object): Promise<any> {
      if (server.exitCode !== null || server.signalCode) return Promise.reject(stopped());
      const answer = Promise.withResolvers<any>();
      waiting.set(++asked, answer);
      send({ id: asked, method, params });
      return answer.promise;
    },
    tell: (method: string, params: object) => send({ method, params }),
    stop: () => void server.kill(),
  };
}

/** Takes what comes in, in pieces of any size, and hands on each message once all of it is there. */
function messagesFrom(receive: (message: Message) => void): (piece: Buffer) => void {
  let rest = Buffer.alloc(0);
  return (piece) => {
    rest = Buffer.concat([rest, piece]);
    for (;;) {
      const start = rest.indexOf('\r\n\r\n') + 4,
        length = Number(/Content-Length: (\d+)/i.exec(rest.subarray(0, start).toString())?.[1]);
      if (start < 4 || rest.length < start + length) return;
      const message = JSON.parse(rest.subarray(start, start + length).toString());
      rest = rest.subarray(start + length);
      receive(message);
    }
  };
}
