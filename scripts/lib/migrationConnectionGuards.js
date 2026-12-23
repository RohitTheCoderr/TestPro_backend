const WRITE_ACTIONS = new Set([
  "insert",
  "update",
  "remove",
  "createCollection",
  "createIndex",
  "dropIndex",
  "dropCollection",
  "dropDatabase",
  "collMod",
  "createView",
  "renameCollectionSameDB",
  "renameCollection",
  "convertToCapped",
  "emptycapped",
  "compact",
  "repairDatabase",
  "reIndex",
  "createSearchIndexes",
  "dropSearchIndex",
  "updateSearchIndex",
  "enableSharding",
  "shardCollection",
  "moveChunk",
  "movePrimary",
  "addShard",
  "removeShard",
  "reshardCollection",
  "refineCollectionShardKey",
  "setClusterParameter",
  "setFeatureCompatibilityVersion",
  "anyAction",
  "*",
]);

export class MigrationPermissionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MigrationPermissionError";
    this.code = code;
  }
}

function isRelevantResource(resource, database) {
  return resource?.anyResource === true ||
    resource?.cluster === true ||
    resource?.db === database ||
    resource?.db === "*" ||
    !resource?.db;
}

function writePrivilegesFor(privileges, database) {
  return privileges.filter(
    (privilege) =>
      isRelevantResource(privilege.resource, database) &&
      Array.isArray(privilege.actions) &&
      privilege.actions.some((action) => WRITE_ACTIONS.has(action)),
  );
}

async function getEffectivePrivileges(connection, database) {
  let status;
  try {
    status = await connection.db.admin().command({
      connectionStatus: 1,
      showPrivileges: true,
    });
  } catch {
    throw new MigrationPermissionError(
      "PERMISSION_INSPECTION_FAILED",
      "MongoDB did not allow effective permission inspection; refusing migration.",
    );
  }
  const authInfo = status?.authInfo;
  if (
    !Array.isArray(authInfo?.authenticatedUsers) ||
    authInfo.authenticatedUsers.length === 0 ||
    !Array.isArray(authInfo.authenticatedUserPrivileges)
  ) {
    throw new MigrationPermissionError(
      "AUTHENTICATED_PRIVILEGES_UNAVAILABLE",
      "Authenticated effective privileges were unavailable; refusing migration.",
    );
  }
  return authInfo.authenticatedUserPrivileges;
}

export async function verifyDatabaseReadOnly(connection, database) {
  const privileges = await getEffectivePrivileges(connection, database);
  const writePrivileges = writePrivilegesFor(privileges, database);
  if (writePrivileges.length) {
    throw new MigrationPermissionError(
      "DATABASE_NOT_READ_ONLY",
      `The configured audit credentials can write to ${database}; refusing read-only audit.`,
    );
  }
  return {
    database,
    verifiedReadOnly: true,
    effectivePrivilegeCount: privileges.length,
  };
}

export async function verifyTargetWriter(
  connection,
  targetDatabase,
  protectedSourceDatabase,
) {
  const privileges = await getEffectivePrivileges(connection, targetDatabase);
  const sourceWritePrivileges = writePrivilegesFor(
    privileges,
    protectedSourceDatabase,
  );
  if (sourceWritePrivileges.length) {
    throw new MigrationPermissionError(
      "TARGET_CREDENTIALS_CAN_WRITE_SOURCE",
      "Target migration credentials can write to the protected source database; refusing migration.",
    );
  }

  const targetActions = new Set();
  for (const privilege of privileges) {
    if (!isRelevantResource(privilege.resource, targetDatabase)) continue;
    for (const action of privilege.actions || []) targetActions.add(action);
  }
  const required = ["insert", "createCollection", "createIndex"];
  const missing = required.filter(
    (action) => !targetActions.has(action) && !targetActions.has("*") &&
      !targetActions.has("anyAction"),
  );
  if (missing.length) {
    throw new MigrationPermissionError(
      "TARGET_WRITE_PERMISSIONS_INSUFFICIENT",
      "Target migration credentials lack required insert, collection-creation, or index permissions.",
    );
  }
  return {
    database: targetDatabase,
    verifiedWriteScope: true,
    sourceWriteAccess: false,
    requiredActionsVerified: required,
  };
}
