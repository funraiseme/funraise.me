export type Locale = 'en' | 'es'
export type Query = {
  q?: string
  month?: string
  history?: string
  id?: string
  lang?: string
  type?: string
  view?: string
  following?: string
  cursor?: string
  topic?: string
}
export type SearchPage = { searchParams: Promise<Query> }
export type EntityPage = SearchPage & { params: Promise<{ id: string }> }

export function language(query: Query): Locale {
  return query.lang === 'es' ? 'es' : 'en'
}

export function href(path: string, locale: Locale, query: Query = {}) {
  const params = new URLSearchParams()
  if (locale === 'es' && path !== '/') params.set('lang', locale)
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' && value && key !== 'lang') params.set(key, value)
  }
  const base = path === '/' && locale === 'es' ? '/es' : path
  return params.size ? `${base}?${params}` : base
}

export const words = {
  en: {
    deadline: 'Approval deadline in UTC (optional)',
    future: 'Choose a future time in UTC.',
    deadlineHelp:
      'Leave blank for no deadline. If staff do not approve completion by this time, pledges expire without a charge.',
    cancelPolicy:
      'You can cancel in My pledges until staff confirm completion. If the action never happens, you won’t be charged.',
    topics: 'Topics',
    terms: 'Terms of service',
    myAccount: 'My account',
    notifications: 'Notifications',
    administration: 'Administration',
    people: 'People',
    account: 'Account',
    admin: 'Staff',
    ledger: 'Accounting',
    signIn: 'Sign in',
    create: 'Create',
    all: 'Everyone',
    following: 'Following',
    pledges: 'Pledges',
    petition: 'Petition',
    discussion: 'Discussion',
    review: 'Review',
    reviews: 'Reviews',
    person: 'Person',
    brand: 'Brand',
    charity: 'Charity',
    verified: 'Verified charity',
    unverified: 'Awaiting verification',
    next: 'Next page',
    empty: 'Nothing here yet.',
    discover: 'Find people to follow',
    follow: 'Follow',
    unfollow: 'Unfollow',
    reply: 'Reply',
    replies: 'Replies',
    report: 'Report',
    reason: 'Why are you reporting this?',
    send: 'Send report',
    sent: 'Sent to staff for review.',
    publish: 'Publish',
    topic: 'Topic',
    title: 'Title',
    choose: 'Choose a topic',
    more: 'Show more',
    body: 'What would you like to share?',
    proof: 'Describe the action and what would prove it happened.',
    rating: 'Rating out of five',
    charities: 'Choose 1–25 verified charities. Supporters choose where each pledge goes.',
    disabled: 'Reviews are disabled for this topic.',
    complete: 'Completed',
    addCard: 'Add a card to pledge',
    signedOut: 'Sign in to continue',
    failed: 'We couldn’t save that. Check the details and try again.',
    missing: 'That page isn’t available.',
    allTopics: 'All topics',
    newTopic: 'Suggest a topic',
    name: 'Name',
    select: 'Choose a type',
    pledged: 'pledged to Funraise for a grant to',
    for: 'for',
    confirm: 'Confirm pledge',
    own: 'Your pledge',
    charge: 'Test only. Funraise simulates the charge after staff verify completion.',
    note: 'You can pledge once per charity on each petition.',
    view: 'Read and reply',
    rate: 'Write a review',
    noCharities: 'A verified charity is required to publish a petition.',
    noTopic: 'Suggest a topic to get started.',
    pledgeTotal: 'Pledged',
    noReviews: 'Only topics that allow reviews can be rated.',
    post: 'Post',
    publicFigure: 'Public figure',
    home: 'Home',
    seeAll: 'Browse petitions',
    invalid: 'Check the highlighted fields.',
    topicHelp:
      'Choose a person, brand or charity. Staff verify charities before they can receive pledges.',
    sentReply: 'Reply posted.',
    reported: 'Report sent.',
    error: 'This page couldn’t load.',
    retry: 'Try again',
  },
  es: {
    deadline: 'Fecha límite de aprobación en UTC (opcional)',
    future: 'Elige una hora futura en UTC.',
    deadlineHelp:
      'Deja el campo vacío para no fijar un plazo. Si el equipo no confirma el cumplimiento a tiempo, los compromisos vencerán sin cargo.',
    cancelPolicy:
      'Puedes cancelar en Mis compromisos hasta que el equipo confirme la acción. Si nunca se realiza, no se cobrará nada.',
    topics: 'Temas',
    terms: 'Condiciones de uso',
    myAccount: 'Mi cuenta',
    notifications: 'Notificaciones',
    administration: 'Administración',
    people: 'Personas',
    account: 'Cuenta',
    admin: 'Equipo',
    ledger: 'Contabilidad',
    signIn: 'Iniciar sesión',
    create: 'Crear',
    all: 'Todos',
    following: 'Siguiendo',
    pledges: 'Compromisos',
    petition: 'Petición',
    discussion: 'Debate',
    review: 'Reseña',
    reviews: 'Reseñas',
    person: 'Persona',
    brand: 'Marca',
    charity: 'Organización',
    verified: 'Organización verificada',
    unverified: 'Pendiente de verificación',
    next: 'Página siguiente',
    empty: 'Todavía no hay nada aquí.',
    discover: 'Buscar personas para seguir',
    follow: 'Seguir',
    unfollow: 'Dejar de seguir',
    reply: 'Responder',
    replies: 'Respuestas',
    report: 'Denunciar',
    reason: '¿Por qué lo denuncias?',
    send: 'Enviar denuncia',
    sent: 'Enviado al equipo para su revisión.',
    publish: 'Publicar',
    topic: 'Tema',
    title: 'Título',
    choose: 'Elige un tema',
    more: 'Mostrar más',
    body: '¿Qué quieres compartir?',
    proof: 'Describe la acción y cómo se comprobaría que se llevó a cabo.',
    rating: 'Puntuación sobre cinco',
    charities: 'Elige entre 1 y 25 organizaciones verificadas. Cada persona elige cuál apoyar.',
    disabled: 'Este tema no admite reseñas.',
    complete: 'Completada',
    addCard: 'Añade una tarjeta para participar',
    signedOut: 'Inicia sesión para continuar',
    failed: 'No se pudo guardar. Revisa los datos e inténtalo de nuevo.',
    missing: 'La página no está disponible.',
    allTopics: 'Todos los temas',
    newTopic: 'Proponer un tema',
    name: 'Nombre',
    select: 'Elige el tipo',
    pledged: 'se comprometió a donar a Funraise para una subvención a',
    for: 'por',
    confirm: 'Confirmar compromiso',
    own: 'Tu compromiso',
    charge: 'Solo una prueba. Funraise simula el cobro cuando el equipo confirma la acción.',
    note: 'Puedes hacer un compromiso por organización en cada petición.',
    view: 'Leer y responder',
    rate: 'Escribir una reseña',
    noCharities: 'Se necesita una organización verificada para publicar una petición.',
    noTopic: 'Propón un tema para comenzar.',
    pledgeTotal: 'Prometidos',
    noReviews: 'Solo puedes valorar los temas que admiten reseñas.',
    post: 'Publicación',
    publicFigure: 'Figura pública',
    home: 'Inicio',
    seeAll: 'Explorar peticiones',
    invalid: 'Revisa los campos indicados.',
    topicHelp:
      'Elige una persona, marca u organización. El equipo verifica las organizaciones antes de que reciban compromisos.',
    sentReply: 'Respuesta publicada.',
    reported: 'Denuncia enviada.',
    error: 'No se pudo cargar la página.',
    retry: 'Reintentar',
  },
}
