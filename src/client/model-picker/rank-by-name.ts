// Adapted from DeepSeek Harness dsh-v0.2.2-rc.1 (MIT, see docs/LICENSE-DeepSeek-Harness).
function boundaryBonus(name: string, index: number): number {
  return index === 0 || name[index - 1] === '-' || name[index - 1] === '_' ? 8 : 0
}

function alignmentScore(name: string, query: string): number {
  const noMatch = Number.NEGATIVE_INFINITY
  if (query.length > name.length) return noMatch

  let previous = new Array<number>(name.length).fill(noMatch)
  for (let index = 0; index < name.length; index++) {
    if (name[index] === query[0]) previous[index] = 1 + boundaryBonus(name, index) - index
  }

  for (let queryIndex = 1; queryIndex < query.length; queryIndex++) {
    const current = new Array<number>(name.length).fill(noMatch)
    let bestGapped = noMatch
    for (let index = 0; index < name.length; index++) {
      if (index >= 2) bestGapped = Math.max(bestGapped, (previous[index - 2] ?? noMatch) + index - 2)
      if (name[index] !== query[queryIndex]) continue
      const bonus = 1 + boundaryBonus(name, index)
      const adjacent = (previous[index - 1] ?? noMatch) + bonus + 4
      current[index] = Math.max(adjacent, bestGapped + bonus + 1 - index)
    }
    previous = current
  }
  return previous.reduce((best, score) => Math.max(best, score), noMatch)
}

/** Keep the original picker's fuzzy search independent of Harness UI primitives. */
export function rankByName<T extends { name: string; label?: string }>(items: readonly T[], rawQuery: string): readonly T[] {
  const query = rawQuery.toLowerCase()
  if (query === '') return items

  const ranked = items.flatMap((item, index) => {
    const keys = (item.label === undefined ? [item.name] : [item.name, item.label])
      .map(key => key.toLowerCase())
    const score = Math.max(...keys.map(key => alignmentScore(key, query)))
    return score === Number.NEGATIVE_INFINITY ? [] : [{
      item, index, score, prefix: keys.some(key => key.startsWith(query)),
    }]
  })
  return ranked
    .sort((left, right) => Number(right.prefix) - Number(left.prefix) || right.score - left.score || left.index - right.index)
    .map(match => match.item)
}
