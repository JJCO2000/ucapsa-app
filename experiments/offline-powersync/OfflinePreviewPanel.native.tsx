import { useState } from 'react';
import { Button, Modal, ScrollView, Text, View } from 'react-native';
import { PowerSyncDatabase } from '@powersync/react-native';
import * as SecureStore from 'expo-secure-store';
import { uuid } from 'expo-modules-core';
import { createPrivateDogDao, type DogCatalog } from './private-dog-dao';
import { privateDogSchema } from './private-dog-schema';
import { isOfflineDataStale } from '../../src/utils/offline-freshness';
import { publicAnnouncementStore } from '../../src/services/offline/public-announcement-store';

const scope = 'synthetic-test-A';
const keyName = 'ucapsa.test.private-dog-key.v1';
const allowed = () => undefined; // Synthetic records, never an authorization bypass.
async function runPilot(): Promise<string[]> {
  const results: string[] = [];
  let key = await SecureStore.getItemAsync(keyName);
  if (!key) {
    key = uuid.v4() + uuid.v4();
    await SecureStore.setItemAsync(keyName, key);
  }
  if (await SecureStore.getItemAsync(keyName) !== key) throw Error('SecureStore no recuperó la clave.');
  const db = new PowerSyncDatabase({
    schema: privateDogSchema,
    database: { dbFilename: 'ucapsa-test-private-dogs-v1.sqlite', sqliteOptions: { encryptionKey: key } },
  });
  try {
    await db.init();
    const version = await db.getAll<Record<string, unknown>>('PRAGMA cipher_version');
    if (!version.some(row => Object.values(row).some(value => typeof value === 'string' && value.length > 0))) throw Error('SQLCipher no está disponible.');
    results.push('SQLCipher activo y clave recuperable.');
    const dao = createPrivateDogDao(db);
    const previous = await dao.read(scope, allowed);
    const old = new Date(Date.now() - 7 * 86400000).toISOString();
    const catalog: DogCatalog = { dogs: {version:1,scope,resource:'dogs',saved_at:old,data:[{
      id:'synthetic-dog',name:'Perro de prueba',avatar_key:'dog_face',avatar_color:'#7A151E',photo_path:null,is_active:true,created_at:old,updated_at:old,
    }]},details:[] };
    const result = await dao.importLegacy(scope,catalog,allowed);
    const saved = await dao.read(scope,allowed);
    if (!saved || saved.dogs.data[0]?.name !== 'Perro de prueba' || !isOfflineDataStale(saved.dogs.saved_at)) throw Error('No se conservó el catálogo de 7 días.');
    if (previous && (result !== 'already-imported' || saved.dogs.saved_at !== previous.dogs.saved_at)) throw Error('El catálogo anterior fue sobrescrito.');
    results.push(previous ? 'Datos anteriores recuperados sin sobrescribir.' : 'Datos sintéticos guardados. Cierra y reabre para verificar persistencia.');
    results.push('7 días sin actualizar: datos visibles; corresponde advertencia.');
    if (await dao.read('synthetic-test-B',allowed) !== null) throw Error('Otra cuenta ve datos ajenos.');
    if (await db.getNextCrudTransaction() !== null) throw Error('Datos sintéticos entraron en la cola de subida.');
    results.push('Aislamiento lógico y cero operaciones de subida.');
    await publicAnnouncementStore.read();
    results.push('Base pública abierta con SQLCipher habilitado.');
    return results;
  } finally {
    await db.close();
  }
}
export function OfflinePreviewPanel() {
  const [open,setOpen] = useState(false);
  const [running,setRunning] = useState(false);
  const [results,setResults] = useState<string[]>([]);
  return <View style={{backgroundColor:'#fff'}}>
    <Text style={{color:'#7A151E',textAlign:'center',fontWeight:'600',paddingTop:4}}>UCAPSA TEST · Los registros de la app son reales.</Text>
    <Button title="UCAPSA TEST · Prueba offline" onPress={()=>setOpen(true)}/>
    <Modal visible={open} animationType="slide" onRequestClose={()=>setOpen(false)}>
      <ScrollView contentContainerStyle={{padding:24,paddingTop:64,gap:16}}>
        <Text style={{fontSize:24,fontWeight:'bold'}}>Prueba local Android</Text>
        <Text>Utiliza datos sintéticos. Activa modo avión, ejecuta la prueba, cierra completamente la aplicación y repite.</Text>
        <Button title={running?'Comprobando…':'Ejecutar prueba local'} disabled={running} onPress={()=>{setRunning(true);setResults([]);void runPilot().then(setResults).catch((error:unknown)=>setResults(['FALLO: '+(error instanceof Error?error.message:String(error))])).finally(()=>setRunning(false));}}/>
        {results.map((result,index)=><Text key={index} selectable>{result}</Text>)}
        <Button title="Volver a UCAPSA TEST" onPress={()=>setOpen(false)}/>
      </ScrollView>
    </Modal>
  </View>;
}
