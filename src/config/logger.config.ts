/**
 * Request/response fields that must never reach the logs: auth headers,
 * cookies and any password field.
 */
export const PINO_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'req.body.password',
  'req.headers["x-opencode-password"]',
  '*.password',
  '*.opencodePassword',
  'password',
  'opencodePassword',
];
