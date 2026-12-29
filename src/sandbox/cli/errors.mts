export type ErrorTag =
  | 'BadUsage'
  | 'ConfigInvalid'
  | 'ConfirmationRequired'
  | 'DockerMissing'
  | 'DockerUnreachable'
  | 'CommandFailed'
  | 'NoFreePorts'
  | 'RefNotFound';

const EXIT_CODES: Record<ErrorTag, number> = {
  CommandFailed: 1,
  BadUsage: 2,
  ConfigInvalid: 3,
  ConfirmationRequired: 4,
  DockerMissing: 5,
  DockerUnreachable: 6,
  NoFreePorts: 7,
  RefNotFound: 8,
};

/** Every expected failure. The tag is for scripts, the hint is for people. */
export class SandboxError extends Error {
  readonly tag: ErrorTag;
  readonly hint: string | undefined;

  constructor(tag: ErrorTag, message: string, hint?: string) {
    super(message);
    this.tag = tag;
    this.hint = hint;
  }

  get exitCode() {
    return EXIT_CODES[this.tag];
  }
}
