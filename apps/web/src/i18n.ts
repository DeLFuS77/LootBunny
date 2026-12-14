import { createContext, useContext } from 'react';
import type { Lang } from './api';

const en = {
  'brand.sections': 'Sections',
  'nav.burrow': 'Burrow',
  'nav.stats': 'Stats',
  'nav.stores': 'Stores',
  'nav.settings': 'Settings',

  'common.loading': 'Loading…',
  'common.saving': 'Saving…',
  'common.saved': 'Saved',
  'common.error': 'Could not save: {message}',
  'common.offline': 'The panel cannot reach LootBunny. Check that the container is running.',
  'common.retry': 'Try again',
  'common.cancel': 'Cancel',

  'gate.lang': 'Language',
  'setup.title': 'Create the panel password',
  'setup.lead':
    'It is the only key to this panel and to the remote screen. Until you create it, there is nothing else to see.',
  'setup.password': 'Password',
  'setup.repeat': 'Repeat it',
  'setup.submit': 'Create password',
  'setup.tooShort': 'Too short: at least 10 characters.',
  'setup.tooLong': 'Too long: at most 1,024 characters.',
  'setup.mismatch': 'The two passwords are different.',
  'setup.taken': 'This panel already has a password. Sign in with it.',

  'login.title': 'Welcome back',
  'login.password': 'Panel password',
  'login.submit': 'Sign in',
  'login.wrong': 'That is not the password.',
  'login.locked': 'Too many failed attempts. Wait 15 minutes and try again.',

  'burrow.free.one': 'There is 1 free game this week',
  'burrow.free.other': 'There are {n} free games this week',
  'burrow.lead.one':
    "LootBunny doesn't claim it yet: for now it shows what each store has and what it was worth.",
  'burrow.lead.other':
    "LootBunny doesn't claim them yet: for now it shows what each store has and what it was worth.",
  'burrow.justNow': 'just now',
  'burrow.shelf': 'Free games',
  'burrow.until': '{store}, until {day}',
  'burrow.hours.one': '{store}, 1 more hour',
  'burrow.hours.other': '{store}, {n} more hours',
  'burrow.days': '{store}, {n} more days',
  'burrow.worth': 'Worth',
  'burrow.source': 'Dollar prices from',
  'burrow.nothingTitle': 'No free games right now',
  'burrow.nothingLead': 'I looked at {stores} {ago}. I will look again at {time}.',
  'burrow.noneRead': 'No store answered in the last round. I will look again at {time}.',
  'burrow.nothing': 'Nothing free at the moment',
  'burrow.nothingHint':
    'Stores give games away mostly on Thursdays (Epic) and during sales. They will show up here as soon as they appear.',
  'burrow.stores': 'Your stores',
  'burrow.checked': 'Checked {ago}',
  'burrow.notChecked': 'Not checked yet',
  'burrow.unreachable': 'Not answering since {time}. I will try again next round.',
  'burrow.changed': 'Its page changed at {time} and I cannot read it. I will try again next round.',
  'burrow.browserOnly': 'Coming in a later version: Amazon only shows its list inside a browser.',
  'burrow.latest': 'Latest',
  'burrow.noEvents': 'Nothing yet.',

  'event.round.manual': 'Manual round: {found}, {new}.',
  'event.round.scheduled': 'Scheduled round: {found}, {new}.',
  'event.roundEmpty.manual': 'Manual round: nothing free.',
  'event.roundEmpty.scheduled': 'Scheduled round: nothing free.',
  'event.games.one': '1 free game',
  'event.games.other': '{n} free games',
  'event.new.zero': 'none new',
  'event.new.one': '1 new',
  'event.new.other': '{n} new',
  'event.offerNew': 'New in {store}: {title}.',
  'event.unreachable': '{store} is not answering.',
  'event.changed': '{store} changed its page.',
  'event.recovered': '{store} answers again.',
  'event.roundFailed': 'The round failed. The log has the details.',

  'round.left': 'until the next round, at {time}',
  'round.soon': 'any moment',
  'round.checking': 'Checking…',
  'round.now': 'Check now',

  'empty.title': 'No rounds yet',
  'empty.burrow':
    "When LootBunny makes its first round, this is where you'll see this week's free games and what happened to each one.",
  'empty.statsTitle': "What you've saved",
  'empty.stats': 'Once LootBunny claims games, this is where you will see how many and what they were worth.',
  'empty.cta': 'Sign in to your stores',

  'settings.lead': 'Changes are saved at once and apply from the next round.',
  'settings.what': 'What gets claimed',
  'settings.epic': 'Weekly games and 100% sales',
  'settings.steam': 'Paid games that turn free',
  'settings.gog': 'Front-page giveaways',
  'settings.prime': 'Needs Amazon Prime',
  'settings.minReview': 'Minimum Steam score',
  'settings.minReviewNow': 'Now: {n}% positive reviews',
  'settings.minReviewAny': 'Now: any score',
  'settings.when': 'When it checks',
  'settings.frequency': 'Frequency',
  'settings.every6': 'Every 6 hours',
  'settings.every12': 'Every 12 hours',
  'settings.every24': 'Once a day',
  'settings.fixed': 'At fixed times',
  'settings.times': 'Times',
  'settings.timesHint': 'Separated by commas, like 05:00, 17:05',
  'settings.notifications': 'Notifications',
  'settings.notifyOnClaim': 'Tell me about every claimed game',
  'settings.notifyOnClaimHint': 'If you turn it off, you only hear from it when it needs you',
  'settings.access': 'Panel access',
  'settings.sessionDays': 'Sign out after',
  'settings.sessionDaysHint': 'Applies from your next sign-in',
  'settings.days1': '1 day',
  'settings.days7': '7 days',
  'settings.days30': '30 days',
  'settings.logout': 'Sign out now',
  'settings.logoutHint': 'Closes the session on this device',
  'settings.logoutButton': 'Sign out',
  'settings.region': 'Region and language',
  'settings.country': 'Store country',
  'settings.countryHint': 'Two-letter code used for prices, like ES',
  'settings.language': 'Panel language',

  'stores.title': 'Your stores',
  'stores.lead':
    "Sign in to each store once from here. The session stays in LootBunny's browser; no store password is saved.",
  'stores.state.ok': 'Fine',
  'stores.state.needs_you': 'Needs you',
  'stores.state.error': 'Error',
  'stores.state.unknown': 'Not checked',
  'stores.desc.ok': 'Signed in.',
  'stores.desc.needs_you': 'Open it and do what the store asks.',
  'stores.desc.error': 'The store is not answering as expected.',
  'stores.desc.unknown': 'Not checked yet. Sign in to start.',
  'stores.desc.disabled': 'Turned off in Settings.',
  'stores.login': 'Sign in',
  'stores.openScreen': 'Open screen',
  'stores.busy': 'The browser is open with {store}. Close it to open another store.',
  'stores.backToScreen': 'Back to the screen',
  'stores.oneAtATime':
    'Only one store can be open at a time. To stop claiming in a store, turn it off in Settings.',
  'stores.failed': 'The browser could not be opened. The log has the details.',

  'remote.title': 'Sign in to {store}',
  'remote.connected': 'Connected',
  'remote.connecting': 'Connecting',
  'remote.paste': 'Paste text',
  'remote.fullscreen': 'Full screen',
  'remote.done': "I'm done",
  'remote.opening': 'Opening the browser…',
  'remote.openingHint': 'It takes a few seconds the first time.',
  'remote.lost': 'The connection to the screen was cut',
  'remote.lostHint': 'The browser is still open with what you were doing.',
  'remote.reconnect': 'Reconnect',
  'remote.footerDrive':
    "You are driving LootBunny's browser. What you type goes to the store; nothing is saved here.",
  'remote.footerDone': "“I'm done” closes the browser and keeps the session.",
  'remote.pasteLabel': 'Text to paste on the remote screen',
  'remote.pasteSend': 'Send',
  'remote.pasteSent': 'Sent. Press Ctrl+V on the remote screen.',
  'remote.screenLabel': "Remote screen of LootBunny's browser",
};

export type Key = keyof typeof en;

const es: Record<Key, string> = {
  'brand.sections': 'Secciones',
  'nav.burrow': 'Madriguera',
  'nav.stats': 'Estadísticas',
  'nav.stores': 'Tiendas',
  'nav.settings': 'Ajustes',

  'common.loading': 'Cargando…',
  'common.saving': 'Guardando…',
  'common.saved': 'Guardado',
  'common.error': 'No se ha guardado: {message}',
  'common.offline': 'El panel no llega a LootBunny. Comprueba que el contenedor está en marcha.',
  'common.retry': 'Reintentar',
  'common.cancel': 'Cancelar',

  'gate.lang': 'Idioma',
  'setup.title': 'Crea la contraseña del panel',
  'setup.lead':
    'Es la única llave de este panel y de la pantalla remota. Hasta que la crees, no hay nada más que ver.',
  'setup.password': 'Contraseña',
  'setup.repeat': 'Repítela',
  'setup.submit': 'Crear contraseña',
  'setup.tooShort': 'Le faltan caracteres: mínimo 10.',
  'setup.tooLong': 'Demasiado larga: máximo 1.024 caracteres.',
  'setup.mismatch': 'Las dos contraseñas no coinciden.',
  'setup.taken': 'Este panel ya tiene contraseña. Entra con ella.',

  'login.title': 'Hola de nuevo',
  'login.password': 'Contraseña del panel',
  'login.submit': 'Entrar',
  'login.wrong': 'Esa no es la contraseña.',
  'login.locked': 'Demasiados intentos fallidos. Espera 15 minutos y vuelve a probar.',

  'burrow.free.one': 'Hay 1 juego gratis esta semana',
  'burrow.free.other': 'Hay {n} juegos gratis esta semana',
  'burrow.lead.one':
    'LootBunny todavía no lo reclama: por ahora te enseña qué hay en cada tienda y cuánto valía.',
  'burrow.lead.other':
    'LootBunny todavía no los reclama: por ahora te enseña qué hay en cada tienda y cuánto valía.',
  'burrow.justNow': 'hace un momento',
  'burrow.shelf': 'Juegos gratis',
  'burrow.until': '{store}, hasta el {day}',
  'burrow.hours.one': '{store}, 1 hora más',
  'burrow.hours.other': '{store}, {n} horas más',
  'burrow.days': '{store}, {n} días más',
  'burrow.worth': 'Vale',
  'burrow.source': 'Precios en dólares de',
  'burrow.nothingTitle': 'No hay juegos gratis ahora mismo',
  'burrow.nothingLead': 'He mirado {stores} {ago}. Vuelvo a mirar a las {time}.',
  'burrow.noneRead': 'Ninguna tienda ha respondido en la última ronda. Vuelvo a mirar a las {time}.',
  'burrow.nothing': 'Nada gratis en este momento',
  'burrow.nothingHint':
    'Las tiendas regalan juegos sobre todo los jueves (Epic) y en rebajas. Te los enseñaré aquí en cuanto aparezcan.',
  'burrow.stores': 'Tus tiendas',
  'burrow.checked': 'Comprobada {ago}',
  'burrow.notChecked': 'Sin comprobar todavía',
  'burrow.unreachable': 'No responde desde las {time}. Lo reintento en la próxima ronda.',
  'burrow.changed': 'Su página ha cambiado a las {time} y no sé leerla. Lo reintento en la próxima ronda.',
  'burrow.browserOnly': 'Llegará en otra versión: Amazon solo enseña su lista dentro de un navegador.',
  'burrow.latest': 'Lo último',
  'burrow.noEvents': 'Nada todavía.',

  'event.round.manual': 'Ronda manual: {found}, {new}.',
  'event.round.scheduled': 'Ronda programada: {found}, {new}.',
  'event.roundEmpty.manual': 'Ronda manual: nada gratis.',
  'event.roundEmpty.scheduled': 'Ronda programada: nada gratis.',
  'event.games.one': '1 juego gratis',
  'event.games.other': '{n} juegos gratis',
  'event.new.zero': 'ninguno nuevo',
  'event.new.one': '1 nuevo',
  'event.new.other': '{n} nuevos',
  'event.offerNew': 'Nuevo en {store}: {title}.',
  'event.unreachable': '{store} no responde.',
  'event.changed': '{store} ha cambiado su página.',
  'event.recovered': '{store} vuelve a responder.',
  'event.roundFailed': 'La ronda ha fallado. El registro tiene los detalles.',

  'round.left': 'para la próxima ronda, a las {time}',
  'round.soon': 'en un momento',
  'round.checking': 'Comprobando…',
  'round.now': 'Comprobar ahora',

  'empty.title': 'Aún no hay rondas',
  'empty.burrow':
    'Cuando LootBunny haga su primera ronda, aquí verás los juegos gratis de la semana y qué ha pasado con cada uno.',
  'empty.statsTitle': 'Lo que llevas guardado',
  'empty.stats': 'Cuando LootBunny reclame juegos, aquí verás cuántos son y cuánto valían.',
  'empty.cta': 'Iniciar sesión en tus tiendas',

  'settings.lead': 'Los cambios se guardan al momento y se aplican en la próxima ronda.',
  'settings.what': 'Qué se reclama',
  'settings.epic': 'Semanales y rebajas al 100 %',
  'settings.steam': 'Juegos de pago que pasan a gratis',
  'settings.gog': 'Sorteos de la portada',
  'settings.prime': 'Necesita Amazon Prime',
  'settings.minReview': 'Nota mínima en Steam',
  'settings.minReviewNow': 'Ahora: {n} % de reseñas positivas',
  'settings.minReviewAny': 'Ahora: cualquier nota',
  'settings.when': 'Cuándo comprueba',
  'settings.frequency': 'Frecuencia',
  'settings.every6': 'Cada 6 horas',
  'settings.every12': 'Cada 12 horas',
  'settings.every24': 'Una vez al día',
  'settings.fixed': 'A horas fijas',
  'settings.times': 'Horas',
  'settings.timesHint': 'Separadas por comas, como 05:00, 17:05',
  'settings.notifications': 'Avisos',
  'settings.notifyOnClaim': 'Avisar de cada juego reclamado',
  'settings.notifyOnClaimHint': 'Si lo apagas, solo avisa cuando te necesita',
  'settings.access': 'Acceso al panel',
  'settings.sessionDays': 'Cerrar sesión tras',
  'settings.sessionDaysHint': 'Se aplica desde tu próxima entrada',
  'settings.days1': '1 día',
  'settings.days7': '7 días',
  'settings.days30': '30 días',
  'settings.logout': 'Cerrar sesión ahora',
  'settings.logoutHint': 'Cierra la sesión en este dispositivo',
  'settings.logoutButton': 'Cerrar sesión',
  'settings.region': 'Región e idioma',
  'settings.country': 'País de las tiendas',
  'settings.countryHint': 'Código de dos letras para los precios, como ES',
  'settings.language': 'Idioma del panel',

  'stores.title': 'Tus tiendas',
  'stores.lead':
    'Inicia sesión una vez en cada tienda desde aquí. La sesión se queda en el navegador de LootBunny; ninguna contraseña de tienda se guarda.',
  'stores.state.ok': 'Bien',
  'stores.state.needs_you': 'Te necesita',
  'stores.state.error': 'Error',
  'stores.state.unknown': 'Sin comprobar',
  'stores.desc.ok': 'Sesión activa.',
  'stores.desc.needs_you': 'Ábrela y haz lo que pida la tienda.',
  'stores.desc.error': 'La tienda no responde como se espera.',
  'stores.desc.unknown': 'Todavía sin comprobar. Inicia sesión para empezar.',
  'stores.desc.disabled': 'Apagada en Ajustes.',
  'stores.login': 'Iniciar sesión',
  'stores.openScreen': 'Abrir pantalla',
  'stores.busy': 'El navegador está abierto con {store}. Ciérralo para abrir otra tienda.',
  'stores.backToScreen': 'Volver a la pantalla',
  'stores.oneAtATime':
    'Solo puede haber una tienda abierta a la vez. Para dejar de reclamar en una tienda, apágala en Ajustes.',
  'stores.failed': 'No se ha podido abrir el navegador. El registro tiene los detalles.',

  'remote.title': 'Inicia sesión en {store}',
  'remote.connected': 'Conectada',
  'remote.connecting': 'Conectando',
  'remote.paste': 'Pegar texto',
  'remote.fullscreen': 'Pantalla completa',
  'remote.done': 'He terminado',
  'remote.opening': 'Abriendo el navegador…',
  'remote.openingHint': 'Tarda unos segundos la primera vez.',
  'remote.lost': 'Se ha cortado la conexión con la pantalla',
  'remote.lostHint': 'El navegador sigue abierto con lo que estabas haciendo.',
  'remote.reconnect': 'Volver a conectar',
  'remote.footerDrive':
    'Estás manejando el navegador de LootBunny. Lo que escribas va a la tienda; aquí no se guarda.',
  'remote.footerDone': 'Al pulsar «He terminado» se cierra el navegador y la sesión queda guardada.',
  'remote.pasteLabel': 'Texto para pegar en la pantalla remota',
  'remote.pasteSend': 'Enviar',
  'remote.pasteSent': 'Enviado. Pulsa Ctrl+V en la pantalla remota.',
  'remote.screenLabel': 'Pantalla remota del navegador de LootBunny',
};

const DICTIONARIES: Record<Lang, Record<Key, string>> = { en, es };

export const STORE_NAMES = { epic: 'Epic Games', steam: 'Steam', gog: 'GOG', prime: 'Prime Gaming' } as const;

export type Translate = (key: Key, vars?: Record<string, string | number>) => string;

export function translator(lang: Lang): Translate {
  const dictionary = DICTIONARIES[lang];
  return (key, vars) =>
    dictionary[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      vars && name in vars ? String(vars[name]) : match,
    );
}

const LANG_KEY = 'lootbunny.lang';

/** Before sign-in the settings cannot be read, so the last choice is remembered on this device. */
export function initialLang(): Lang {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === 'en' || saved === 'es') return saved;
  return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function rememberLang(lang: Lang): void {
  localStorage.setItem(LANG_KEY, lang);
}

export interface I18n {
  lang: Lang;
  t: Translate;
  setLang: (lang: Lang) => void;
}

export const I18nContext = createContext<I18n>({ lang: 'en', t: translator('en'), setLang: () => {} });

export function useI18n(): I18n {
  return useContext(I18nContext);
}
