/** Types for is-main.mjs, for the TypeScript scripts. */
export function isMain(moduleUrl: string): boolean;
export function runAsScript(moduleUrl: string, run: (argv: string[]) => Promise<void>): Promise<void>;
export function reasonOf(err: unknown): string;
