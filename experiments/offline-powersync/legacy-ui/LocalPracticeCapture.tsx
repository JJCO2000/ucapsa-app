import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ucapsaBrand } from '../../../src/constants/brand';
import { useRestrictedSnapshot } from './useRestrictedSnapshot';
import { readClientPrograms, subscribeClientPrograms } from '../../../src/services/client-programs.repository';
import { getProgramEnrollmentDogName } from '../../../src/services/programs.domain';
import { beginOfflinePractice, localPracticePrograms, queueOfflinePractice, type OfflinePracticeDraft, type OfflinePracticeSubmission } from '../../../src/services/practice-capture.service';
import { devWarn } from '../../../src/lib/client-diagnostics';
import type { PracticeDifficulty } from '../../../src/types/app.types';

export function LocalPracticeCapture({userId}:{userId:string}) {
  const snapshot = useRestrictedSnapshot(userId,readClientPrograms,subscribeClientPrograms);
  const programs = localPracticePrograms(userId,snapshot?.data ?? []);
  const [draft,setDraft] = useState<OfflinePracticeDraft|null>(null);
  const [difficulty,setDifficulty] = useState<PracticeDifficulty|null>(null);
  const [note,setNote] = useState('');
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  const [submitted,setSubmitted] = useState(false);
  const lock = useRef(false);
  const submission = useRef<OfflinePracticeSubmission|null>(null);
  const active = useRef(false);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const selected = programs.find(row=>row.enrollment.id===draft?.enrollmentId);
  function start(enrollmentId:string) {
    if(lock.current || draft)return;
    setMessage('');setDifficulty(null);setNote('');setSubmitted(false);submission.current=null;
    setDraft(beginOfflinePractice(userId,enrollmentId));
  }
  function cancel() {
    if(lock.current)return;
    setDraft(null);setDifficulty(null);setNote('');setSubmitted(false);submission.current=null;setMessage('');
  }
  async function persist() {
    if(lock.current || !draft || draft.userId!==userId || !difficulty || !selected)return;
    lock.current=true;setSaving(true);setMessage('');
    // Freeze original time and operation ID before the first disk attempt;
    // double taps and retries cannot create another practice.
    const payload = submission.current ?? {...draft,completedAt:new Date().toISOString(),difficulty,note};
    submission.current=payload;setSubmitted(true);
    try {
      await queueOfflinePractice(payload);
      if(active.current) {
        setDraft(null);setDifficulty(null);setNote('');setSubmitted(false);submission.current=null;
        setMessage('Práctica guardada en este dispositivo. Pendiente de sincronizar.');
      }
    } catch(error) {
      devWarn('Could not queue restricted practice.',error);
      if(active.current)setMessage(error instanceof Error?error.message:'No se pudo guardar. Reintenta.');
    } finally {
      lock.current=false;if(active.current)setSaving(false);
    }
  }
  return <View style={styles.card}>
    {draft ? <>
      <Text style={styles.title}>Práctica con {selected?getProgramEnrollmentDogName(selected):'tu perro'}</Text>
      {!selected?<Text style={styles.body}>La inscripción ya no está disponible. No se enviará esta práctica.</Text>:null}
      <Text style={styles.body}>¿Cómo les fue?</Text>
      <View style={styles.row}>{([['easy','Fácil'],['good','Bien'],['hard','Difícil']] as const).map(([value,label])=>
        <Pressable key={value} accessibilityRole="button" accessibilityState={{selected:difficulty===value,disabled:submitted}}
          disabled={submitted||saving} onPress={()=>setDifficulty(value)} style={[styles.choice,difficulty===value&&styles.selected]}>
          <Text style={styles.body}>{label}</Text>
        </Pressable>)}</View>
      <TextInput style={styles.input} multiline maxLength={500} value={note} onChangeText={setNote}
        placeholder="Nota opcional" placeholderTextColor={ucapsaBrand.colors.muted} editable={!submitted&&!saving}/>
      <Pressable accessibilityRole="button" disabled={!selected||!difficulty||saving} onPress={()=>void persist()}
        style={[styles.button,(!selected||!difficulty||saving)&&styles.disabled]}>
        <Text style={styles.buttonText}>{saving?'Guardando…':submitted?'Reintentar guardado':'Guardar práctica'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={saving} onPress={cancel} style={styles.choice}><Text style={styles.body}>Cancelar</Text></Pressable>
    </> : <>
      <Text style={styles.title}>Registrar práctica</Text>
      {!snapshot?<Text style={styles.body}>Inscripciones sin descargar.</Text>:programs.length===0?<Text style={styles.body}>Sin inscripciones activas en la última consulta.</Text>:
        programs.map(row=><Pressable key={row.enrollment.id} accessibilityRole="button" onPress={()=>start(row.enrollment.id)} style={styles.choice}>
          <Text style={styles.body}>Practicar con {getProgramEnrollmentDogName(row)} · {row.program.name}</Text>
        </Pressable>)}
    </>}
    {message?<Text accessibilityLiveRegion="polite" style={styles.body}>{message}</Text>:null}
  </View>;
}
const styles=StyleSheet.create({
  card:{padding:14,borderWidth:1,borderColor:ucapsaBrand.colors.border,borderRadius:16,gap:8},
  title:{fontSize:16,fontWeight:'800',color:ucapsaBrand.colors.text},
  body:{fontSize:15,lineHeight:21,color:ucapsaBrand.colors.text},
  row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  choice:{minHeight:44,borderWidth:1,borderColor:ucapsaBrand.colors.border,borderRadius:10,padding:10,justifyContent:'center'},
  selected:{borderColor:ucapsaBrand.colors.red,borderWidth:2},
  input:{minHeight:70,padding:10,borderWidth:1,borderColor:ucapsaBrand.colors.border,borderRadius:10,color:ucapsaBrand.colors.text},
  button:{minHeight:48,backgroundColor:ucapsaBrand.colors.red,borderRadius:10,justifyContent:'center',alignItems:'center'},
  buttonText:{color:ucapsaBrand.colors.surface,fontWeight:'800'},
  disabled:{opacity:0.45},
});
