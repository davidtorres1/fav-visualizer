interface ImportMetaEnv {
  /** Set at build time by wxt.config.ts. */
  readonly WXT_API_ORIGIN: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '*.css';
