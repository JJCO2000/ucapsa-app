import { Schema, Table, column } from '@powersync/common';

// Transitional storage bridge for approved legacy keys only. Local-only:
// these records must never enter PowerSync's remote CRUD upload queue.
export const localStorageSchema = new Schema({
  local_storage_entries: new Table({
    scope: column.text,
    storage_key: column.text,
    storage_value: column.text,
  }, { localOnly: true, indexes: { by_scope: ['scope', 'storage_key'] } }),
  local_storage_migrations: new Table({
    version: column.integer,
  }, { localOnly: true }),
});
