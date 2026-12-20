export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export function assertRole(user, roles) {
  if (!roles.includes(user.role)) {
    throw new HttpError(403, "FORBIDDEN", "Your role cannot perform this action.");
  }
}
