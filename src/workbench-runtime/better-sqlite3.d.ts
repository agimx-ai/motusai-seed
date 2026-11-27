declare module 'better-sqlite3' {
  namespace Database {
    export interface RunResult {
      changes: number;
      lastInsertRowid: number | bigint;
    }

    export interface Statement<BindParameters extends unknown[] = unknown[], Result = unknown> {
      run(...params: BindParameters): RunResult;
      get(...params: BindParameters): Result | undefined;
      all(...params: BindParameters): Result[];
    }

    export interface Database {
      pragma(source: string, options?: { simple?: boolean }): unknown;
      exec(source: string): this;
      prepare<BindParameters extends unknown[] = unknown[], Result = unknown>(
        source: string,
      ): Statement<BindParameters, Result>;
      transaction<F extends (...args: never[]) => unknown>(fn: F): F;
      backup(destinationFile: string): Promise<{ totalPages: number; remainingPages: number }>;
      close(): this;
    }
  }

  interface DatabaseConstructor {
    new (
      filename: string,
      options?: { readonly?: boolean; fileMustExist?: boolean; timeout?: number },
    ): Database.Database;
  }

  const Database: DatabaseConstructor;
  export default Database;
}
