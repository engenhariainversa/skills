/** `require.context` do webpack, usado por `request.ts` para empacotar os catálogos de área. */
declare namespace NodeJS {
  interface Require {
    context(directory: string, useSubdirectories: boolean, regExp: RegExp): { keys(): string[]; (id: string): unknown };
  }
}
