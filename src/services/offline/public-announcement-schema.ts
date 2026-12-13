import { Schema, Table, column } from '@powersync/common';

export const publicAnnouncementSchema = new Schema({
  public_snapshots: new Table({ payload: column.text, saved_at: column.text }, { localOnly: true }),
});
