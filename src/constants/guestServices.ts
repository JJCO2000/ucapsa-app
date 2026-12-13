import type MaterialIcons from '@expo/vector-icons/MaterialIcons';

// Bundled public catalog; shared by the guest route and pre-authentication shell.
export type GuestServiceKey = 'orientation' | 'school' | 'training';

type GuestServiceMedia = {
  hero: string | null;
  classes: string[];
  place: string[];
};

type GuestServiceInfo = {
  eyebrow: string;
  title: string;
  description: string;
  icon: keyof typeof MaterialIcons.glyphMap;
  points: string[];
  whatsappMessage: string;
  media: GuestServiceMedia;
};

export const guestServices: Record<GuestServiceKey, GuestServiceInfo> = {
  orientation: {
    eyebrow: 'ORIENTACIÓN',
    title: 'Cuéntanos qué quieres mejorar',
    description:
      'Antes de abrir WhatsApp, revisa qué tipo de ayuda puedes buscar en UCAPSA para tu perro.',
    icon: 'chat',
    points: [
      'Identificar qué quieres trabajar: paseo, obediencia, hábitos o convivencia.',
      'Tomar en cuenta la edad y la situación actual de tu perro.',
      'Recibir orientación para saber cuál puede ser el siguiente paso.',
    ],
    whatsappMessage:
      'Hola UCAPSA, vi la información de orientación en la app y quiero saber qué programa recomiendan para mi perro.',
    media: {
      hero: null,
      classes: [],
      place: [],
    },
  },
  school: {
    eyebrow: 'UCAPSA SCHOOL',
    title: 'Construir las bases',
    description:
      'Una etapa enfocada en comunicación, convivencia, hábitos y manejo para construir una base de trabajo con tu perro.',
    icon: 'pets',
    points: [
      'Mejorar la comunicación entre persona y perro.',
      'Trabajar hábitos y convivencia cotidiana.',
      'Preparar una base clara antes de avanzar a objetivos de entrenamiento.',
    ],
    whatsappMessage:
      'Hola UCAPSA, vi la información de UCAPSA School en la app y quiero saber más para mi perro.',
    media: {
      hero: null,
      classes: [],
      place: [],
    },
  },
  training: {
    eyebrow: 'ENTRENAMIENTO',
    title: 'Entrenar y avanzar',
    description:
      'Entrenamiento guiado para seguir desarrollando habilidades y avanzar dentro de la ruta de trabajo de UCAPSA.',
    icon: 'school',
    points: [
      'Trabajo guiado durante las clases.',
      'Progresión por niveles y objetivos de entrenamiento.',
      'Seguimiento del trabajo en equipo entre humano y perro.',
    ],
    whatsappMessage:
      'Hola UCAPSA, vi la información de entrenamiento en la app y quiero saber más sobre las clases y niveles.',
    media: {
      hero: null,
      classes: [],
      place: [],
    },
  },
};
