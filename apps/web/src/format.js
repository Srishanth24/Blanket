export const CATEGORY_LABEL = {
  BLANKET: "Blankets",
  JACKET: "Jackets",
  SWEATER: "Sweaters",
};

export const ROLE_LABEL = {
  DONOR: "Collection centre",
  SHELTER: "Shelter",
  VOLUNTEER: "Volunteer",
  ADMIN: "Admin",
};

export const STATUS_LABEL = {
  OPEN: "Open",
  PARTIALLY_ALLOCATED: "Partly allocated",
  ALLOCATED: "Allocated",
  PARTIALLY_FULFILLED: "Partly delivered",
  FULFILLED: "Fulfilled",
  CANCELLED: "Cancelled",
  PENDING: "Pending",
  CLAIMED: "Claimed",
  IN_TRANSIT: "In transit",
  DELIVERED: "Delivered",
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
};

export function label(value) {
  return STATUS_LABEL[value] || CATEGORY_LABEL[value] || value;
}

export function when(iso) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
