import { useCallback, useEffect, useState } from 'react';
import { AppState, Image, StyleSheet, Text, View } from 'react-native';
import { Calendar } from 'react-native-calendars';
import { ucapsaBrand } from '../../../src/constants/brand';
import { useRestrictedSnapshot } from './useRestrictedSnapshot';
import { readClientAnnouncements, subscribeClientAnnouncements } from '../../../src/services/client-announcements.repository';
import { readClientCalendar, subscribeClientCalendar } from '../../../src/services/client-calendar.repository';
import { readClientClassSchedules, subscribeClientClassSchedules } from '../../../src/services/client-class-schedules.repository';
import { readClientAchievementCatalog, subscribeClientAchievementCatalog, projectClientAchievements } from '../../../src/services/client-achievements-local';
import { readClientDogDetails, subscribeClientDogDetails } from '../../../src/services/client-dog-details.repository';
import { readLocalDogPhoto } from '../../../src/services/local-dog-photos.service';
import type { BasicDog } from '../../../src/services/dogs.service';
import { readClientDogs, subscribeClientDogs } from '../../../src/services/client-dogs.repository';
import { readClientPrograms, subscribeClientPrograms } from '../../../src/services/client-programs.repository';
import { readClientIntroAgenda, subscribeClientIntroAgenda } from '../../../src/services/client-intro-agenda.repository';
import { readClientClassRsvp, subscribeClientClassRsvp, type ClassRsvpSnapshot } from '../../../src/services/client-class-rsvp.repository';
import { formatProgramScheduleName, formatProgramScheduleDetailLabel } from '../../../src/services/programs.domain';
import { announcementDateKey, expandClassOccurrences } from '../../../src/utils/calendar-occurrences.utils';
import { expandEventOccurrences, formatDateKey, todayKey, toDateKey } from '../../../src/utils/events.utils';
import { isOfflineDataStale, OFFLINE_STALE_AFTER_MS } from '../../../src/utils/offline-freshness';

import { readClientMembershipSummary, subscribeClientMembershipSummary, readClientPaymentSummary, subscribeClientPaymentSummary } from '../../../src/services/client-account-summary.repository';
import { getMembershipStatusLabel, formatDate } from '../../../src/services/memberships.domain';
import { money } from '../../../src/utils/paymentPresentation';

import { LocalPracticeCapture } from './LocalPracticeCapture';
import { readClientPractice, subscribeClientPractice } from '../../../src/services/practice-activity.service';

export type RestrictedSection = 'account'|'calendar'|'announcements'|'dogs'|'membership'|'payments'|'practice';
type SnapshotInfo = {saved_at:string;legacy?:boolean}|null;
function SourceStatus({snapshot,label}: {snapshot:SnapshotInfo;label:string}) {
  const [now,setNow]=useState(Date.now);
  const savedAt=snapshot?.saved_at;
  useEffect(()=>{
    const clock=()=>setNow(Date.now());
    clock();
    const sub=AppState.addEventListener('change',state=>{if(state==='active')clock();});
    const remaining=Date.parse(savedAt??'')+OFFLINE_STALE_AFTER_MS-Date.now();
    const timer=Number.isFinite(remaining)&&remaining>0&&remaining<=OFFLINE_STALE_AFTER_MS?setTimeout(clock,remaining+1):null;
    return()=>{sub.remove();if(timer!==null)clearTimeout(timer);};
  },[savedAt]);
  if(!snapshot)return <Text style={styles.muted}>{label}: información sin descargar.</Text>;
  return <>
    {snapshot.legacy?<Text style={styles.muted}>{label}: copia anterior, no se ha verificado que esté completa.</Text>:null}
    {isOfflineDataStale(savedAt,now)?<Text style={styles.warning}>{label}: sin actualizar durante 72 horas o más.</Text>:null}
  </>;
}
function LocalAnnouncements({userId}:{userId:string}) {
  const snapshot=useRestrictedSnapshot(userId,readClientAnnouncements,subscribeClientAnnouncements);
  return <>
    <Text style={styles.heading}>Avisos UCAPSA</Text>
    <SourceStatus snapshot={snapshot} label="Avisos" />
    {snapshot?.data.length===0?<Text style={styles.muted}>No hay avisos en la última copia guardada.</Text>:null}
    {snapshot?.data.map(row=><View key={row.id} style={styles.card}>
      <Text style={styles.title}>{row.title}</Text>
      {row.announcement_date?<Text style={styles.muted}>{formatDateKey(announcementDateKey(row)??row.announcement_date)}</Text>:null}
      <Text style={styles.body}>{row.content}</Text>
    </View>)}
  </>;
}
function LocalDogDetails({userId,dog}:{userId:string;dog:BasicDog}) {
  const read=useCallback((id:string)=>readClientDogDetails(id,dog.id),[dog.id]);
  const subscribe=useCallback((id:string,listener:Parameters<typeof subscribeClientDogDetails>[2])=>subscribeClientDogDetails(id,dog.id,listener),[dog.id]);
  const snapshot=useRestrictedSnapshot(userId,read,subscribe,dog.id);
  const photo=readLocalDogPhoto(userId,dog);
  const data=snapshot?.data;
  return <>
    {photo?<Image source={{uri:photo}} style={{width:86,height:86,borderRadius:16}} accessibilityLabel={'Foto de '+dog.name}/>:null}
    <SourceStatus snapshot={snapshot} label="Ficha" />
    {data?<><Text style={styles.body}>Raza: {data.breed??'No indicada'}</Text>
    <Text style={styles.body}>Nacimiento: {data.birth_date??'No indicado'}</Text>
    <Text style={styles.body}>Sexo: {data.sex==='female'?'Hembra':data.sex==='male'?'Macho':'No indicado'}</Text>
    <Text style={styles.body}>Peso: {data.weight_kg===null?'No indicado':data.weight_kg+' kg'}</Text></>:null}
  </>;
}
function LocalDogs({userId}:{userId:string}) {
  const snapshot=useRestrictedSnapshot(userId,readClientDogs,subscribeClientDogs);
  const programs=useRestrictedSnapshot(userId,readClientPrograms,subscribeClientPrograms);
  const achievements=useRestrictedSnapshot(userId,readClientAchievementCatalog,subscribeClientAchievementCatalog);
  return <>
    <Text style={styles.heading}>Mis perros</Text>
    <SourceStatus snapshot={snapshot} label="Perros" />
    {snapshot?.data.length===0?<Text style={styles.muted}>Sin perros en la última copia guardada.</Text>:null}
    <SourceStatus snapshot={programs} label="Inscripciones" />
    <SourceStatus snapshot={achievements} label="Logros oficiales" />
    {snapshot?.data.map(dog=><View key={dog.id} style={styles.card}>
      <Text style={styles.title}>{dog.name}</Text>
      {!dog.is_active?<Text style={styles.muted}>Inactivo</Text>:null}
      <LocalDogDetails key={dog.id} userId={userId} dog={dog}/>
      {programs?.data.filter(row=>row.enrollment.user_id===userId&&row.enrollment.dog_id===dog.id).map(row=><Text key={row.enrollment.id} style={styles.body}>{row.program?.name??'Programa'} · {row.attendances?.length??0} asistencias guardadas</Text>)}
      {achievements?projectClientAchievements(achievements.data,dog.id,programs?.data).map(item=><View key={item.definition.code} style={styles.detail}>
        <Text style={styles.title}>{item.definition.title}</Text>
        <Text style={styles.muted}>{item.unlocked?'Reconocimiento confirmado en la última consulta':'Sin reconocimiento en la última consulta'}{item.progressTarget!=null&&item.progressCurrent!=null?' · '+item.progressCurrent+'/'+item.progressTarget+' asistencias guardadas':''}</Text>
      </View>):null}
    </View>)}
  </>;
}
function LocalMembership({userId}:{userId:string}) {
  const snapshot=useRestrictedSnapshot(userId,readClientMembershipSummary,subscribeClientMembershipSummary);
  const data=snapshot?.data;
  return <>
    <Text style={styles.heading}>Membresía</Text>
    <SourceStatus snapshot={snapshot} label="Membresía" />
    {data?<View style={styles.card}>
      <Text style={styles.muted}>Estado en la última consulta</Text>
      <Text style={styles.title}>{data.status?getMembershipStatusLabel(data.status):'Sin membresía en la copia guardada'}</Text>
      {data.status && data.status!=='none' && data.member_number?<Text style={styles.body}>Número de socio: {data.member_number}</Text>:null}
      {data.status && data.status!=='none' && data.start_date?<Text style={styles.body}>Inicio: {formatDate(data.start_date)}</Text>:null}
    </View>:null}
    <Text style={styles.muted}>La credencial QR y las solicitudes de membresía requieren verificación en línea.</Text>
  </>;
}
function LocalPayments({userId}:{userId:string}) {
  const snapshot=useRestrictedSnapshot(userId,readClientPaymentSummary,subscribeClientPaymentSummary);
  const data=snapshot?.data;
  return <>
    <Text style={styles.heading}>Pagos</Text>
    <SourceStatus snapshot={snapshot} label="Saldo" />
    {data?<View style={styles.card}>
      <Text style={styles.muted}>Saldo en la última consulta</Text>
      <Text style={styles.title}>{money(data.outstanding_total)}</Text>
      <Text style={styles.body}>Cargos por atender: {money(data.attention_total)}</Text>
      <Text style={styles.body}>Cargos futuros: {money(data.future_total)}</Text>
      <Text style={styles.body}>Cargos vencidos en la última consulta: {data.overdue_count}</Text>
      {data.legacy_membership_pending?<Text style={styles.muted}>Comprobante de membresía en revisión en la última consulta.</Text>:null}
    </View>:null}
    <Text style={styles.muted}>El saldo guardado no verifica pagos actuales. El detalle de movimientos y los datos bancarios requieren conexión.</Text>
  </>;
}
function LocalPractice({userId}:{userId:string}) {
  const snapshot=useRestrictedSnapshot(userId,readClientPractice,subscribeClientPractice);
  const activity=snapshot?.data;
  return <>
    <Text style={styles.heading}>Prácticas</Text>
    <LocalPracticeCapture key={userId} userId={userId}/>
    <SourceStatus snapshot={activity?.savedAt?{saved_at:activity.savedAt,legacy:!activity.complete}:null} label="Historial de prácticas" />
    {activity?.queueUnavailable?<Text style={styles.muted}>No se pudo consultar la cola local. Tus registros no se borraron.</Text>:null}
    {activity?.entries.length===0&&activity.complete&&!activity.queueUnavailable?<Text style={styles.muted}>Sin prácticas en la última copia guardada.</Text>:null}
    {activity?.entries.map(entry=><View key={entry.clientEventId??entry.id} style={styles.card}>
      <Text style={styles.title}>{entry.dogName||'Práctica'}</Text>
      <Text style={styles.body}>{formatDate(entry.completedAt)} · {entry.difficulty==='easy'?'Fácil':entry.difficulty==='good'?'Bien':'Difícil'}</Text>
      <Text style={styles.muted}>{entry.syncStatus==='synced'?'Confirmada':entry.syncStatus==='pending'?'Guardada · por sincronizar':'Requiere revisión'}</Text>
      {entry.syncStatus==='rejected'&&entry.syncMessage?<Text style={styles.muted}>{entry.syncMessage}</Text>:null}
      {entry.note?<Text style={styles.body}>{entry.note}</Text>:null}
    </View>)}
  </>;
}
// Read the exact occurrence snapshot only. The normal RSVP hook is deliberately
// NOT used here because it also refreshes and exposes a server write.
function LocalRsvp({userId,enrollmentId,date}:{userId:string;enrollmentId:string;date:string}) {
  const read=useCallback((id:string)=>readClientClassRsvp(id,enrollmentId,date),[enrollmentId,date]);
  const subscribe=useCallback((id:string,listener:(snapshot:ClassRsvpSnapshot)=>void)=>subscribeClientClassRsvp(id,enrollmentId,date,listener),[enrollmentId,date]);
  const snapshot=useRestrictedSnapshot(userId,read,subscribe,JSON.stringify([enrollmentId,date]));
  return <>
    <Text style={styles.muted}>Respuesta: {!snapshot?'Sin descargar':snapshot.data?.response==='yes'?'Sí asistiré':snapshot.data?.response==='no'?'No asistiré':'Sin respuesta en la última consulta'}</Text>
    {snapshot?<SourceStatus snapshot={snapshot} label="Confirmación" />:null}
  </>;
}
function LocalCalendar({userId}:{userId:string}) {
  const [date,setDate]=useState(todayKey);
  const agenda=useRestrictedSnapshot(userId,readClientCalendar,subscribeClientCalendar);
  const classes=useRestrictedSnapshot(userId,readClientClassSchedules,subscribeClientClassSchedules);
  const announcements=useRestrictedSnapshot(userId,readClientAnnouncements,subscribeClientAnnouncements);
  const programs=useRestrictedSnapshot(userId,readClientPrograms,subscribeClientPrograms);
  const intro=useRestrictedSnapshot(userId,readClientIntroAgenda,subscribeClientIntroAgenda);
  const dogs=useRestrictedSnapshot(userId,readClientDogs,subscribeClientDogs);
  const events=agenda?expandEventOccurrences(agenda.data.events,agenda.data.cancellations).filter(row=>toDateKey(row.start_date)===date):[];
  const dayClasses=classes?expandClassOccurrences(classes.data.schedules,classes.data.programs,[date],classes.data.cancellations):[];
  const dayAnnouncements=announcements?.data.filter(row=>announcementDateKey(row)===date)??[];
  const complete=[agenda,classes,announcements].every((snapshot:SnapshotInfo)=>snapshot&&!snapshot.legacy);
  return <>
    <Text style={styles.heading}>Calendario</Text>
    <Calendar current={date} onDayPress={day=>setDate(day.dateString)} markedDates={{[date]:{selected:true,selectedColor:ucapsaBrand.colors.red}}} />
    <Text style={styles.heading}>{formatDateKey(date)}</Text>
    <SourceStatus snapshot={agenda} label="Eventos" />
    <SourceStatus snapshot={classes} label="Horarios" />
    <SourceStatus snapshot={announcements} label="Avisos" />
    {!complete?<Text style={styles.muted}>Disponibilidad sin verificar: puede faltar información.</Text>:null}
    {complete&&events.length===0&&dayClasses.length===0&&dayAnnouncements.length===0?<Text style={styles.muted}>Sin actividades en la última copia guardada.</Text>:null}
    {dayClasses.map(row=><View key={row.id} style={styles.card}>
      <Text style={styles.title}>{row.program?.code==='puppy'?'Puppy · ':''}{formatProgramScheduleName(row.schedule,row.program)}</Text>
      <Text style={styles.body}>{String(row.schedule.start_time??'').slice(0,5)} · {formatProgramScheduleDetailLabel(row.schedule)}</Text>
      {row.cancellation?<Text style={styles.warning}>Cancelada{row.cancellation.reason?' · '+row.cancellation.reason:''}</Text>:null}
      {programs?.data.filter(item=>item.enrollment.user_id===userId&&item.enrollment.status==='active'&&item.enrollment.schedule_id===row.schedule.id
        &&(item.enrollment.access_mode==='membership'||(item.enrollment.card_started_on&&item.enrollment.card_expires_on&&date>=item.enrollment.card_started_on&&date<=item.enrollment.card_expires_on)))
        .map(item=><View key={item.enrollment.id} style={styles.detail}>
          <Text style={styles.title}>{item.enrollment.dog_name||'Tu perro'} · Inscripción guardada</Text>
          <LocalRsvp userId={userId} enrollmentId={item.enrollment.id} date={date}/>
        </View>)}
      {intro?.data.filter(plan=>plan.user_id===userId&&plan.schedule_id===row.schedule.id&&plan.class_date===date).map(plan=><View key={plan.id} style={styles.detail}>
        <Text style={styles.muted}>{dogs?.data.find(dog=>dog.id===plan.dog_id)?.name??'Visita inicial'}: {plan.status==='planned'?'Agendada, sin confirmar':plan.status==='yes'?'Sí asistiré':plan.status==='no'?'No asistiré':'Retirada'}</Text>
      </View>)}
    </View>)}
    {events.map(row=><View key={row.id} style={styles.card}><Text style={styles.title}>{row.event.title}</Text><Text style={styles.muted}>{row.event.has_time===false?'Todo el día':new Date(row.start_date).toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'})}</Text><Text style={styles.body}>{row.event.description||row.event.location||'Evento UCAPSA'}</Text></View>)}
    {dayAnnouncements.map(row=><View key={row.id} style={styles.card}><Text style={styles.title}>{row.title}</Text><Text style={styles.body}>{row.content}</Text></View>)}
    <SourceStatus snapshot={programs} label="Inscripciones" />
    <SourceStatus snapshot={intro} label="Visitas iniciales" />
    <Text style={styles.muted}>Para modificar una confirmación o visita, actualiza tu sesión.</Text>
  </>;
}
export function LocalCustomerReadSections({userId,section}:{userId:string;section:Exclude<RestrictedSection,'account'>}) {
  if(section==='calendar')return <LocalCalendar key={userId} userId={userId}/>;
  if(section==='announcements')return <LocalAnnouncements key={userId} userId={userId}/>;
  if(section==='membership')return <LocalMembership key={userId} userId={userId}/>;
  if(section==='payments')return <LocalPayments key={userId} userId={userId}/>;
  if(section==='practice')return <LocalPractice key={userId} userId={userId}/>;
  return <LocalDogs key={userId} userId={userId}/>;
}
const styles=StyleSheet.create({
  heading:{fontSize:20,fontWeight:'800',color:ucapsaBrand.colors.text},
  title:{fontSize:16,fontWeight:'800',color:ucapsaBrand.colors.text},
  body:{fontSize:15,lineHeight:21,color:ucapsaBrand.colors.text},
  muted:{fontSize:14,lineHeight:20,color:ucapsaBrand.colors.muted},
  warning:{fontSize:14,lineHeight:20,color:ucapsaBrand.colors.warningDark},
  card:{padding:14,borderWidth:1,borderColor:ucapsaBrand.colors.border,borderRadius:16,gap:8},
  detail:{gap:5,paddingTop:8,borderTopWidth:1,borderTopColor:ucapsaBrand.colors.border},
});
