import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../types/database.types';
import { DEFAULT_READ_TIMEOUT_MS } from '../../utils/async.utils';
import { createPublicSnapshotStore } from './public-announcement-store';
import { PUBLIC_RESTAURANT_SNAPSHOT_ID } from './public-announcement-store.types';
import { createPublicRestaurantRepository, validatePublicRestaurant } from './public-restaurant-repository.core';
import { devWarn } from '../../lib/client-diagnostics';

async function fetchPublishedMenu() {
  // Same anonymous public transport as other visitor data; no staff credentials.
  const client = createClient<Database>(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_READ_TIMEOUT_MS);
  const publication = async () => {
    const result = await client.rpc('is_restaurant_menu_published').abortSignal(controller.signal);
    if (result.error) throw result.error;
    if (typeof result.data !== 'boolean') throw Error('Unknown menu publication.');
    return result.data;
  };
  try {
    if (!await publication()) return { published: false, sections: [] };
    const [categories, items] = await Promise.all([
      client.from('restaurant_menu_categories').select('id,name,is_active,sort_order',{count:'exact'}).eq('is_active',true).order('sort_order').order('name').order('id').abortSignal(controller.signal),
      client.from('restaurant_menu_items').select('id,category_id,name,description,price,is_available,sort_order',{count:'exact'}).eq('is_available',true).order('sort_order').order('name').order('id').abortSignal(controller.signal),
    ]);
    if (categories.error) throw categories.error;
    if (items.error) throw items.error;
    if (!Array.isArray(categories.data) || !Array.isArray(items.data) || categories.count !== categories.data.length || items.count !== items.data.length) throw Error('Incomplete published menu.');
    if (!await publication()) return { published: false, sections: [] };
    return validatePublicRestaurant({ published: true, sections: categories.data.map(category => ({
      category, items: items.data.filter(item=>item.category_id===category.id && item.is_available === true),
    })) });
  } finally { clearTimeout(timer); controller.abort(); }
}
const repository = createPublicRestaurantRepository(createPublicSnapshotStore(PUBLIC_RESTAURANT_SNAPSHOT_ID), fetchPublishedMenu);
export async function readPublicRestaurantMenu() {
  try { return await repository.read(); }
  catch (error) { devWarn('Could not read public restaurant snapshot.', error); return null; }
}
export const refreshPublicRestaurantMenu = repository.refresh;
export const hidePublicRestaurantMenu = repository.hide;
