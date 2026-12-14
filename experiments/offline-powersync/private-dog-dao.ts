import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common';
import type { CachedResource } from '../../src/services/client-read-cache.service';
import type { BasicDog, DogProfile } from '../../src/services/dogs.service';

type Details = Pick<DogProfile, 'id' | 'breed' | 'birth_date' | 'sex' | 'weight_kg'>;
export type DogCatalog = { dogs: CachedResource<BasicDog[]>; details: CachedResource<Details>[] };
type Database = Pick<CommonPowerSyncDatabase,'getAll'|'writeTransaction'|'watch'>;
const schemaVersion=1;
const rowId=(scope:string,dogId:string)=>JSON.stringify([scope,dogId]);
const dateValid=(value:string)=>typeof value==='string'&&Number.isFinite(Date.parse(value));

function validate(scope:string, catalog:DogCatalog) {
  const {dogs,details}=catalog;
  if(!scope||dogs.version!==1||dogs.scope!==scope||dogs.resource!=='dogs'||!dateValid(dogs.saved_at)||!Array.isArray(dogs.data)||!Array.isArray(details))
    throw Error('Invalid dog catalog envelope.');
  const ids=new Set<string>();
  for(const dog of dogs.data) {
    if(!dog||typeof dog.id!=='string'||!dog.id||ids.has(dog.id)||typeof dog.name!=='string'||!dog.name.trim()
      ||typeof dog.avatar_key!=='string'||typeof dog.avatar_color!=='string'||typeof dog.is_active!=='boolean'
      ||typeof dog.created_at!=='string'||typeof dog.updated_at!=='string'
      ||!(dog.photo_path===null||typeof dog.photo_path==='string'&&dog.photo_path.startsWith(scope+'/'+dog.id+'/')))
      throw Error('Invalid or foreign dog row.');
    ids.add(dog.id);
  }
  const detailed=new Set<string>();
  for(const item of details) {
    const d=item.data;
    if(!d||item.version!==1||item.scope!==scope||item.resource!=='dog-details:'+d.id||!dateValid(item.saved_at)||!ids.has(d.id)||detailed.has(d.id)
      ||!(d.breed===null||typeof d.breed==='string')||!(d.birth_date===null||typeof d.birth_date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d.birth_date))
      ||![null,'male','female','unknown'].includes(d.sex)||!(d.weight_kg===null||Number.isFinite(d.weight_kg)&&d.weight_kg>=0))throw Error('Invalid or foreign dog details.');
    detailed.add(d.id);
  }
}
async function writeCatalog(tx:Transaction,scope:string,catalog:DogCatalog,assertCurrent:()=>void) {
  assertCurrent();
  await tx.execute('DELETE FROM private_dog_details WHERE scope = ?',[scope]);
  await tx.execute('DELETE FROM private_dogs WHERE scope = ?',[scope]);
  for(const d of catalog.dogs.data)await tx.execute(
    'INSERT INTO private_dogs (id, scope, dog_id, name, avatar_key, avatar_color, photo_path, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [rowId(scope,d.id),scope,d.id,d.name,d.avatar_key,d.avatar_color,d.photo_path,d.is_active?1:0,d.created_at,d.updated_at]);
  for(const item of catalog.details) {
    const d=item.data;
    await tx.execute('INSERT INTO private_dog_details (id, scope, dog_id, saved_at, breed, birth_date, sex, weight_kg) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [rowId(scope,d.id),scope,d.id,item.saved_at,d.breed,d.birth_date,d.sex,d.weight_kg]);
  }
  await tx.execute('INSERT OR REPLACE INTO dog_catalog_state (id, scope, saved_at, schema_version) VALUES (?, ?, ?, ?)',
    [scope,scope,catalog.dogs.saved_at,schemaVersion]);
  assertCurrent(); // A revocation throws, rolling back rows AND marker together.
}
type JoinedRow = Omit<BasicDog,'id'|'is_active'> & {
  catalog_saved_at:string; schema_version:number; dog_id:string|null; is_active:number|null;
  detail_saved_at:string|null; breed:string|null; birth_date:string|null; sex:Details['sex']; weight_kg:number|null;
};

const CATALOG_QUERY=`SELECT s.saved_at AS catalog_saved_at, s.schema_version, d.dog_id,
        d.name,d.avatar_key,d.avatar_color,d.photo_path,d.is_active,d.created_at,d.updated_at,
        p.saved_at AS detail_saved_at,p.breed,p.birth_date,p.sex,p.weight_kg
        FROM dog_catalog_state s LEFT JOIN private_dogs d ON d.scope=s.scope
        LEFT JOIN private_dog_details p ON p.scope=d.scope AND p.dog_id=d.dog_id
        WHERE s.id=? AND s.scope=? ORDER BY d.created_at,d.name,d.dog_id`;
function project(scope:string,rows:JoinedRow[]):DogCatalog|null {
  if(!rows.length)return null;
  if(rows[0].schema_version!==schemaVersion)throw Error('Unsupported local schema version.');
  const catalog:DogCatalog={dogs:{version:1,scope,resource:'dogs',saved_at:rows[0].catalog_saved_at,data:[]},details:[]};
  for(const row of rows) {
    if(row.dog_id===null)continue;
    catalog.dogs.data.push({id:row.dog_id,name:row.name,avatar_key:row.avatar_key,avatar_color:row.avatar_color,
      photo_path:row.photo_path,is_active:row.is_active===1,created_at:row.created_at,updated_at:row.updated_at});
    if(row.detail_saved_at!==null)catalog.details.push({version:1,scope,resource:'dog-details:'+row.dog_id,saved_at:row.detail_saved_at,
      data:{id:row.dog_id,breed:row.breed,birth_date:row.birth_date,sex:row.sex,weight_kg:row.weight_kg}});
  }
  validate(scope,catalog);
  return catalog;
}

// DAO candidate; caller supplies an already-authorized account and generation guard.
// No remote transport and no AsyncStorage mutation. The old store is not deleted.
export function createPrivateDogDao(db:Database) {
  return {
    async importLegacy(scope:string,catalog:DogCatalog,assertCurrent:()=>void) {
      validate(scope,catalog);
      return db.writeTransaction(async tx=>{
        assertCurrent();
        const state=await tx.getOptional<{schema_version:number}>('SELECT schema_version FROM dog_catalog_state WHERE id = ? AND scope = ?',[scope,scope]);
        if(state) {
          if(state.schema_version!==schemaVersion)throw Error('Unsupported local schema version.');
          assertCurrent();
          return 'already-imported' as const;
        }
        await writeCatalog(tx,scope,catalog,assertCurrent);
        return 'imported' as const;
      });
    },
    async replace(scope:string,catalog:DogCatalog,assertCurrent:()=>void) {
      validate(scope,catalog);
      await db.writeTransaction(async tx=>{
        const state=await tx.getOptional<{schema_version:number}>('SELECT schema_version FROM dog_catalog_state WHERE id = ? AND scope = ?',[scope,scope]);
        if(state&&state.schema_version!==schemaVersion)throw Error('Unsupported local schema version.');
        // A successful dog-list refresh does not prove that every detail fetch
        // succeeded. Retain known details only for dogs still in the new catalog.
        const previous=await tx.getAll<Details & {dog_id:string;saved_at:string}>(
          'SELECT dog_id,saved_at,breed,birth_date,sex,weight_kg FROM private_dog_details WHERE scope=?',[scope]);
        const known=new Set(catalog.details.map(item=>item.data.id));
        const ids=new Set(catalog.dogs.data.map(dog=>dog.id));
        const retained=previous.filter(row=>ids.has(row.dog_id)&&!known.has(row.dog_id)).map(row=>({
          version:1 as const,scope,resource:'dog-details:'+row.dog_id,saved_at:row.saved_at,
          data:{id:row.dog_id,breed:row.breed,birth_date:row.birth_date,sex:row.sex,weight_kg:row.weight_kg},
        }));
        const merged={dogs:catalog.dogs,details:[...catalog.details,...retained]};
        validate(scope,merged);
        await writeCatalog(tx,scope,merged,assertCurrent);
      });
    },
    async read(scope:string,assertCurrent:()=>void):Promise<DogCatalog|null> {
      assertCurrent();
      // One query observes one database snapshot, even during a replacement.
      const rows=await db.getAll<JoinedRow>(CATALOG_QUERY,[scope,scope]);
      assertCurrent();
      return project(scope,rows);
    },
    async *observe(scope:string,assertCurrent:()=>void,signal:AbortSignal) {
      assertCurrent();
      for await(const result of db.watch(CATALOG_QUERY,[scope,scope],{signal})) {
        if(signal.aborted)return;
        assertCurrent();
        yield project(scope,(result.rows?._array??[]) as JoinedRow[]);
      }
    },
  };
}
