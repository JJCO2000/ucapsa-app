// Web never restores an offline account from browser storage.
export const offlineIdentityStorage = {
  read: async (_key: string): Promise<string | null> => null,
  write: async (_key: string, _value: string): Promise<void> => {},
  remove: async (_key: string): Promise<void> => {},
};
