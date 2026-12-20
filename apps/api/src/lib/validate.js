import { AREAS, CATEGORIES, URGENCIES } from "./constants.js";
import { HttpError } from "./http.js";

export function requireEnum(value, allowed, field) {
  if (!allowed.includes(value)) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} must be one of: ${allowed.join(", ")}.`);
  }
}

export function requireCategory(value) {
  requireEnum(value, CATEGORIES, "Category");
}

export function requireUrgency(value) {
  requireEnum(value, URGENCIES, "Urgency");
}

export function requireArea(value) {
  requireEnum(value, AREAS, "Area");
}

export function requirePositiveInt(value, field) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100000) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} must be a whole number from 1 to 100000.`);
  }
}

export function requireNonNegativeInt(value, field) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100000) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} must be a whole number from 0 to 100000.`);
  }
}

export function optionalNotes(value) {
  if (value == null || value === "") return "";
  if (typeof value !== "string" || value.trim().length > 500) {
    throw new HttpError(400, "VALIDATION_ERROR", "Notes must be 500 characters or fewer.");
  }
  return value.trim();
}

export function optionalIdempotencyKey(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(value)) {
    throw new HttpError(
      400,
      "VALIDATION_ERROR",
      "Idempotency key must be 8–80 characters and use only letters, numbers, hyphens, or underscores.",
    );
  }
  return value;
}
