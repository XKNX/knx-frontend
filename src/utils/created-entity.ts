/**
 * Hands the entity created in the create flow over to the entities list, which
 * marks its row. Kept in memory, as the list is reached by going back in the
 * history - there is no navigation state or URL of ours to carry it.
 */
let createdEntityId: string | undefined;

export const setCreatedEntity = (entityId: string): void => {
  createdEntityId = entityId;
};

export const clearCreatedEntity = (): void => {
  createdEntityId = undefined;
};

/** The entity created last - handed out once. */
export const takeCreatedEntity = (): string | undefined => {
  const entityId = createdEntityId;
  createdEntityId = undefined;
  return entityId;
};
