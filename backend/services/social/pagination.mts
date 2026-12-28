export const pageSize = 30

export function page<T extends { id: string }>(rows: T[]) {
  return {
    items: rows.slice(0, pageSize),
    nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
  }
}
