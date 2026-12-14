import { Schema, Table, column } from '@powersync/common';

// Candidate only: never open with real private data until SQLCipher and Android
// restart/account isolation are verified. Local-only prevents generic CRUD upload.
export const privateDogSchema = new Schema({
  dog_catalog_state: new Table({ scope: column.text, saved_at: column.text, schema_version: column.integer }, { localOnly: true }),
  private_dogs: new Table({
    scope: column.text, dog_id: column.text, name: column.text, avatar_key: column.text, avatar_color: column.text,
    photo_path: column.text, is_active: column.integer, created_at: column.text, updated_at: column.text,
  }, { localOnly: true, indexes: { by_scope: ['scope'] } }),
  private_dog_details: new Table({
    scope: column.text, dog_id: column.text, saved_at: column.text, breed: column.text, birth_date: column.text,
    sex: column.text, weight_kg: column.real,
  }, { localOnly: true, indexes: { by_scope: ['scope'] } }),
});
