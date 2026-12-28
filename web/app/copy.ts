export const copy = {
  en: {
    preview: 'Preview · Sample data only',
    title: 'Give when change happens.',
    intro: 'Ask someone to act. Pledge to a charity. Your card is charged only after staff verify the action.',
    petitions: 'Petitions',
    discussions: 'Discussions',
    language: 'Español',
    pledged: 'pledged',
    benefit: 'For',
    details: 'What counts as complete?',
    question: 'How can we tell whether a repair program is working?',
    reply: 'I would ask the store to publish the repair schedule and share how many items they fixed each month.',
    note: 'Pledging is unavailable in this preview. No payments are collected.',
    repair: 'Ask Pine & Peak to offer free gear repairs',
    proofRepair: 'Pine & Peak must hold a free repair day at every store and publish a report from each location.',
    coast: 'Ask Bayline Ferries to retire single-use bottles',
    proofCoast: 'Every ferry must have a working refill station and stop selling single-use water bottles.',
  },
  es: {
    preview: 'Vista previa · Datos de ejemplo',
    title: 'Dona cuando haya un cambio.',
    intro: 'Pide una acción y comprométete a donar a una organización benéfica. Solo se cobrará a tu tarjeta cuando el equipo confirme la acción.',
    petitions: 'Peticiones',
    discussions: 'Debates',
    language: 'English',
    pledged: 'prometidos',
    benefit: 'Para',
    details: '¿Cuándo se da por cumplida?',
    question: '¿Cómo sabemos si funciona un programa de reparaciones?',
    reply: 'Pediría a la tienda que publicara el calendario de reparaciones y la cantidad de artículos que arregló cada mes.',
    note: 'En esta vista previa no se aceptan compromisos ni se procesan pagos.',
    repair: 'Pide a Pine & Peak que repare gratis el equipo de montaña',
    proofRepair: 'Pine & Peak debe organizar una jornada de reparaciones gratuitas en cada tienda y publicar un informe por local.',
    coast: 'Pide a Bayline Ferries que retire las botellas desechables',
    proofCoast: 'Cada ferry debe contar con una estación de recarga de agua y dejar de vender botellas de agua desechables.',
  },
}

export type Route = { params: Promise<{ locale?: string[] }> }
export function language({ locale }: Awaited<Route['params']>) {
  return locale?.[0] === 'es' ? 'es' : 'en'
}
