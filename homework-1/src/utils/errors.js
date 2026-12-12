/** Base class for errors that map to a known HTTP response. */
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = new.target.name;
    this.status = status;
  }

  toJSON() {
    return { error: this.message };
  }
}

/** 400 with the field-level details format from TASKS.md. */
export class ValidationError extends ApiError {
  /** @param {{ field: string, message: string }[]} details */
  constructor(details) {
    super(400, 'Validation failed');
    this.details = details;
  }

  toJSON() {
    return { error: this.message, details: this.details };
  }
}

export class NotFoundError extends ApiError {
  constructor(message = 'Resource not found') {
    super(404, message);
  }
}
