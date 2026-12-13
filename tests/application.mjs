import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";
import ts from "typescript";

// Load the real handlers with an isolated D1 binding and a local model stub.
export async function loadApplication(db, fetch) {
  const context = createContext({ Request, Response, ReadableStream, TextEncoder, TextDecoder, AbortController, URL, fetch });
  const modules = new Map();
  async function load(path) {
    if (modules.has(path)) return modules.get(path);
    if (path === "cloudflare:workers") {
      const loadedModule = new SyntheticModule(["env"], function () { this.setExport("env", { DB: db }); }, { context });
      modules.set(path, loadedModule);
      return loadedModule;
    }
    const source = await readFile(path, "utf8");
    const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
    const loadedModule = new SourceTextModule(outputText, { context, identifier: path });
    modules.set(path, loadedModule);
    await loadedModule.link((specifier) => load(specifier === "cloudflare:workers" ? specifier : resolve(dirname(path), `${specifier}.ts`)));
    return loadedModule;
  }
  return async (path) => {
    const loadedModule = await load(resolve(path));
    if (loadedModule.status !== "evaluated") await loadedModule.evaluate();
    return loadedModule.namespace;
  };
}


export function memoryDatabase() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  return {
    sql,
    prepare(query) {
      let args = [];
      function execute() {
        const stmt = sql.prepare(query);
        // Node SQLite treats ?1 as a named parameter, D1 binds it by position.
        const params = /\?1/.test(query) ? [Object.fromEntries(args.map((v,i) => ["?"+(i+1),v]))] : args;
        if (stmt.columns().length) return { results: stmt.all(...params) };
        return { results: [], meta: stmt.run(...params) };
      }
      return {
        bind(...values) { args = values; return this; },
        async first() { return execute().results[0] ?? null; },
        async all() { return execute(); },
        async run() { return execute(); },
        execute,
      };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = statements.map(stmt => stmt.execute());
        sql.exec("COMMIT");
        return results;
      } catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  };
}

export async function workspace(fetch) {
  const db = memoryDatabase();
  const load = await loadApplication(db, fetch);
  const api = await load("app/api/workspace/route.ts");
  const url = "http://localhost/api/workspace";
  async function unwrap(response) {
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    return data;
  }
  const get = async (id=0) => unwrap(await api.GET(new Request(url+"?projectId="+id)));
  const post = async (projectId, action, fields={}) => unwrap(await api.POST(new Request(url, {
    method:"POST", body:JSON.stringify({projectId, action, ...fields}),
  })));
  return { db, get, post, load };
}
