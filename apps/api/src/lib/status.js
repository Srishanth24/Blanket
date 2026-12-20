export function deriveRequestStatus(request) {
  if (request.status === "CANCELLED") return "CANCELLED";
  const { requestedQty, remainingQty, allocatedQty, deliveredQty } = request;
  if (deliveredQty >= requestedQty && remainingQty === 0 && allocatedQty === 0) return "FULFILLED";
  if (deliveredQty > 0) return "PARTIALLY_FULFILLED";
  if (remainingQty === 0 && allocatedQty > 0) return "ALLOCATED";
  if (allocatedQty > 0 && remainingQty > 0) return "PARTIALLY_ALLOCATED";
  return "OPEN";
}

export function withDerivedStatus(request) {
  if (!request) return request;
  if (request.status === "CANCELLED") return { ...request, status: "CANCELLED" };
  return { ...request, status: deriveRequestStatus({ ...request, status: "OPEN" }) };
}
