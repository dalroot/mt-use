export class MtUseError extends Error {
  constructor(message, { code = 'MT_USE_ERROR', exitCode = 4, details = undefined } = {}) {
    super(message);
    this.name = 'MtUseError';
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

export const safetyError = (message, details) =>
  new MtUseError(message, { code: 'SAFETY_BLOCK', exitCode: 2, details });

export const validationError = (message, details) =>
  new MtUseError(message, { code: 'VALIDATION_ERROR', exitCode: 2, details });

export const timeoutError = (operation, timeoutMs, details) =>
  new MtUseError(`${operation} timed out after ${timeoutMs} ms.`, {
    code: 'TIMEOUT',
    exitCode: 3,
    details: { operation, timeout_ms: timeoutMs, ...details },
  });

export const protocolError = (operation, status, details) =>
  new MtUseError(`${operation} failed with MT5 protocol status ${status}.`, {
    code: 'PROTOCOL_ERROR',
    exitCode: 3,
    details: { operation, status, ...details },
  });

export const unsupportedError = (feature, details) =>
  new MtUseError(`${feature} is not supported by the direct MT5 WSS protocol implementation.`, {
    code: 'UNSUPPORTED',
    exitCode: 4,
    details: { feature, supported: false, ...details },
  });
