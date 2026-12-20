export const PRIMARY_KEYS = {
  users: "userId",
  inventory: "itemId",
  requests: "requestId",
  deliveries: "deliveryId",
};

export const TABLE_ENV = {
  users: "USERS_TABLE",
  inventory: "INVENTORY_TABLE",
  requests: "REQUESTS_TABLE",
  deliveries: "DELIVERIES_TABLE",
};

export const LIST_PK = {
  inventory: "INVENTORY",
  requests: "REQUEST",
  deliveries: "DELIVERY",
};

export const INDEXES = {
  inventory: {
    ByCategoryArea: "categoryArea",
    ByCenter: "centerId",
    ByList: "listPk",
  },
  requests: {
    ByShelter: "shelterId",
    ByStatus: "status",
    ByCategoryArea: "categoryArea",
    ByList: "listPk",
  },
  deliveries: {
    ByStatus: "status",
    ByVolunteer: "volunteerId",
    ByRequest: "requestId",
    ByCenter: "centerId",
    ByList: "listPk",
  },
};
