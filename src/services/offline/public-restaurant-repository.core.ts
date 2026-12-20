import { createPublicSnapshotRepository } from './public-snapshot-repository.core';
import type { PublicSnapshotStore } from './public-announcement-store.types';
import { createKeyedMutationSerializer } from '../../utils/keyed-async.utils';

type MenuCategory = { id: string; name: string; is_active: true };
type MenuItem = { id: string; category_id: string; name: string; description: string | null; price: number };
export type PublicRestaurantSection = { category: MenuCategory; items: MenuItem[] };
export type PublicRestaurantSnapshot = { published: boolean; sections: PublicRestaurantSection[] };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const hidden: PublicRestaurantSnapshot = { published: false, sections: [] };

// Public projection only. Never persist creator IDs, admin rows or inactive items.
export function validatePublicRestaurant(value: unknown): PublicRestaurantSnapshot {
  if (!object(value) || typeof value.published !== 'boolean' || !Array.isArray(value.sections)) throw Error('Invalid menu snapshot.');
  if (!value.published) {
    if (value.sections.length) throw Error('Hidden menu contains rows.');
    return hidden;
  }
  const categories = new Set<string>(), items = new Set<string>();
  return { published: true, sections: value.sections.map(section => {
    if (!object(section) || !object(section.category) || !Array.isArray(section.items)) throw Error('Invalid menu section.');
    const { id, name, is_active } = section.category;
    if (!text(id) || !text(name) || is_active !== true || categories.has(id)) throw Error('Invalid menu category.');
    categories.add(id);
    return { category: { id, name, is_active: true as const }, items: section.items.map(item => {
      if (!object(item) || !text(item.id) || items.has(item.id) || item.category_id !== id || !text(item.name)
        || !(item.description === null || typeof item.description === 'string')
        || typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price < 0) throw Error('Invalid menu item.');
      items.add(item.id);
      return { id: item.id, category_id: id, name: item.name, description: item.description, price: item.price };
    }) };
  }) };
}

export function createPublicRestaurantRepository(store: PublicSnapshotStore, fetchPublished: () => Promise<PublicRestaurantSnapshot>) {
  const serialize = createKeyedMutationSerializer();
  let hiddenAt: string | null = null;
  let hideGeneration = 0;
  const hiddenSnapshot = () => ({ data: hidden, saved_at: hiddenAt! });
  const run = <T>(task: () => Promise<T>) => serialize('public-restaurant', task);
  const repository = createPublicSnapshotRepository(store, async () => {
    const data = await fetchPublished();
    if (!data.published) hiddenAt = new Date().toISOString();
    return data;
  }, validatePublicRestaurant);
  return {
    async read() {
      if (hiddenAt) return hiddenSnapshot();
      const snapshot = await repository.read();
      return hiddenAt ? hiddenSnapshot() : snapshot;
    },
    refresh: () => run(async () => {
      const generation = hideGeneration;
      const snapshot = await repository.refresh();
      if (!snapshot) throw Error('Menu persistence missing.');
      if (generation !== hideGeneration && hiddenAt) return hiddenSnapshot();
      hiddenAt = null;
      return snapshot;
    }),
    // An acknowledged local admin unpublication must win over pending reads.
    // If disk fails, suppress the menu within this process and report failure.
    hide: () => {
      ++hideGeneration;
      const savedAt = new Date().toISOString();
      hiddenAt = savedAt;
      return run(async () => {
        hiddenAt = savedAt;
        await store.replace({ payload: JSON.stringify(hidden), saved_at: savedAt });
      });
    },
  };
}
