import { URGENCY_WEIGHT, compatibleAreas } from "../lib/constants.js";

export function rankInventoryForRequest(request, items) {
  const allowed = new Set(compatibleAreas(request.area));
  const ageHours = Math.max(0, (Date.now() - Date.parse(request.createdAt)) / 36e5);
  return items
    .filter((item) => item.category === request.category && item.availableQty > 0 && allowed.has(item.area))
    .map((item) => {
      const sameArea = item.area === request.area;
      const allocatableQty = Math.min(item.availableQty, request.remainingQty);
      const score =
        (sameArea ? 100 : 40) +
        URGENCY_WEIGHT[request.urgency] * 10 +
        Math.min(allocatableQty, 40) +
        Math.min(ageHours, 72) / 12;
      const reasons = [
        sameArea ? "Same area" : "Compatible Hyderabad area",
        `${allocatableQty} can be allocated now`,
      ];
      return { item, sameArea, allocatableQty, score, reasons };
    })
    .sort((a, b) => b.score - a.score || b.item.availableQty - a.item.availableQty);
}

export function compareRequests(a, b) {
  const urgency = URGENCY_WEIGHT[b.urgency] - URGENCY_WEIGHT[a.urgency];
  if (urgency !== 0) return urgency;
  return a.createdAt.localeCompare(b.createdAt);
}
