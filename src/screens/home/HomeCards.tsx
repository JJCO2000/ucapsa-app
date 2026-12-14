import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, Text, View } from 'react-native';

import { ucapsaBrand, withAlpha } from '../../constants/brand';
import { resolveUcapsaFormat } from '../../constants/ucapsaFormats';
import type { ClientCompetitionHomeSummary } from '../../services/client-competition-home.service';
import type { CustomerValuePrimaryNextAction, CustomerValueSnapshot } from '../../services/customer-value.service';
import type { getPracticeGoalProgress } from '../../services/practice-goal-preference.service';
import type { PracticeActivitySnapshot } from '../../services/practice.service';
import type { Announcement } from '../../types/app.types';
import { formatDate, isImportantNotice, nextPresentation, programTitle } from './homePresentation';
import { styles } from './homeStyles';

export function NextActionCard({
  snapshot,
  action,
  format,
  onPress,
  onAttendance,
  rsvpResponse,
  rsvpSaving = false,
  rsvpKnown = false,
  rsvpEnabled = false,
  onRsvp,
}: {
  snapshot: CustomerValueSnapshot;
  action: Exclude<CustomerValuePrimaryNextAction, null>;
  format: ReturnType<typeof resolveUcapsaFormat>;
  onPress: () => void;
  onAttendance?: () => void;
  rsvpResponse?: 'yes' | 'no' | null;
  rsvpSaving?: boolean;
  rsvpKnown?: boolean;
  rsvpEnabled?: boolean;
  onRsvp?: (response: 'yes' | 'no') => void;
}) {
  const presentation = nextPresentation(snapshot, action);
  const showAttendanceShortcut = action.kind === 'class' && Boolean(onAttendance);
  const showRsvp = action.kind === 'class' && Boolean(onRsvp);
  return (
    <View style={[styles.nextCard, { backgroundColor: format.primaryButton }]}>
      <View style={styles.nextCardTop}>
        <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${presentation.eyebrow}. ${presentation.title}. ${presentation.detail}`}
        onPress={onPress}
        style={styles.nextCardMain}
      >
        <View style={[styles.nextIcon, { backgroundColor: withAlpha(format.primaryButtonText, 0.14) }]}>
          <MaterialIcons name={presentation.icon} size={24} color={format.primaryButtonText} />
        </View>
        <View style={styles.nextCopy}>
          <Text style={[styles.nextEyebrow, { color: format.primaryButtonText }]}>{presentation.eyebrow}</Text>
          <Text numberOfLines={2} style={[styles.nextTitle, { color: format.primaryButtonText }]}>{presentation.title}</Text>
          <Text numberOfLines={2} style={[styles.nextDetail, { color: format.primaryButtonText }]}>{presentation.detail}</Text>
        </View>
        <MaterialIcons name="arrow-forward" size={23} color={format.primaryButtonText} />
        </Pressable>
        {showAttendanceShortcut ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Registrar asistencia"
            onPress={onAttendance}
            hitSlop={5}
            style={[styles.nextAttendanceButton, { backgroundColor: ucapsaBrand.colors.goldPale }]}
          >
            <MaterialIcons name="photo-camera" size={20} color={ucapsaBrand.colors.goldDark} />
          </Pressable>
        ) : null}
      </View>

      {showRsvp && !rsvpEnabled ? <Text style={{color:format.primaryButtonText}}>{rsvpKnown ? (rsvpResponse ? 'Última respuesta guardada · Conéctate para modificar' : 'Sin respuesta en la última consulta') : 'Respuesta sin descargar'}</Text> : null}
      {showRsvp ? (
        <View style={[styles.rsvpRow, { borderTopColor: withAlpha(format.primaryButtonText, 0.18) }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Confirmar que voy a asistir"
            disabled={rsvpSaving || !rsvpEnabled}
            onPress={() => onRsvp?.('yes')}
            style={[
              styles.rsvpPrimary,
              {
                backgroundColor: rsvpResponse === 'yes'
                  ? ucapsaBrand.colors.success
                  : withAlpha(format.primaryButtonText, 0.14),
              },
            ]}
          >
            <MaterialIcons name={rsvpResponse === 'yes' ? 'check-circle' : 'event-available'} size={18} color={format.primaryButtonText} />
            <Text style={[styles.rsvpPrimaryText, { color: format.primaryButtonText }]}>
              {rsvpSaving ? 'Guardando...' : rsvpResponse === 'yes' ? 'Confirmé que iré' : 'Voy a asistir'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Avisar que no podré asistir"
            disabled={rsvpSaving || !rsvpEnabled}
            onPress={() => onRsvp?.('no')}
            style={[
              styles.rsvpSecondary,
              {
                borderColor: withAlpha(format.primaryButtonText, 0.28),
                backgroundColor: rsvpResponse === 'no'
                  ? withAlpha(ucapsaBrand.colors.danger, 0.22)
                  : 'transparent',
              },
            ]}
          >
            <MaterialIcons name={rsvpResponse === 'no' ? 'cancel' : 'event-busy'} size={17} color={format.primaryButtonText} />
            <Text style={[styles.rsvpSecondaryText, { color: format.primaryButtonText }]}>
              {rsvpResponse === 'no' ? 'No asistiré' : 'No podré ir'}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function ClassRsvpPrompt({
  title,
  detail,
  format,
  rsvpResponse,
  rsvpSaving = false,
  rsvpKnown = false,
  rsvpEnabled = false,
  onOpen,
  onRsvp,
}: {
  title: string;
  detail: string;
  format: ReturnType<typeof resolveUcapsaFormat>;
  rsvpResponse: 'yes' | 'no' | null;
  rsvpSaving?: boolean;
  rsvpKnown?: boolean;
  rsvpEnabled?: boolean;
  onOpen: () => void;
  onRsvp: (response: 'yes' | 'no') => void;
}) {
  return (
    <View style={[styles.rsvpPrompt, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
      <Pressable accessibilityRole="button" onPress={onOpen} style={styles.rsvpPromptMain}>
        <View style={[styles.rsvpPromptIcon, { backgroundColor: ucapsaBrand.colors.goldPale }]}>
          <MaterialIcons name="event-available" size={22} color={ucapsaBrand.colors.goldDark} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.rsvpPromptEyebrow, { color: format.accentDark }]}>CLASE DE MAÑANA</Text>
          <Text numberOfLines={1} style={[styles.rsvpPromptTitle, { color: format.cardText }]}>{title}</Text>
          <Text numberOfLines={1} style={[styles.rsvpPromptDetail, { color: format.muted }]}>{detail}</Text>
        </View>
        <MaterialIcons name="chevron-right" size={22} color={format.accentDark} />
      </Pressable>
      {!rsvpEnabled ? <Text style={{color:format.muted}}>{rsvpKnown ? (rsvpResponse ? 'Última respuesta guardada · Conéctate para modificar' : 'Sin respuesta en la última consulta') : 'Respuesta sin descargar'}</Text> : null}
      <View style={[styles.rsvpPromptActions, { borderTopColor: format.border }]}>
        <Pressable
          disabled={rsvpSaving || !rsvpEnabled}
          style={[
            styles.rsvpPromptYes,
            { backgroundColor: rsvpResponse === 'yes' ? ucapsaBrand.colors.success : ucapsaBrand.colors.greenSoft },
          ]}
          onPress={() => onRsvp('yes')}
        >
          <MaterialIcons name={rsvpResponse === 'yes' ? 'check-circle' : 'event-available'} size={18} color={rsvpResponse === 'yes' ? ucapsaBrand.colors.surface : ucapsaBrand.colors.greenDark} />
          <Text style={[styles.rsvpPromptYesText, { color: rsvpResponse === 'yes' ? ucapsaBrand.colors.surface : ucapsaBrand.colors.greenDark }]}>
            {rsvpSaving ? 'Guardando...' : rsvpResponse === 'yes' ? 'Confirmé que iré' : 'Voy a asistir'}
          </Text>
        </Pressable>
        <Pressable
          disabled={rsvpSaving || !rsvpEnabled}
          style={[
            styles.rsvpPromptNo,
            { borderColor: rsvpResponse === 'no' ? ucapsaBrand.colors.danger : format.cardBorder },
          ]}
          onPress={() => onRsvp('no')}
        >
          <MaterialIcons name="event-busy" size={17} color={rsvpResponse === 'no' ? ucapsaBrand.colors.danger : format.muted} />
          <Text style={[styles.rsvpPromptNoText, { color: rsvpResponse === 'no' ? ucapsaBrand.colors.danger : format.muted }]}>
            {rsvpResponse === 'no' ? 'No asistiré' : 'No podré ir'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ProgramCard({
  snapshot,
  practice,
  practiceGoal,
  format,
  onPress,
  onPractice,
  onAchievements,
}: {
  snapshot: CustomerValueSnapshot;
  practice: PracticeActivitySnapshot | null;
  practiceGoal: ReturnType<typeof getPracticeGoalProgress>;
  format: ReturnType<typeof resolveUcapsaFormat>;
  onPress: () => void;
  onPractice: () => void;
  onAchievements: () => void;
}) {
  const premium = format.key === 'member';
  const nextClass = snapshot.whatIsNext.nextClass ?? null;
  const program = nextClass
    ? snapshot.whatIHave.programs.find((item) => item.enrollmentId === nextClass.enrollmentId) ?? snapshot.whatIHave.programs[0] ?? null
    : snapshot.whatIHave.programs[0] ?? null;
  const membership = snapshot.whatIHave.membership;
  const required = program?.requiredAttendances ?? 0;
  const attendance = program?.attendanceCount ?? 0;
  const unlimited = program?.accessMode === 'membership';
  const attendancePercent = required > 0 ? Math.min(100, Math.round((attendance / required) * 100)) : 0;
  const attendanceRemaining = program?.attendanceRemaining ?? Math.max(0, required - attendance);
  const streak = practice?.stats.currentStreak ?? snapshot.whatIUsed.practice?.currentStreak ?? 0;
  const weekPractices = practice?.stats.thisWeekCount ?? snapshot.whatIUsed.practice?.thisWeekCount ?? 0;
  const title = program ? programTitle(program) : membership?.isValidToday ? 'Membresía UCAPSA' : 'Sin programa activo';
  const meta = program
    ? unlimited
      ? `Con ${program.dogName} · acceso ilimitado`
      : `Con ${program.dogName}`
    : membership?.isValidToday
      ? 'Tu acceso de socio está activo'
      : 'Explora qué sigue para ti y tu perro';

  return (
    <View style={[styles.programCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
      <View style={styles.programMain}>
        <View style={styles.programTop}>
          <Pressable accessibilityRole="button" onPress={onPress} style={styles.programTopPressable}>
            <View style={[styles.programIcon, { backgroundColor: premium ? ucapsaBrand.colors.premiumSurfaceAlt : ucapsaBrand.colors.goldPale }]}>
              <MaterialIcons
                name={program ? 'school' : membership?.isValidToday ? 'workspace-premium' : 'pets'}
                size={23}
                color={premium ? ucapsaBrand.colors.premiumAction : ucapsaBrand.colors.goldDark}
              />
            </View>
            <View style={styles.programCopy}>
              <Text style={[styles.programEyebrow, { color: premium ? ucapsaBrand.colors.premiumAction : format.accentDark }]}>
                {program ? 'TU PROGRAMA' : membership?.isValidToday ? 'TU ACCESO' : 'TU RECORRIDO'}
              </Text>
              <Text numberOfLines={2} style={[styles.programTitle, { color: format.cardText }]}>{title}</Text>
              <Text style={[styles.programMeta, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>{meta}</Text>
            </View>
            <MaterialIcons name="chevron-right" size={23} color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} />
          </Pressable>
          {program ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Ver logros de ${program.dogName}`}
              onPress={onAchievements}
              style={[styles.programAchievementButton, { backgroundColor: ucapsaBrand.colors.purpleSoft }]}
            >
              <MaterialIcons name="military-tech" size={20} color={ucapsaBrand.colors.purpleDark} />
            </Pressable>
          ) : null}
        </View>

        {program && unlimited ? (
          <View style={styles.attendanceBlock}>
            <View style={styles.attendanceLabels}>
              <Text style={[styles.attendanceTitle, { color: format.cardText }]}>Clases registradas</Text>
              <Text style={[styles.attendanceValue, { color: premium ? ucapsaBrand.colors.premiumActionText : format.accentDark }]}>{attendance}</Text>
            </View>
            <Text style={[styles.programMeta, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>
              Sin límite de clases mientras la membresía esté activa.
            </Text>
          </View>
        ) : program && required > 0 ? (
          <View style={styles.attendanceBlock}>
            <View style={styles.attendanceLabels}>
              <Text style={[styles.attendanceTitle, { color: format.cardText }]}>Clases tomadas</Text>
              <Text style={[styles.attendanceValue, { color: premium ? ucapsaBrand.colors.premiumActionText : format.accentDark }]}>{attendance} de {required}</Text>
            </View>
            <View style={[styles.progressTrack, { backgroundColor: premium ? ucapsaBrand.colors.premiumSurfaceAlt : format.accentSoft }]}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${attendancePercent}%`,
                    backgroundColor: premium ? ucapsaBrand.colors.premiumAction : format.accent,
                  },
                ]}
              />
            </View>
            <Text style={[styles.programMeta, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>
              {attendanceRemaining > 0
                ? `Te faltan ${attendanceRemaining} clase${attendanceRemaining === 1 ? '' : 's'}.`
                : 'Clases requeridas completadas.'}
            </Text>
          </View>
        ) : null}
      </View>

      {program ? (
        <Pressable accessibilityRole="button" onPress={onPractice} style={[styles.practiceSummary, { borderTopColor: format.border }]}>
          <View style={styles.practiceSummaryItem}>
            <MaterialIcons name="local-fire-department" size={18} color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} />
            <Text style={[styles.practiceSummaryText, { color: format.cardText }]}>{streak} día{streak === 1 ? '' : 's'} de racha</Text>
          </View>
          <View style={styles.practiceSummaryItem}>
            <MaterialIcons name="pets" size={18} color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} />
            <Text style={[styles.practiceSummaryText, { color: format.cardText }]}>{practiceGoal.completedTargets}/{practiceGoal.targetCount} días objetivo</Text>
          </View>
          <Text style={[styles.practiceWeekText, { color: format.muted }]}>{weekPractices} práctica{weekPractices === 1 ? '' : 's'} esta semana</Text>
          <MaterialIcons name="chevron-right" size={20} color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function ActivityCard({
  snapshot,
  practice,
  format,
  onClasses,
  onVisits,
  onPractices,
}: {
  snapshot: CustomerValueSnapshot;
  practice: PracticeActivitySnapshot | null;
  format: ReturnType<typeof resolveUcapsaFormat>;
  onClasses: () => void;
  onVisits?: () => void;
  onPractices: () => void;
  onQr?: () => void;
}) {
  const premium = format.key === 'member';
  const visits = snapshot.whatIUsed.memberVisitsTotal ?? 0;
  const practices = practice?.stats.thisMonthCount ?? snapshot.whatIUsed.practice?.thisMonthCount ?? 0;

  return (
    <View style={[styles.activityCard, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}>
      <View style={styles.activityHeader}>
        <View>
          <Text style={[styles.activityEyebrow, { color: format.muted }]}>HISTORIAL</Text>
          <Text style={[styles.activityTitle, { color: format.cardText }]}>Clases, visitas y prácticas</Text>
        </View>
      </View>
      <View style={[styles.metricsRow, { borderTopColor: format.border }]}>
        <MetricInline icon="school" value={snapshot.whatIUsed.attendanceTotal} label="clases registradas" color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} onPress={onClasses} />
        {onVisits ? <MetricDivider color={format.border} /> : null}
        {onVisits ? <MetricInline icon="badge" value={visits} label="visitas de socio" color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} onPress={onVisits} /> : null}
        <MetricDivider color={format.border} />
        <MetricInline icon="pets" value={practices} label="prácticas este mes" color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} onPress={onPractices} />
      </View>
    </View>
  );
}

function MetricInline({
  icon,
  value,
  label,
  color,
  onPress,
}: {
  icon: keyof typeof MaterialIcons.glyphMap;
  value: number;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${value} ${label}`} onPress={onPress} style={styles.metricInline}>
      <MaterialIcons name={icon} size={18} color={color} />
      <Text style={styles.metricValue}>{value}</Text>
      <Text numberOfLines={2} style={styles.metricLabel}>{label}</Text>
    </Pressable>
  );
}

function MetricDivider({ color }: { color: string }) {
  return <View style={[styles.metricDivider, { backgroundColor: color }]} />;
}

export function CompetitionHomeCard({
  summary,
  format,
  onPress,
}: {
  summary: ClientCompetitionHomeSummary | null;
  format: ReturnType<typeof resolveUcapsaFormat>;
  onPress: () => void;
}) {
  const premium = format.key === 'member';
  const ranked = summary?.dogs.filter((dog) => dog.rankingPosition != null) ?? [];
  const detail = ranked.length > 0
    ? ranked.map((dog) => dog.dogName + ' #' + dog.rankingPosition).join(' · ')
    : summary?.dogs.length
      ? 'Tus perros todavía no ocupan una posición oficial.'
      : 'Consulta la clasificación y tu posición cuando haya una temporada activa.';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Ranking UCAPSA. ' + (summary?.seasonName || 'Clasificación') + '. ' + detail}
      onPress={onPress}
      style={[
        styles.competitionHomeCard,
        {
          borderColor: premium ? ucapsaBrand.colors.premiumBorderStrong : format.cardBorder,
          backgroundColor: premium ? ucapsaBrand.colors.premiumHero : format.cardBackground,
        },
      ]}
    >
      <View style={[styles.competitionHomeIcon, { backgroundColor: premium ? ucapsaBrand.colors.premiumSurfaceAlt : format.accentSoft }]}>
        <MaterialIcons name="emoji-events" size={22} color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} />
      </View>
      <View style={styles.competitionHomeCopy}>
        <Text style={[styles.competitionHomeEyebrow, { color: premium ? ucapsaBrand.colors.premiumAction : format.accentDark }]}>RANKING UCAPSA</Text>
        <Text numberOfLines={1} style={[styles.competitionHomeTitle, { color: premium ? ucapsaBrand.colors.premiumText : format.cardText }]}>{summary?.seasonName || 'Clasificación'}</Text>
        <Text numberOfLines={2} style={[styles.competitionHomeDetail, { color: premium ? ucapsaBrand.colors.premiumMuted : format.muted }]}>{detail}</Text>
      </View>
      <MaterialIcons name="chevron-right" size={22} color={premium ? ucapsaBrand.colors.premiumAction : format.accentDark} />
    </Pressable>
  );
}

export function ContextNotice({
  announcement,
  format,
  onOpen,
  onOpenAll,
}: {
  announcement: Announcement;
  format: ReturnType<typeof resolveUcapsaFormat>;
  onOpen: () => void;
  onOpenAll: () => void;
}) {
  const important = isImportantNotice(announcement);
  const date = announcement.announcement_date ? formatDate(announcement.announcement_date, true) : null;

  return (
    <View style={styles.contextBlock}>
      <View style={styles.contextHeader}>
        <Text style={[styles.contextSectionTitle, { color: format.text }]}>Para ti ahora</Text>
        <Pressable onPress={onOpenAll}>
          <Text style={[styles.contextLink, { color: format.accentDark }]}>Ver todos los avisos</Text>
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={[
          styles.contextStrip,
          {
            borderColor: important ? format.accent : format.cardBorder,
            backgroundColor: format.cardBackground,
          },
        ]}
      >
        <View style={[styles.contextIcon, { backgroundColor: important ? format.accentSoft : format.surfaceAlt }]}>
          <MaterialIcons name={important ? 'priority-high' : 'campaign'} size={21} color={format.accentDark} />
        </View>
        <View style={styles.contextCopy}>
          <Text style={[styles.contextEyebrow, { color: format.accentDark }]}>{important ? 'AVISO IMPORTANTE' : 'AVISO UCAPSA'}</Text>
          <Text numberOfLines={1} style={[styles.contextTitle, { color: format.cardText }]}>{announcement.title}</Text>
          <Text numberOfLines={1} style={[styles.contextDetail, { color: format.muted }]}>{date || announcement.content}</Text>
        </View>
        <MaterialIcons name="chevron-right" size={22} color={format.accentDark} />
      </Pressable>
    </View>
  );
}

export function ContextStrip({
  format,
  icon,
  eyebrow,
  title,
  detail,
  onPress,
  accent = 'brand',
}: {
  format: ReturnType<typeof resolveUcapsaFormat>;
  icon: keyof typeof MaterialIcons.glyphMap;
  eyebrow: string;
  title: string;
  detail: string;
  onPress: () => void;
  accent?: 'brand' | 'gold';
}) {
  const gold = accent === 'gold';
  const iconColor = gold ? ucapsaBrand.colors.goldDark : format.accentDark;
  const iconBackground = gold ? ucapsaBrand.colors.goldPale : format.accentSoft;

  return (
    <View style={styles.contextBlock}>
      <Text style={[styles.contextSectionTitle, { color: format.text }]}>Para ti ahora</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={[styles.contextStrip, { borderColor: format.cardBorder, backgroundColor: format.cardBackground }]}
      >
        <View style={[styles.contextIcon, { backgroundColor: iconBackground }]}>
          <MaterialIcons name={icon} size={21} color={iconColor} />
        </View>
        <View style={styles.contextCopy}>
          <Text style={[styles.contextEyebrow, { color: iconColor }]}>{eyebrow}</Text>
          <Text numberOfLines={1} style={[styles.contextTitle, { color: format.cardText }]}>{title}</Text>
          <Text numberOfLines={2} style={[styles.contextDetail, { color: format.muted }]}>{detail}</Text>
        </View>
        <MaterialIcons name="chevron-right" size={22} color={iconColor} />
      </Pressable>
    </View>
  );
}
