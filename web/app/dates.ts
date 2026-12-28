function dates(locale: string) {
  const day = { dateStyle: 'medium', timeZone: 'UTC' } as const
  return {
    day: new Intl.DateTimeFormat(locale, day),
    minute: new Intl.DateTimeFormat(locale, { ...day, timeStyle: 'short' }),
  }
}

export const calendar = { en: dates('en-US'), es: dates('es') }
