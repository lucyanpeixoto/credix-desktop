import { describe, expect, it } from 'vitest'

import { carneA4Link } from '../settings'

describe('link do carnê A4', () => {
  const signed = 'https://pdv.test/venda/abc/carne-a4?signature=xyz'

  it('no padrão da loja não mexe no link', () => {
    expect(carneA4Link(signed, 'loja')).toBe(signed)
  })

  it('com modelo fixo neste caixa, pede esse modelo', () => {
    expect(carneA4Link(signed, 'capa')).toBe(`${signed}&formato=capa`)
    expect(carneA4Link('https://pdv.test/c', 'padrao')).toBe('https://pdv.test/c?formato=padrao')
  })
})
